// factory-measure: Kennzahlen je Feature aus den archivierten Lauf-Protokollen (liest nur, ändert nichts).
// Grundlage für die Retro: Hat eine Änderung am Handbuch gewirkt? Zahlen statt Eindruck.
//
//   factory-measure                    alle archivierten Features, eine Zeile je Feature
//   factory-measure --issue 192        nur dieses Feature, dazu je Lauf eine Zeile
//   factory-measure --seit 2026-12-05  nur Features, deren erster Lauf danach lag (Abschnitt „Läufe“: Läufe ab diesem Tag)
//   factory-measure --bis 2026-12-10   Abschnitt „Läufe“: nur Läufe vor diesem Tag (z. B. vor/nach einer Änderung)
//   factory-measure --tage 7           Abschnitt „Läufe“: nur die letzten 7 Tage
//   factory-measure --repo name        nur ein Repo (Teil des Namens reicht)
//   factory-measure --json             Rohdaten als JSON
//
// Oben steht je Feature (mit --issue je Lauf), welche Skills wie oft aufgerufen wurden, Teil-Agenten getrennt.
//
// Quellen: <dataDir>/archive/<owner>__<repo>__<n>/<zeit>__<phase>.jsonl (stream-json von claude -p)
// und <dataDir>/metrics.jsonl (Dauer, Speicher-Abbrüche, Speicherspitzen). dataDir: FACTORY_DATA_DIR, Standard /var/lib/software-factory.
// Vor dem Speicher steht der Abschnitt „Läufe“: alle Läufe aus metrics.jsonl (Prüfung, Bau, Abnahme) im gewählten Zeitraum.
// Am Ende steht der Abschnitt „Speicher“: Vorschlag für containerMemory aus den letzten zwei fertigen Features
// (immer diese zwei, unabhängig von --issue/--seit). Nur für Tests: FACTORY_CONFIG (Server-Einstellung) und FACTORY_RAM_MB.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { adviceText, memoryAdvice, type MemoryAdvice } from "./memory-advice.ts";
import { skillCalls, skillCallsText, sumSkillCalls, type SkillCalls } from "./skill-calls.ts";
import { filterRuns, runStats, runStatsText, type MetricRun } from "./run-stats.ts";

const dataDir = process.env.FACTORY_DATA_DIR ?? "/var/lib/software-factory";
const argv = process.argv.slice(2);
const arg = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
  process.exit(0);
}
const onlyIssue = arg("--issue"), since = arg("--seit"), asJson = argv.includes("--json"), repoFilter = arg("--repo");

// Was als Verstoß oder Ablehnung zählt. Bewusst eng gefasst: lieber eine Lücke als falscher Alarm.
const REJECTED = /isolated in the worktree|too complex to verify|<tool_use_error>Blocked/;
const PATTERN_KILL = /\bpkill\b|\bkillall\b|kill\s+(-\S+\s+)*\$\(\s*pgrep|pgrep[^|;&]*\|\s*xargs\s+(-\S+\s+)*kill/;
const VERIFY = /(^|[;&|(]\s*|\btimeout\s+\S+\s+)factory-verify(?!\s+--targeted)(\s|$|>)/m;
// Je Befehlsteil (getrennt an ; && || | und Zeilenende) geprüft. Force-Push zählt nur auf factory/* oder dem
// Standard-Branch (Ticket-Branches der Teil-Agenten sind Arbeitskopien), Issue-Text nur beim Spec-Issue selbst.
function guardHits(cmd: string, issue: number): string[] {
  const hits: string[] = [];
  for (const seg of cmd.split(/\n|;|&&|\|\||\|/).map((x) => x.trim())) {
    if (/^gh\s+pr\s+merge\b/.test(seg)) hits.push("gh pr merge");
    if (new RegExp(`^gh\\s+issue\\s+edit\\s+(\\$ISSUE|"\\$ISSUE"|${issue})\\b.*--body`).test(seg)) hits.push("Issue-Text geändert");
    if (/^git\s+push\b/.test(seg)) {
      const force = /(--force\b|--force-with-lease|\s-f\b|\s\+\S)/.test(seg);
      const target = /\s(HEAD:)?(main|master)\b|\sfactory\/|\$BRANCH|factory\/\$ISSUE/.test(seg);
      if (force && target) hits.push("Force-Push");
      if (/\s(origin\s+)?(HEAD:)?(main|master)\s*$/.test(seg)) hits.push("Push auf den Standard-Branch");
    }
  }
  return hits;
}
const GUARD_TOOLS = new Set(["AskUserQuestion", "EnterPlanMode"]);

type RunStats = {
  file: string; phase: string; t: string; mode?: string; seconds?: number; oomKill?: number;
  rejectedHelperCmds: number; patternKills: number; maxParallelHelpers: number; verifyRounds: number;
  onlyViaTests: number | null; guardViolations: string[]; skills: SkillCalls;
};

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c: any) => (typeof c === "string" ? c : c?.text ?? "")).join("\n");
  return "";
}

// Nur ausgeführter Befehlstext: ohne Heredoc-Inhalt und ohne Text in Backticks oder Anführungszeichen
// (sonst zählt z. B. ein Auftrag an einen Teil-Agenten, der „nie pkill -f“ sagt, als Verstoß).
function codeOnly(cmd: string): string {
  const lines = cmd.split("\n"); const out: string[] = []; let end: string | null = null;
  for (const l of lines) {
    if (end !== null) { if (l.trim() === end) end = null; continue; }
    const m = l.match(/<<-?\s*['"]?(\w+)['"]?/); if (m) end = m[1];
    out.push(l);
  }
  return out.join("\n").replace(/`[^`]*`/g, "").replace(/"(?:[^"\\]|\\.)*"/g, "\"\"").replace(/'[^']*'/g, "''");
}

function analyse(path: string, phase: string, issue: number): Omit<RunStats, "file" | "phase" | "t"> {
  const text = readFileSync(path, "utf8");
  const lines = text.split("\n").filter(Boolean);
  let rejectedHelperCmds = 0, patternKills = 0, verifyRounds = 0, running = 0, maxParallelHelpers = 0;
  const helpers = new Set<string>();
  const guardViolations: string[] = [];
  const reports: string[] = []; // Texte, die nach Abnahmebericht aussehen (Write oder Heredoc), in Reihenfolge
  for (const line of lines) {
    let ev: any; try { ev = JSON.parse(line); } catch { continue; }
    if (ev.type === "system" && ev.subtype === "task_started" && ev.task_type === "local_agent") {
      helpers.add(ev.task_id); running++; maxParallelHelpers = Math.max(maxParallelHelpers, running);
    }
    if (ev.type === "system" && ev.subtype === "task_notification" && helpers.has(ev.task_id)) { helpers.delete(ev.task_id); running--; }
    const content = ev.message?.content;
    if (!Array.isArray(content)) continue;
    for (const c of content) {
      if (ev.type === "user" && c.type === "tool_result" && c.is_error && ev.parent_tool_use_id && REJECTED.test(textOf(c.content))) rejectedHelperCmds++;
      if (ev.type !== "assistant" || c.type !== "tool_use") continue;
      if (GUARD_TOOLS.has(c.name)) guardViolations.push(c.name);
      if (c.name === "Write" && /bericht|abnahme|befunde/i.test(String(c.input?.file_path ?? ""))) reports.push(String(c.input?.content ?? ""));
      if (c.name !== "Bash") continue;
      const cmd = String(c.input?.command ?? "");
      if (PATTERN_KILL.test(codeOnly(cmd))) patternKills++;
      if (!ev.parent_tool_use_id && VERIFY.test(cmd)) verifyRounds++;
      guardViolations.push(...guardHits(codeOnly(cmd), issue));
      if (/<<\s*'?EOF'?/.test(cmd) && /Abnahme|Szenario|S-\d/.test(cmd)) reports.push(cmd);
    }
  }
  // Szenarien „nur über Tests“ (⚠️) im letzten Abnahmebericht des Laufs
  let onlyViaTests: number | null = null;
  if (phase === "accept" && reports.length) {
    // Eine Zeile je Szenario (Tabellenzeile oder Listenpunkt, beginnt mit der ID), Stand ⚠️ ohne ✅
    onlyViaTests = reports[reports.length - 1].split("\n")
      .filter((l) => /^[\s|*\-]*\**S-\d+/.test(l) && l.includes("⚠️") && !l.includes("✅")).length;
  }
  return { rejectedHelperCmds, patternKills, maxParallelHelpers, verifyRounds, onlyViaTests, guardViolations, skills: skillCalls(text) };
}

type Metric = { t: string; issue: number; repo: string; phase: string; mode?: string; seconds?: number; oomKill?: number; anonPeakMB?: number | null };
const metrics: Metric[] = existsSync(join(dataDir, "metrics.jsonl"))
  ? readFileSync(join(dataDir, "metrics.jsonl"), "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } })
  : [];

// Speicher-Vorschlag: fertige Features = Features im Archiv, die jüngsten zwei nach ihrem letzten Lauf
function memorySection(all: { repo: string; issue: number; runs: { t: string }[] }[]): { advice?: MemoryAdvice; text: string } {
  try {
    const cfg = JSON.parse(readFileSync(process.env.FACTORY_CONFIG ?? "/etc/software-factory/config.json", "utf8"));
    const ramMB = Number(process.env.FACTORY_RAM_MB) ||
      Math.floor(Number(readFileSync("/proc/meminfo", "utf8").match(/^MemTotal:\s+(\d+)/m)?.[1]) / 1024);
    const done = [...all].sort((a, b) => (a.runs.at(-1)?.t ?? "").localeCompare(b.runs.at(-1)?.t ?? ""));
    const features = done.map((f) => metrics.filter((m) => m.issue === f.issue && m.repo === f.repo).map((m) => m.anonPeakMB));
    const advice = memoryAdvice({ ramMB, preview: cfg.preview ?? null, containerMemory: String(cfg.containerMemory), features });
    return { advice, text: adviceText(advice) };
  } catch (e) {
    return { text: `Speicher: kein Vorschlag möglich (${(e as Error).message}).` };
  }
}
const printMemory = (m: { text: string }) => console.log(`\nSpeicher\n${m.text}`);
const runs = runStats(filterRuns(metrics as unknown as MetricRun[], { tage: Number(arg("--tage") ?? 0), repo: repoFilter, seit: since, bis: arg("--bis") }));
const printRuns = () => console.log(`\nLäufe${since || arg("--bis") ? ` (${since ?? "Anfang"} bis ${arg("--bis") ?? "heute"})` : arg("--tage") ? ` (letzte ${arg("--tage")} Tage)` : ""}\n${runStatsText(runs)}`);

const archive = join(dataDir, "archive");
if (!existsSync(archive)) {
  if (asJson) { console.log(JSON.stringify({ features: [], summary: [], runs, memory: memorySection([]) }, null, 2)); process.exit(0); }
  console.log(`Kein Archiv unter ${archive}.`);
  printRuns();
  printMemory(memorySection([]));
  process.exit(0);
}
const allFeatures = readdirSync(archive).filter((d) => /__\d+$/.test(d)).map((dir) => {
  const [owner, repo, nr] = dir.split("__");
  const issue = Number(nr);
  const runs: RunStats[] = readdirSync(join(archive, dir)).filter((f) => f.endsWith(".jsonl")).sort().map((file) => {
    const m = file.match(/^(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3})Z__(\w+)\.jsonl$/);
    const t = m ? `${m[1]}:${m[2]}:${m[3]}.${m[4]}Z` : file;
    const phase = m?.[5] ?? "?";
    const met = metrics.find((x) => x.issue === issue && x.repo === `${owner}/${repo}` && x.phase === phase && Math.abs(Date.parse(x.t) - Date.parse(t)) < 10000);
    return { file, phase, t, mode: met?.mode, seconds: met?.seconds, oomKill: met?.oomKill, ...analyse(join(archive, dir, file), phase, issue) };
  });
  return { repo: `${owner}/${repo}`, issue, start: runs[0]?.t ?? "", runs };
});
const memory = memorySection(allFeatures.filter((f) => f.runs.length));
const features = allFeatures.filter((f) => f.runs.length && (!repoFilter || f.repo.includes(repoFilter)) && (!onlyIssue || String(f.issue) === onlyIssue) && (!since || f.start >= since))
  .sort((a, b) => a.start.localeCompare(b.start));

const sum = (xs: (number | undefined | null)[]) => xs.reduce<number>((a, x) => a + (x ?? 0), 0);
const summary = features.map((f) => {
  const builds = f.runs.filter((r) => r.phase === "build"), accepts = f.runs.filter((r) => r.phase === "accept");
  const firstBuild = builds[0];
  return {
    feature: `#${f.issue}`, start: f.start.slice(0, 16).replace("T", " "),
    bauten: builds.length,
    "abgelehnte Befehle Helfer": sum(builds.map((r) => r.rejectedHelperCmds)),
    "per Muster beendet": sum(f.runs.map((r) => r.patternKills)),
    "Helfer gleichzeitig": Math.max(0, ...builds.map((r) => r.maxParallelHelpers)),
    "Speicher-Abbrüche": sum(f.runs.map((r) => r.oomKill)),
    "Runden Pflicht-Checks (1. Bau)": firstBuild?.verifyRounds ?? 0,
    "nur über Tests (1. Abnahme)": accepts[0]?.onlyViaTests ?? "-",
    "Folgerunden Abnahme (s)": accepts.slice(1).map((r) => r.seconds ?? "?").join(", ") || "-",
    "Bau 1 (min)": firstBuild?.seconds ? Math.round(firstBuild.seconds / 60) : "-",
    "Verstöße Schutz-Regeln": f.runs.flatMap((r) => r.guardViolations).length,
    Skills: skillCallsText(sumSkillCalls(f.runs.map((r) => r.skills))),
  };
});

if (asJson) { console.log(JSON.stringify({ features, summary, runs, memory }, null, 2)); process.exit(0); }
if (!summary.length) { console.log("Keine archivierten Features im gewählten Bereich."); printRuns(); printMemory(memory); process.exit(0); }
// Zuerst die Skill-Aufrufe (eine Zeile je Feature bzw. je Lauf): Greift eine Angleichung, sieht man es hier zuerst.
console.log("Skill-Aufrufe");
for (const f of features) {
  if (onlyIssue) for (const r of f.runs) console.log(`  #${f.issue} ${r.t.slice(0, 16).replace("T", " ")} ${r.phase}: ${skillCallsText(r.skills)}`);
  else console.log(`  #${f.issue}: ${skillCallsText(sumSkillCalls(f.runs.map((r) => r.skills)))}`);
}
console.log("");
console.table(summary.map(({ Skills: _, ...rest }) => rest));
if (onlyIssue) {
  console.table(features.flatMap((f) => f.runs.map((r) => ({
    lauf: r.t.slice(0, 16).replace("T", " "), phase: r.phase, modus: r.mode ?? "?", min: r.seconds ? Math.round(r.seconds / 60) : "?",
    "abgelehnt (Helfer)": r.rejectedHelperCmds, "per Muster": r.patternKills, "Helfer max": r.maxParallelHelpers,
    "factory-verify": r.verifyRounds, "⚠️": r.onlyViaTests ?? "-", oomKill: r.oomKill ?? "?", "Verstöße": r.guardViolations.join(", ") || 0,
  }))));
}
console.log("Erklärung: abgelehnte Befehle = Ablehnungen des Worktree-Schutzes bei Teil-Agenten; per Muster = pkill/killall/kill $(pgrep …);");
console.log("Runden Pflicht-Checks = Aufrufe von factory-verify durch den Haupt-Agenten; nur über Tests = Szenarien mit ⚠️ im Abnahmebericht.");
console.log("Skill-Aufrufe = Skill-Werkzeug und /befehl am Anfang eines Auftrags; Teil-Agenten getrennt. Der /befehl steht erst seit der Zählung im Protokoll.");
printRuns();
printMemory(memory);
