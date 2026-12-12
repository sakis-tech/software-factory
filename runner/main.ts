// Software Factory – Runner
// Läuft dauerhaft auf dem Server. Holt GitHub Issues mit dem Label "factory",
// startet pro Issue einen Docker-Container mit Claude Code und hält Labels und Board aktuell.
// Er schreibt selbst nie Code. Das macht der Agent im Container.

import {
  appendFileSync, closeSync, constants, copyFileSync, existsSync, readdirSync, fchownSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync,
  renameSync, rmSync, statSync, writeFileSync, writeSync, chownSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { skillCalls } from "../scripts/skill-calls.ts";

export type Config = {
  repos: string[];
  label: string;
  /** Wie viele Agent-Läufe gleichzeitig, über alle Phasen und Repos (Prüfung, Bau, Abnahme) */
  maxParallel: number;
  model: string;
  workflow: string;
  pollSeconds: number;
  jobTimeoutMinutes: number;
  /** Nach so vielen Minuten Stille im Protokoll ohne Rechenlast gilt ein Lauf als Hänger und startet einmal neu (Standard 20, 0 = aus) */
  hangMinutes?: number;
  image: string;
  dataDir: string;
  containerMemory: string;
  /** Höchstens so viele CPU-Kerne pro Agent-Container (docker --cpus, z. B. 4 oder 2.5). Standard: keine Grenze */
  containerCpus?: number;
  /** Testläufe im Job-Container: wie viele Plätze das Schloss hat (Vitest braucht einen, ein Browser-Test alle) und nach wie vielen Minuten ein Testlauf beendet wird */
  tests?: { slots?: number; maxMinutes?: number };
  /** Browser-Tests (Playwright): wie viele Browser pro Lauf */
  e2e?: { workers?: number };
  /** Wie oft die Abnahme zurück in die Entwicklung geben darf. Danach entscheidet der Mensch. */
  maxReworks: number;
  /** GitHub-Nutzer, deren Kommentare die Factory als Antwort oder Änderungswunsch annimmt (zusätzlich zum eigenen Login) */
  allowedUsers?: string[];
  project?: { owner: string; number: number };
  /** Wo der Stand zu sehen ist: board (GitHub-Board mit Ticket-Karten und Details), statusseite (nur Statusseite, kein Board)
   *  oder beides. Ohne Eintrag: Board wie bisher (nur Status und Schritt), falls project eingerichtet ist. */
  anzeige?: "board" | "statusseite" | "beides";
  /** Vorschau pro PR mit Passwortschutz (Nutzer "factory"). Mit domain über HTTPS, sonst http://<host>:<4000+slot> */
  preview?: { host: string; domain?: string; publicUrl?: string; password: string; max?: number; memory?: string };
};

type Comment = { author: { login: string } | null; body: string; createdAt: string };
type Issue = { number: number; title: string; body: string; url: string; labels: { name: string }[]; comments: Comment[]; parent?: { number: number } | null };
type Container = { name: string; id?: string; repo: string; issue: number; phase: Phase; mode: string; running: boolean; startedAt: string; finishedAt: string; exitCode: number; oomKilled?: boolean; skillsRef?: string };
type Phase = "check" | "build" | "accept";
type Mode = "new" | "answer" | "change-request" | "retry" | "rework";

const CONFIG_PATH = process.env.FACTORY_CONFIG ?? "/etc/software-factory/config.json";
const MARK = "<!-- software-factory:";
// Status eines Issues (Label factory:<status>) und die Spalte dazu auf dem Board
const STATUS: Record<string, { name: string; color: string; description: string }> = {
  new: { name: "Neu", color: "GRAY", description: "Angelegt, die Factory hat es noch nicht geprüft" },
  checking: { name: "In Prüfung", color: "BLUE", description: "Die Factory prüft Spec bzw. Bug-Beschreibung" },
  question: { name: "Rückfrage", color: "YELLOW", description: "Die Factory braucht eine Antwort von dir" },
  rejected: { name: "Abgelehnt", color: "RED", description: "So nicht baubar, die Spec muss überarbeitet werden" },
  approved: { name: "Freigegeben", color: "PURPLE", description: "Prüfung bestanden, wartet auf einen freien Platz" },
  working: { name: "In Arbeit", color: "ORANGE", description: "Architektur, Umsetzung, Tests" },
  accepting: { name: "Abnahme", color: "BLUE", description: "Ein unabhängiger Agent testet den Pull Request" },
  review: { name: "Review", color: "PINK", description: "PR und Vorschau sind bereit, du bist dran" },
  done: { name: "Fertig", color: "GREEN", description: "Gemergt" },
  failed: { name: "Fehlgeschlagen", color: "RED", description: "Technisch hängen geblieben, Kommentar startet neuen Versuch" },
};
/** Pause wegen Nutzungslimit von Claude. Eigenes Label, auf dem Board bleibt die Karte in „In Arbeit“. */
const PAUSED_LABEL = { name: "factory:paused", color: "FBCA04", description: "Factory: Pause wegen Claude-Nutzungslimit, geht automatisch weiter" };
const BOARD_ALIAS: Record<string, string> = { paused: "working" };
const STEPS: Record<string, string> = { architecture: "Architektur", diagnosing: "Fehlersuche", implementing: "Umsetzung", verifying: "Tests" };
let CONTAINER_UID = 1001; // Nutzer im Job-Image, wird beim Start aus dem Image gelesen
/** GitHub-Login, unter dem die Factory kommentiert. Nur Marker dieses Logins zählen als Factory-Zustand. */
let FACTORY_LOGIN = "";
export const setFactoryLogin = (login: string) => { FACTORY_LOGIN = login; };

function log(event: string, data: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...data }));
}

export function loadConfig(path = CONFIG_PATH): Config {
  const c = JSON.parse(readFileSync(path, "utf8"));
  return {
    label: "factory", maxParallel: 1, model: "opus", workflow: "pocock", pollSeconds: 60,
    jobTimeoutMinutes: 360, image: "software-factory-job:latest", dataDir: "/var/lib/software-factory",
    containerMemory: "3g", maxReworks: 2, ...c,
  };
}

async function run(cmd: string[], opts: { input?: string; env?: Record<string, string>; timeoutMs?: number } = {}): Promise<string> {
  const proc = Bun.spawn(cmd, {
    stdin: opts.input !== undefined ? new Blob([opts.input]) : "ignore",
    stdout: "pipe", stderr: "pipe",
    env: { ...process.env, ...opts.env },
  });
  // Kein Aufruf darf den Runner dauerhaft blockieren
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; proc.kill(); }, opts.timeoutMs ?? 5 * 60_000);
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited,
  ]).finally(() => clearTimeout(timer));
  if (timedOut) throw new Error(`${cmd.slice(0, 3).join(" ")}: Zeitlimit überschritten`);
  if (code !== 0) throw new Error(`${cmd.slice(0, 3).join(" ")}: ${err.trim() || out.trim()}`);
  return out;
}
const gh = (args: string[], input?: string) => run(["gh", ...args], { input });
const docker = (args: string[], env?: Record<string, string>, timeoutMs?: number) => run(["docker", ...args], { env, timeoutMs });

// ---------- Dateien aus Job-Ordnern ----------
// Der Container kann in seinem Job-Ordner beliebige Dateien anlegen, auch Symlinks auf Dateien des Servers.
// Der Runner läuft als root: Er liest und schreibt dort deshalb nur normale Dateien und folgt keinen Links.

/** Liest eine normale Datei (keine Symlinks, keine Geräte oder Pipes). Bei großen Dateien das Ende. */
export function readJobFile(path: string, maxBytes = 1_000_000): string | null {
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return null; }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return null;
    const len = Math.min(st.size, maxBytes);
    const start = st.size - len;
    const buf = Buffer.alloc(len);
    let off = 0;
    while (off < len) {
      const n = readSync(fd, buf, off, len - off, start + off);
      if (n <= 0) break;
      off += n;
    }
    return buf.subarray(0, off).toString("utf8");
  } finally { closeSync(fd); }
}

/** Legt eine Datei neu an (ein vorhandener Link wird entfernt, nicht verfolgt) und übergibt sie dem Container-Nutzer. */
export function writeJobFile(path: string, content: string, uid = CONTAINER_UID, gid = uid) {
  rmSync(path, { force: true });
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
  try { writeSync(fd, content); fchownSync(fd, uid, gid); } finally { closeSync(fd); }
}

const readJobJson = (path: string, maxBytes = 200_000): any => {
  try { return JSON.parse(readJobFile(path, maxBytes) ?? ""); } catch { return null; }
};

/** Entfernt Zugangsdaten aus Texten, bevor sie öffentlich in GitHub landen. */
export function redact(text: string): string {
  return text
    .replace(/sk-ant-[A-Za-z0-9_-]+/g, "[Zugangsdaten entfernt]")
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[Zugangsdaten entfernt]")
    .replace(/(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY|GH_TOKEN|GITHUB_TOKEN)=\S+/g, "$1=[entfernt]");
}

// ---------- Dauerhafter Zustand pro Issue (nur für den Runner) ----------

// seenUntil: Zeitstempel des neuesten Kommentars im letzten Auftrag an Prüfung oder Bau. Spätere Kommentare des Menschen
// hat noch kein Agent bekommen, der danach handelt. Bleibt erhalten, wenn der übrige Zustand zurückgesetzt wird.
// restarts: automatische Neustarts seit dem letzten gültigen Ergebnis. running: Auftrag des gestarteten Laufs, bis er ausgewertet
// ist (fehlt sein Container, ging er verloren). restart: vorgemerkter Neustart. stopped: warum der Runner einen Lauf beendet
// hat, falls dessen Auswertung wiederholt werden muss. flakyAsk: Rückfrage zu wackligen Tests (Commit, Lauf, Ergebnis des
// Prüflaufs; passed = der Bau ist danach durch). Bleibt wie seenUntil erhalten: Für denselben Commit wird nur einmal gefragt.
type IssueState = {
  restarts?: number; running?: { phase: Phase; mode: string };
  restart?: { phase: Phase; mode: string; cause: AbortCause; run: string }; stopped?: Stop & { run: string };
  flakyAsk?: { sha: string; run: string; verify: unknown; passed?: boolean };
  shortLimitPauses?: number; pausedPhase?: Phase; pausedMode?: string; pausedRun?: string; seenUntil?: string;
};
const stateFile = (cfg: Config, repo: string, n: number) => join(cfg.dataDir, "state", `${repo.replace("/", "__")}__${n}.json`);
function getState(cfg: Config, repo: string, n: number): IssueState {
  try { return JSON.parse(readFileSync(stateFile(cfg, repo, n), "utf8")); } catch { return {}; }
}
function setState(cfg: Config, repo: string, n: number, s: IssueState) {
  mkdirSync(join(cfg.dataDir, "state"), { recursive: true });
  writeFileSync(stateFile(cfg, repo, n), JSON.stringify(s));
}
/** Zustand zurücksetzen, ohne zu vergessen, welche Kommentare schon in einem Auftrag standen und wonach schon gefragt wurde. */
function resetState(cfg: Config, repo: string, n: number) {
  const { seenUntil, flakyAsk } = getState(cfg, repo, n);
  setState(cfg, repo, n, { ...(seenUntil === undefined ? {} : { seenUntil }), ...(flakyAsk && { flakyAsk }) });
}

// ---------- GitHub ----------

const stageOf = (issue: { labels: { name: string }[] }) =>
  issue.labels.map((l) => l.name).find((n) => n.startsWith("factory:"))?.slice("factory:".length);

async function setStage(repo: string, issue: Issue, stage: string) {
  const args = ["issue", "edit", String(issue.number), "-R", repo, "--add-label", `factory:${stage}`];
  for (const l of issue.labels) if (l.name.startsWith("factory:") && l.name !== `factory:${stage}`) args.push("--remove-label", l.name);
  await gh(args);
  issue.labels = issue.labels.filter((l) => !l.name.startsWith("factory:")).concat({ name: `factory:${stage}` });
}

async function comment(repo: string, n: number, stage: string, text: string) {
  await gh(["issue", "comment", String(n), "-R", repo, "--body-file", "-"], `${MARK}${stage} -->\n${text}`);
}

const loginOf = (c: Comment) => c.author?.login ?? "";
/** Kommentar der Factory selbst: Marker zählen nur, wenn sie vom Login der Factory stammen. */
export const isFactoryComment = (c: Comment) => !!FACTORY_LOGIN && loginOf(c) === FACTORY_LOGIN && c.body.includes(MARK);
/** Darf diese Person der Factory antworten oder Änderungen wünschen? */
export const isTrusted = (cfg: Config, login: string) =>
  !!login && (login === FACTORY_LOGIN || (cfg.allowedUsers ?? []).some((u) => u.toLowerCase() === login.toLowerCase()));

/** Letzter Kommentar der Factory: Status und Phase aus dem Marker. */
export function lastFactoryMarker(issue: Issue): { status: string; phase?: Phase } | null {
  for (let i = issue.comments.length - 1; i >= 0; i--) {
    if (!isFactoryComment(issue.comments[i])) continue;
    const m = issue.comments[i].body.match(/<!-- software-factory:(\w+)(?::(\w+))? -->/);
    if (m) return { status: m[1], phase: m[2] as Phase | undefined };
  }
  return null;
}

/** Wie oft die Abnahme seit der letzten Freigabe bzw. dem letzten Review zurückgegeben hat. */
export function reworksSinceApproval(issue: Issue): number {
  let n = 0;
  for (const c of issue.comments.filter(isFactoryComment)) {
    if (c.body.includes(`${MARK}approved:`) || c.body.includes(`${MARK}review:`)) n = 0;
    else if (c.body.includes(`${MARK}rework:`)) n++;
  }
  return n;
}

/** Info-Kommentar eines Agenten ohne Marker (Zerlegung in Tickets aus /to-tickets). Agent und Mensch können denselben
 *  Login haben, deshalb zählt die feste Überschrift: Sonst gilt die Zerlegung im Review als Änderungswunsch. */
export const isAgentInfoComment = (c: Comment) => c.body.trimStart().startsWith("### 🧩 Zerlegung in Tickets");
const isHumanNote = (cfg: Config, c: Comment) => !c.body.includes(MARK) && !isAgentInfoComment(c) && !isSkillsNotice(c) && !isFlakyNote(c) && isTrusted(cfg, loginOf(c));

/** Kommentare berechtigter Menschen nach dem letzten Kommentar der Factory. */
export function humanCommentsSinceFactory(cfg: Config, issue: Issue): Comment[] {
  let last = -1;
  issue.comments.forEach((c, i) => { if (isFactoryComment(c)) last = i; });
  return issue.comments.slice(last + 1).filter((c) => isHumanNote(cfg, c));
}

/** Kommentare berechtigter Menschen, die nach dem letzten Auftrag an Prüfung oder Bau kamen (z. B. während eines Laufs).
 *  Ohne seenUntil (Issue aus der Zeit vor dieser Regel) keine: Dann gilt nur humanCommentsSinceFactory. */
export function unreadHumanComments(cfg: Config, issue: Issue, seenUntil?: string): Comment[] {
  if (seenUntil === undefined) return [];
  return issue.comments.filter((c) => isHumanNote(cfg, c) && c.createdAt > seenUntil);
}

/** Zeitstempel des neuesten Kommentars ("" ohne Kommentare): bis hierhin stand alles im Auftrag. */
export const latestCommentAt = (issue: Issue) => issue.comments.reduce((m, c) => (c.createdAt > m ? c.createdAt : m), "");

async function listOpenIssues(cfg: Config, repo: string): Promise<Issue[]> {
  return JSON.parse(await gh(["issue", "list", "-R", repo, "--label", cfg.label, "--state", "open", "--limit", "100", "--json", "number,title,body,url,labels,comments,parent"]));
}

async function findPr(repo: string, n: number, state: "open" | "merged" | "all") {
  const prs = JSON.parse(await gh(["pr", "list", "-R", repo, "--head", `factory/${n}`, "--state", state, "--json", "number,url,state"]));
  return prs[0] as { number: number; url: string; state: string } | undefined;
}

// ---------- Board (GitHub Projects, optional) ----------
// Spalten = Standardfeld "Status" des Boards. Zusatzfeld "Schritt" zeigt bei "In Arbeit" den genauen Schritt.
// Mit anzeige board/beides zusätzlich: Tickets als eigene Karten (Neu → In Arbeit → Fertig) und die Textfelder
// Skill, Tätigkeit, Prüflauf, Seit aus der Status-Datei, je Feature höchstens alle 2 Minuten. Fehler stören nie einen Lauf.

type BoardField = { id: string; options: Record<string, string> };
type BoardState = {
  id: string; status: BoardField; step: BoardField; text: Record<string, string>;
  items: Map<string, { itemId: string; key?: string; texts?: Record<string, string> }>; detailsAt: Map<string, number>;
  /** Textfelder fehlen noch (Anlegen gescheitert): nächster Versuch frühestens dann */
  retryAt?: number;
};
const DETAIL_FIELDS = ["Skill", "Tätigkeit", "Prüflauf", "Seit"];
export const BOARD_EVERY_MS = 2 * 60_000;
const boards = new Map<string, BoardState | { failedAt: number }>(); // dataDir und Board → Board (oder letzter Fehlschlag)
const boardOn = (cfg: Config) => !!cfg.project && cfg.anzeige !== "statusseite";
const boardDetails = (cfg: Config) => !!cfg.project && (cfg.anzeige === "board" || cfg.anzeige === "beides");
const boardKey = (cfg: Config) => `${cfg.dataDir}|${cfg.project?.owner}/${cfg.project?.number}`;
const getBoard = (cfg: Config): BoardState | null => { const b = boards.get(boardKey(cfg)); return b && "id" in b ? b : null; };

async function fieldList(owner: string, number: number) {
  return JSON.parse(await gh(["project", "field-list", String(number), "--owner", owner, "--format", "json"])).fields as any[];
}
const toField = (f: any): BoardField => ({ id: f.id, options: Object.fromEntries((f.options ?? []).map((o: any) => [o.name, o.id])) });

/** Board einrichten, beim ersten Durchgang und nach einem Fehlschlag höchstens alle 10 Minuten neu. */
async function initBoard(cfg: Config) {
  if (!boardOn(cfg)) return;
  const have = boards.get(boardKey(cfg));
  if (have && "id" in have && (!boardDetails(cfg) || DETAIL_FIELDS.every((n) => have.text[n]) || Date.now() < (have.retryAt ?? 0))) return;
  if (have && "failedAt" in have && Date.now() - have.failedAt < 10 * 60_000) return;
  const { owner, number } = cfg.project!;
  try {
    const project = JSON.parse(await gh(["project", "view", String(number), "--owner", owner, "--format", "json"]));
    let fields = await fieldList(owner, number);

    // Spalten im Standardfeld "Status" einrichten (ersetzt Todo / In Progress / Done)
    const status = fields.find((f) => f.name === "Status");
    const known = new Set((status?.options ?? []).map((o: any) => o.name));
    if (status && Object.values(STATUS).some((s) => !known.has(s.name))) {
      const options = Object.values(STATUS).map((s) => `{name: ${JSON.stringify(s.name)}, color: ${s.color}, description: ${JSON.stringify(s.description)}}`).join(", ");
      await gh(["api", "graphql", "-f", `query=mutation { updateProjectV2Field(input: {fieldId: "${status.id}", singleSelectOptions: [${options}]}) { clientMutationId } }`]);
      log("board:columns", { columns: Object.values(STATUS).map((s) => s.name) });
    }
    const stepField = fields.find((f) => f.name === "Schritt");
    if (!stepField) {
      await gh(["project", "field-create", String(number), "--owner", owner, "--name", "Schritt",
        "--data-type", "SINGLE_SELECT", "--single-select-options", Object.values(STEPS).join(",")]);
    } else {
      // Neuer Schritt (z. B. „Fehlersuche“): fehlende Optionen ergänzen, vorhandene behalten
      const opts = (stepField.options ?? []) as { id: string; name: string; color?: string; description?: string }[];
      const missing = Object.values(STEPS).filter((n) => !opts.some((o) => o.name === n));
      if (missing.length) {
        const opt = (o: { id?: string; name: string; color?: string; description?: string }) =>
          `{${o.id ? `id: ${JSON.stringify(o.id)}, ` : ""}name: ${JSON.stringify(o.name)}, color: ${o.color ?? "GRAY"}, description: ${JSON.stringify(o.description ?? "")}}`;
        const all = [...opts, ...missing.map((name) => ({ name }))].map(opt).join(", ");
        // Scheitert das, fehlt nur die neue Option (der Schritt bleibt dann leer); das Board selbst läuft weiter
        try {
          await gh(["api", "graphql", "-f", `query=mutation { updateProjectV2Field(input: {fieldId: "${stepField.id}", singleSelectOptions: [${all}]}) { clientMutationId } }`]);
          log("board:steps", { added: missing });
        } catch (e) { log("board:steps-error", { error: String(e) }); }
      }
    }
    // Textfelder für die Details, nur mit anzeige board/beides
    if (boardDetails(cfg)) {
      for (const name of DETAIL_FIELDS.filter((n) => !fields.some((f) => f.name === n))) {
        await gh(["project", "field-create", String(number), "--owner", owner, "--name", name, "--data-type", "TEXT"]);
      }
    }

    fields = await fieldList(owner, number);
    const text = Object.fromEntries(DETAIL_FIELDS.map((n) => [n, fields.find((f) => f.name === n)?.id]).filter(([, id]) => id));
    const old = getBoard(cfg);
    boards.set(boardKey(cfg), { id: project.id, status: toField(fields.find((f) => f.name === "Status")), step: toField(fields.find((f) => f.name === "Schritt")),
      text, items: old?.items ?? new Map(), detailsAt: old?.detailsAt ?? new Map() });
    log("board:ready", { project: project.title, details: boardDetails(cfg) });
  } catch (e) {
    // Ein schon eingerichtetes Board bleibt in Betrieb (Status und Schritt), nur die Details warten auf den nächsten Versuch
    const old = getBoard(cfg);
    if (old) old.retryAt = Date.now() + 10 * 60_000;
    else boards.set(boardKey(cfg), { failedAt: Date.now() });
    log("board:error", { error: String(e) });
  }
}

/** Karte eines Issues (wird bei Bedarf angelegt) */
async function boardItem(cfg: Config, b: BoardState, url: string) {
  let entry = b.items.get(url);
  if (!entry) {
    const item = JSON.parse(await gh(["project", "item-add", String(cfg.project!.number), "--owner", cfg.project!.owner, "--url", url, "--format", "json"]));
    entry = { itemId: item.id };
    b.items.set(url, entry);
  }
  return entry;
}
const setColumn = (b: BoardState, itemId: string, column: string) =>
  gh(["project", "item-edit", "--id", itemId, "--project-id", b.id, "--field-id", b.status.id, "--single-select-option-id", b.status.options[STATUS[column].name]]);

async function syncBoard(cfg: Config, url: string, status: string, step?: string) {
  const board = getBoard(cfg);
  if (!board || !boardOn(cfg)) return;
  status = BOARD_ALIAS[status] ?? status;
  const optionId = board.status.options[STATUS[status]?.name];
  if (!optionId) return;
  const key = `${status}:${step ?? ""}`;
  let entry = board.items.get(url);
  if (entry?.key === key) return;
  try {
    entry = await boardItem(cfg, board, url);
    await gh(["project", "item-edit", "--id", entry.itemId, "--project-id", board.id, "--field-id", board.status.id, "--single-select-option-id", optionId]);
    const stepId = status === "working" && step ? board.step.options[STEPS[step]] : undefined;
    if (stepId) await gh(["project", "item-edit", "--id", entry.itemId, "--project-id", board.id, "--field-id", board.step.id, "--single-select-option-id", stepId]);
    else await gh(["project", "item-edit", "--id", entry.itemId, "--project-id", board.id, "--field-id", board.step.id, "--clear"]);
    entry.key = key;
  } catch (e) {
    log("board:sync-error", { url, error: String(e) });
  }
}

/** Textfelder einer Karte setzen; nur, was sich geändert hat */
async function setTexts(b: BoardState, entry: { itemId: string; texts?: Record<string, string> }, texts: Record<string, string>) {
  entry.texts ??= {};
  for (const [name, value] of Object.entries(texts)) {
    const field = b.text[name];
    if (!field || entry.texts[name] === value) continue;
    await gh(["project", "item-edit", "--id", entry.itemId, "--project-id", b.id, "--field-id", field, ...(value ? ["--text", value] : ["--clear"])]);
    entry.texts[name] = value;
  }
}

const TICKET_COLUMN: Record<TicketStage, string> = { open: "new", working: "working", built: "working", merging: "working", done: "done" };
const TICKET_TEXT: Record<TicketStage, string> = { open: "noch nicht angefangen", working: "wird gebaut", built: "gebaut, wartet", merging: "wird zusammengeführt", done: "fertig" };
const PRUEFUNG_TEXT: Record<string, string> = { gruen: "grün", rot: "rot", laeuft: "läuft" };
const clockText = (iso?: string) => {
  const t = Date.parse(iso ?? "");
  return Number.isFinite(t) ? new Date(t).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
};

/** Details eines Features und seine Ticket-Karten aufs Board bringen (höchstens alle 2 Minuten, außer force) */
async function syncBoardDetails(cfg: Config, url: string, run: RunStatus | undefined, tickets: Ticket[] | null, force = false) {
  const b = getBoard(cfg);
  if (!b || !boardDetails(cfg)) return;
  const entry = b.items.get(url);
  if (!run && !tickets?.length && !Object.values(entry?.texts ?? {}).some(Boolean)) return; // nichts zu zeigen, nichts zu leeren
  if (!force && Date.now() - (b.detailsAt.get(url) ?? 0) < BOARD_EVERY_MS) return;
  b.detailsAt.set(url, Date.now());
  try {
    await setTexts(b, await boardItem(cfg, b, url), run
      ? { Skill: run.skill ?? "", "Tätigkeit": run.taetigkeit ?? "", "Prüflauf": PRUEFUNG_TEXT[run.pruefung ?? ""] ?? "", Seit: clockText(run.seit) }
      : { Skill: "", "Tätigkeit": "", "Prüflauf": "", Seit: "" });
    for (const t of tickets ?? []) {
      if (!t.url) continue;
      const card = await boardItem(cfg, b, t.url);
      if (card.key !== t.stage) {
        await setColumn(b, card.itemId, TICKET_COLUMN[t.stage]);
        card.key = t.stage;
      }
      await setTexts(b, card, { "Tätigkeit": TICKET_TEXT[t.stage] });
    }
  } catch (e) {
    log("board:sync-error", { url, error: String(e) });
  }
}

/** Nach dem Merge: alle Ticket-Karten des Features auf Fertig, die Details der Feature-Karte leeren */
async function finishBoardTickets(cfg: Config, repo: string, issue: Issue) {
  if (!getBoard(cfg) || !boardDetails(cfg)) return;
  let subs: any[] = [];
  try { subs = await ghJson(cfg, ["api", `repos/${repo}/issues/${issue.number}/sub_issues?per_page=100`], 0); } catch (e) { log("board:sync-error", { url: issue.url, error: String(e) }); return; }
  const tickets = (Array.isArray(subs) ? subs : []).filter((t) => Number.isInteger(t?.number))
    .map((t): Ticket => ({ number: t.number, title: String(t.title ?? ""), stage: "done", url: String(t.html_url ?? "") }));
  await syncBoardDetails(cfg, issue.url, undefined, tickets, true);
}

// ---------- Skill-Stand (Matt Pococks Plugin) ----------
// Es gibt nur einen Stand der Skills: das Plugin mattpocock-skills aus Matts Verzeichnis, festgenagelt auf den
// geprüften Commit in skills.json (Factory-Repo). Vor jedem Lauf prüft der Runner, ob genau dieser Stand installiert ist.

export type SkillsPin = { repo: string; marketplace: string; plugin: string; commit: string; date: string; branch: string; factorySkills: string[] };
export type SkillsGate =
  | { ok: true; dir: string; ref: string }
  | { ok: false; key: string; reason: string; fix: string };

const FACTORY_DIR = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
export const SKILLS_FIX = `cd ${FACTORY_DIR} && sudo ./scripts/install-skills.sh`;

/**
 * Darf ein Lauf starten? Liest die Plugin-Metadaten von Claude Code (installed_plugins.json, als Text) und vergleicht
 * mit dem geprüften Stand. Unlesbare Metadaten oder ein fehlender Ordner zählen als „fehlt“.
 */
export function skillsGate(pin: SkillsPin, meta: string | null, dirExists: (p: string) => boolean = existsSync): SkillsGate {
  const short = (s: string) => s.slice(0, 7);
  const missing = (extra = ""): SkillsGate => ({
    ok: false, key: "missing",
    reason: `Matt Pococks Skills (Plugin \`${pin.plugin}@${pin.marketplace}\`) sind auf dem Server nicht installiert.${extra}`,
    fix: `Plugin auf den geprüften Stand \`${short(pin.commit)}\` bringen: \`${SKILLS_FIX}\``,
  });
  if (meta === null) return missing();
  let plugins: Record<string, any[]> = {};
  try { plugins = JSON.parse(meta).plugins ?? {}; } catch { return missing(" (Plugin-Metadaten von Claude Code nicht lesbar)"); }
  if (!plugins || typeof plugins !== "object") return missing(" (Plugin-Metadaten von Claude Code nicht lesbar)");
  const entries = plugins[`${pin.plugin}@${pin.marketplace}`] ?? [];
  const entry = entries.find((e) => e?.scope === "user") ?? entries[0];
  if (!entry) {
    const other = Object.keys(plugins).find((id) => id.startsWith(`${pin.plugin}@`));
    return missing(other ? ` Installiert ist nur \`${other}\`${other.endsWith("@claude-plugins-official") ? " aus Anthropics Verzeichnis" : ""}, nicht das Plugin aus Matts Verzeichnis.` : "");
  }
  if (typeof entry.installPath !== "string" || !dirExists(entry.installPath)) return missing(" (Plugin-Ordner fehlt)");
  const sha = typeof entry.gitCommitSha === "string" ? entry.gitCommitSha : "";
  if (sha !== pin.commit) {
    return {
      ok: false, key: `mismatch:${sha || "unbekannt"}`,
      reason: `Installiert ist ein anderer Stand von Matt Pococks Skills als der geprüfte: installiert \`${sha ? short(sha) : "unbekannt"}\`, geprüft \`${short(pin.commit)}\`.`,
      fix: `Plugin auf den geprüften Stand bringen: \`${SKILLS_FIX}\`. Soll der neue Stand gelten, läuft dafür der Update-Ablauf (docs/skill-update.md).`,
    };
  }
  return { ok: true, dir: entry.installPath, ref: sha };
}

/** Geprüfter Stand aus dem Factory-Repo (skills.json). Die Server-Config kann ihn nicht überschreiben: Ein Stand wechselt nur per Commit. */
export function loadSkillsPin(path = join(FACTORY_DIR, "skills.json")): SkillsPin | null {
  try {
    const p = JSON.parse(readFileSync(path, "utf8"));
    return typeof p?.commit === "string" && /^[0-9a-f]{40}$/.test(p.commit) ? p : null;
  } catch { return null; }
}
/** Plugin-Metadaten von Claude Code auf dem Server (null, wenn es die Datei nicht gibt) */
function readPluginsMeta(): string | null {
  try { return readFileSync(join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "plugins", "installed_plugins.json"), "utf8"); } catch { return null; }
}
const skillsGateFile = (cfg: Config) => join(cfg.dataDir, "state", "skills-gate.json");

/** Vorab-Prüfung für diesen Durchgang. Hält das Ergebnis für die Statusseite fest und schreibt Wechsel ins Journal. */
function checkSkills(cfg: Config): SkillsGate {
  const pin = loadSkillsPin();
  const gate: SkillsGate = pin ? skillsGate(pin, readPluginsMeta())
    : { ok: false, key: "pin", reason: "Der geprüfte Skill-Stand (skills.json im Factory-Ordner) fehlt oder ist ungültig.", fix: `Factory-Ordner auf den Stand von GitHub bringen: \`cd ${FACTORY_DIR} && git status\`` };
  let prev: any = null;
  try { prev = JSON.parse(readFileSync(skillsGateFile(cfg), "utf8")); } catch {}
  const changed = !prev || prev.ok !== gate.ok || (!gate.ok && prev.key !== gate.key) || (gate.ok && prev.ref !== gate.ref);
  if (changed) {
    if (gate.ok) log("skills:ok", { ref: gate.ref, dir: gate.dir });
    else log("skills:blocked", { cause: gate.key, reason: gate.reason });
    mkdirSync(join(cfg.dataDir, "state"), { recursive: true });
    writeFileSync(skillsGateFile(cfg), JSON.stringify({ ...gate, pinned: pin?.commit ?? null, since: new Date().toISOString() }));
  }
  return gate;
}

/** Markierung des Hinweis-Kommentars. Bewusst kein Factory-Marker: Der Hinweis ist kein Zustandswechsel und darf eine
 *  offene Antwort des Menschen nicht „verbrauchen“. */
const skillsMark = (key: string) => `<!-- sf-skills:${key} -->`;
export const isSkillsNotice = (c: Comment) => c.body.includes("<!-- sf-skills:");

/** Stopp: je Issue und Ursache einmal ein Kommentar mit Grund und Abhilfe. */
async function noteSkillsStop(repo: string, issue: Issue, gate: Extract<SkillsGate, { ok: false }>) {
  const mark = skillsMark(gate.key);
  if (issue.comments.some((c) => loginOf(c) === FACTORY_LOGIN && c.body.includes(mark))) return;
  await gh(["issue", "comment", String(issue.number), "-R", repo, "--body-file", "-"],
    `${mark}\n### 🧰 Factory wartet: Skill-Stand passt nicht\n\n**Grund:** ${gate.reason}\n\n**Abhilfe:** ${gate.fix}\n\n` +
    `_Solange das nicht stimmt, startet die Factory keinen Lauf. Danach macht sie von selbst weiter, du musst nichts kommentieren. Ein schon laufender Lauf läuft zu Ende._`);
  issue.comments.push({ author: { login: FACTORY_LOGIN }, body: mark, createdAt: new Date().toISOString() });
  log("skills:notice", { repo, issue: issue.number, cause: gate.key });
}

// ---------- Skill-Stand: monatliche Prüfung auf neue Stände ----------
// Höchstens einmal im Monat fragt der Runner Matts Repo nach dem neuesten Commit. Verglichen wird der Commit, nicht die
// Versionsnummer (die bleibt oft wochenlang gleich). Es wird nichts installiert; das Ergebnis ist nur ein Hinweis
// (Statusseite, einmal im Monat eine Chat-Meldung des Wächters). Übernommen wird ein neuer Stand nur über den Update-Ablauf.

export const SKILLS_CHECK_EVERY_MS = 30 * 86400_000;
export const SKILLS_RETRY_MS = 86400_000;
export type SkillsUpdate = { sha: string; date: string; ahead: number; affected: boolean; affectedSkills: string[] };
export type SkillsUpdateState = {
  pinned?: string; checkedAt?: string; failedAt?: string; error?: string;
  latest?: { sha: string; date: string }; ahead?: number; affected?: boolean; affectedSkills?: string[];
  /** Hinweis für den Wächter: neuer Stand, noch nicht gemeldet (er meldet jede sha höchstens einmal) */
  notice?: SkillsUpdate & { at: string } | null; reportedSha?: string; reportedAt?: string;
};

/** Ist eine Prüfung fällig? Höchstens einmal im Monat; nach einem Fehlschlag am Folgetag; nach einem neuen geprüften Stand sofort. */
export function skillsUpdateDue(state: SkillsUpdateState | null, pin: SkillsPin, now = Date.now()): boolean {
  if (!state || state.pinned !== pin.commit) return true;
  const checked = Date.parse(state.checkedAt ?? "") || 0;
  const failed = Date.parse(state.failedAt ?? "") || 0;
  if (failed > checked) return now - failed >= SKILLS_RETRY_MS;
  return now - checked >= SKILLS_CHECK_EVERY_MS;
}

export type SkillsCheckOutcome =
  | { ok: true; latest: { sha: string; date: string }; compare: { ahead_by?: number; files?: { filename?: string; previous_filename?: string }[] } }
  | { ok: false; error: string };

/** Neuer Zustand nach einer Prüfung: neu? (Commits seit dem geprüften Stand) betroffen? (Factory-Skills geändert) melden? */
export function skillsUpdateNext(state: SkillsUpdateState | null, pin: SkillsPin, outcome: SkillsCheckOutcome, now = Date.now()): SkillsUpdateState {
  const at = new Date(now).toISOString();
  const base: SkillsUpdateState = { ...(state ?? {}), notice: null };
  if (state?.pinned !== pin.commit) { delete base.latest; delete base.ahead; delete base.affected; delete base.affectedSkills; delete base.checkedAt; }
  if (!outcome.ok) return { ...base, pinned: pin.commit, failedAt: at, error: outcome.error.slice(0, 300) };
  const ahead = Math.max(0, Number(outcome.compare.ahead_by) || 0);
  const names = new Set<string>();
  for (const f of outcome.compare.files ?? []) {
    for (const path of [f.filename, f.previous_filename]) {
      const m = path?.match(/^skills\/[^/]+\/([^/]+)\//);
      if (m && pin.factorySkills.includes(m[1])) names.add(m[1]);
    }
  }
  const affectedSkills = [...names].sort();
  const next: SkillsUpdateState = { ...base, pinned: pin.commit, checkedAt: at, latest: outcome.latest, ahead, affected: affectedSkills.length > 0, affectedSkills };
  delete next.failedAt; delete next.error;
  const reportedLongAgo = !state?.reportedAt || now - Date.parse(state.reportedAt) >= SKILLS_CHECK_EVERY_MS - SKILLS_RETRY_MS;
  if (ahead > 0 && outcome.latest.sha !== state?.reportedSha && reportedLongAgo) {
    next.notice = { sha: outcome.latest.sha, date: outcome.latest.date, ahead, affected: next.affected!, affectedSkills, at };
    next.reportedSha = outcome.latest.sha; next.reportedAt = at;
  }
  return next;
}

const skillsUpdateFile = (cfg: Config) => join(cfg.dataDir, "state", "skills-update.json");
/** Monatliche Prüfung (fällig?) mit GitHub. Fehler blockieren nichts: neuer Versuch am Folgetag. */
async function checkSkillsUpdate(cfg: Config) {
  const pin = loadSkillsPin();
  if (!pin) return;
  let state: SkillsUpdateState | null = null;
  try { state = JSON.parse(readFileSync(skillsUpdateFile(cfg), "utf8")); } catch {}
  if (!skillsUpdateDue(state, pin)) return;
  let outcome: SkillsCheckOutcome;
  try {
    const head = JSON.parse(await run(["gh", "api", `repos/${pin.repo}/commits/${pin.branch}`, "--jq", "{sha: .sha, date: .commit.committer.date}"], { timeoutMs: 60_000 }));
    const cmp = head.sha === pin.commit ? { ahead_by: 0, files: [] }
      : JSON.parse(await run(["gh", "api", `repos/${pin.repo}/compare/${pin.commit}...${head.sha}`, "--jq", "{ahead_by: .ahead_by, files: [.files[]? | {filename, previous_filename}]}"], { timeoutMs: 60_000 }));
    outcome = { ok: true, latest: { sha: head.sha, date: head.date }, compare: cmp };
  } catch (e) { outcome = { ok: false, error: String(e) }; }
  const next = skillsUpdateNext(state, pin, outcome);
  mkdirSync(join(cfg.dataDir, "state"), { recursive: true });
  writeFileSync(skillsUpdateFile(cfg), JSON.stringify(next, null, 2));
  log(outcome.ok ? "skills:checked" : "skills:check-failed", outcome.ok
    ? { latest: next.latest?.sha, ahead: next.ahead, affected: next.affected, affectedSkills: next.affectedSkills, notice: !!next.notice }
    : { error: next.error });
}

// ---------- Jobs ----------

const containerName = (repo: string, n: number) => `sf-${repo.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase()}-${n}`;
const jobDir = (cfg: Config, repo: string, n: number) => join(cfg.dataDir, "jobs", `${repo.replace("/", "__")}__${n}`);
const scenarioDir = (cfg: Config, repo: string, n: number) => join(cfg.dataDir, "scenarios", `${repo.replace("/", "__")}__${n}`);
/** Grenzen für Testläufe, gelesen von /factory/e2e-queue.cjs im Container */
export const e2eEnv = (cfg: Config) => [
  "-e", `FACTORY_TEST_SLOTS=${cfg.tests?.slots ?? 2}`, "-e", `FACTORY_TEST_MAX_MINUTES=${cfg.tests?.maxMinutes ?? 15}`,
  "-e", `FACTORY_E2E_WORKERS=${cfg.e2e?.workers ?? 2}`,
];
export const agentLimits = (cfg: Config) => [
  "--memory", cfg.containerMemory, "--memory-swap", cfg.containerMemory, "--pids-limit", "4096", "--shm-size", "1g",
  ...(cfg.containerCpus && cfg.containerCpus > 0 ? ["--cpus", String(cfg.containerCpus)] : []),
];

// ---------- Speicher je Lauf ----------
// Nach dem Ende eines Containers ist seine cgroup weg. Deshalb liest jeder Durchlauf von tick() den Spitzenwert
// (memory.peak, vom Kernel gehalten) und die Zahl der Speichermangel-Abbrüche (oom_kill) des laufenden Containers
// und legt sie außerhalb des Job-Ordners ab (dort schreibt der Agent). finish() übernimmt sie in metrics.jsonl.
// Was in der letzten Minute vor dem Ende passiert, kann fehlen; ein Abbruch des Hauptprozesses steht in oomKilled.

// anonPeakMB: höchste Abtastung von `anon` aus memory.stat (belegter Speicher ohne Datei-Cache). memPeakMB/peakMB zählt
// den Datei-Cache mit und steht im Bau deshalb fast immer an der Grenze; bleibt nur noch zum Vergleich.
export type MemorySample = { peakMB: number | null; oomKill: number | null; anonPeakMB?: number | null; oomAt?: string[] };

/** Neuer Messwert zum gespeicherten: Steigt oom_kill, wird der Zeitpunkt vermerkt (je neuem Abbruch einmal, höchstens 50).
 *  anonPeakMB behält das Maximum aller Abtastungen (peakMB hält der Kernel selbst). */
export function mergeMemory(prev: MemorySample | null, sample: MemorySample, now: string): MemorySample {
  const before = prev?.oomKill ?? 0;
  const oomAt = [...(prev?.oomAt ?? [])];
  const added = Math.max(0, (sample.oomKill ?? 0) - before);
  for (let i = 0; i < added && oomAt.length < 50; i++) oomAt.push(now);
  const anon = [prev?.anonPeakMB, sample.anonPeakMB].filter((v): v is number => typeof v === "number");
  return { ...sample, anonPeakMB: anon.length ? Math.max(...anon) : null, oomAt };
}

export function parseMemory(peak: string | null, events: string | null, stat: string | null = null): MemorySample {
  const bytes = peak === null ? NaN : Number(peak.trim());
  const oom = events?.match(/^oom_kill (\d+)$/m);
  const anon = stat?.match(/^anon (\d+)$/m);
  return {
    peakMB: Number.isFinite(bytes) ? Math.round(bytes / 1048576) : null, oomKill: oom ? Number(oom[1]) : null,
    anonPeakMB: anon ? Math.round(Number(anon[1]) / 1048576) : null,
  };
}

const cgroupDirs = (id: string) => {
  const root = process.env.FACTORY_CGROUP_ROOT ?? "/sys/fs/cgroup"; // anderer Ort nur für Tests
  return [`${root}/system.slice/docker-${id}.scope`, `${root}/docker/${id}`];
};
const memoryFile = (cfg: Config, id: string) => join(cfg.dataDir, "memory", `${id.replace(/[^a-f0-9]/g, "")}.json`);

function sampleMemory(cfg: Config, c: Container) {
  if (!c.id) return;
  for (const dir of cgroupDirs(c.id)) {
    if (!existsSync(join(dir, "memory.peak"))) continue;
    const read = (f: string) => { try { return readFileSync(join(dir, f), "utf8"); } catch { return null; } };
    const sample = parseMemory(read("memory.peak"), read("memory.events"), read("memory.stat"));
    if (sample.peakMB === null) return;
    mkdirSync(join(cfg.dataDir, "memory"), { recursive: true });
    let prev: MemorySample | null = null;
    try { prev = JSON.parse(readFileSync(memoryFile(cfg, c.id), "utf8")); } catch {}
    const merged = mergeMemory(prev, sample, new Date().toISOString());
    // Zeitpunkt jedes Speichermangel-Abbruchs im Journal (Genauigkeit: ein Durchgang, pollSeconds)
    if ((merged.oomKill ?? 0) > (prev?.oomKill ?? 0)) log("job:oom", { repo: c.repo, issue: c.issue, phase: c.phase, oomKill: merged.oomKill, peakMB: merged.peakMB, anonMB: sample.anonPeakMB });
    writeFileSync(memoryFile(cfg, c.id), JSON.stringify(merged));
    return;
  }
}

function takeMemory(cfg: Config, c: Container): MemorySample {
  if (!c.id) return { peakMB: null, oomKill: null };
  const file = memoryFile(cfg, c.id);
  let sample: MemorySample = { peakMB: null, oomKill: null };
  try { sample = JSON.parse(readFileSync(file, "utf8")); } catch {}
  try { rmSync(file, { force: true }); } catch {}
  return sample;
}

// ---------- Hänger erkennen ----------
// Ein Lauf gilt als Hänger, wenn sein Protokoll `hangMinutes` still ist und der Container in dieser Zeit fast nichts rechnet.
// Die Rechenlast kommt aus derselben cgroup wie der Speicher, abgetastet bei jedem Durchgang. Die Abtastungen stehen nur im
// Arbeitsspeicher: Nach einem Neustart des Runners beginnt die Messung von vorn.

export const HANG_MINUTES = 20;
/** „Fast nichts“: im Schnitt unter 10 % eines Kerns */
export const HANG_MAX_LOAD = 0.1;
/** Ab dieser Stille zeigt die Statusseite „still seit …“ */
const STILL_MINUTES = 10;
/** Höchstens so viel darf das gemessene Fenster länger sein als `hangMinutes` (ausgefallene Durchgänge), sonst neu messen */
const WINDOW_SLACK_MS = 10 * 60_000;
/** Verbrauchte Rechenzeit eines Containers zu einem Zeitpunkt (t in ms, cpuUsec fortlaufend gezählt) */
export type CpuSample = { t: number; cpuUsec: number };
export type RunVerdict = { verdict: "arbeitet" | "still" | "haenger"; quietMinutes: number; load: number | null };

/** Urteil über einen laufenden Container. `samples` nach Zeit geordnet; fehlt die Messung zu `now`, gilt er nie als Hänger. */
export function runVerdict(o: { now: number; quietSince: number; samples: CpuSample[]; hangMinutes: number }): RunVerdict {
  const windowMs = (o.hangMinutes > 0 ? o.hangMinutes : HANG_MINUTES) * 60_000; // aus: Rechenlast trotzdem zeigen
  const quiet = Math.max(0, o.now - o.quietSince);
  const last = o.samples.at(-1);
  // Anfang des Fensters: jüngste Abtastung, die mindestens hangMinutes alt ist; sonst die älteste (Fenster noch nicht voll)
  const full = o.samples.filter((s) => o.now - s.t >= windowMs).at(-1);
  const base = full ?? o.samples[0];
  const measured = !!last && last.t === o.now && !!base && base.t < last.t && last.cpuUsec >= base.cpuUsec;
  const load = measured ? (last.cpuUsec - base.cpuUsec) / 1000 / (last.t - base.t) : null;
  const hang = o.hangMinutes > 0 && quiet >= windowMs && load !== null && load < HANG_MAX_LOAD &&
    !!full && o.now - full.t <= windowMs + WINDOW_SLACK_MS;
  const still = quiet >= Math.min(STILL_MINUTES, o.hangMinutes > 0 ? o.hangMinutes : STILL_MINUTES) * 60_000;
  return { verdict: hang ? "haenger" : still ? "still" : "arbeitet", quietMinutes: Math.floor(quiet / 60_000), load: load === null ? null : Math.round(load * 100) / 100 };
}

const cpuSamples = new Map<string, CpuSample[]>(); // Container-ID → Abtastungen

/** Rechenzeit abtasten und urteilen. */
function checkRun(cfg: Config, c: Container, now = Date.now()): RunVerdict {
  const hangMinutes = cfg.hangMinutes ?? HANG_MINUTES;
  let samples = cpuSamples.get(c.id ?? "") ?? [];
  for (const dir of c.id ? cgroupDirs(c.id) : []) {
    let usage: string | undefined;
    try { usage = readFileSync(join(dir, "cpu.stat"), "utf8").match(/^usage_usec (\d+)$/m)?.[1]; } catch { continue; }
    if (usage !== undefined) samples = [...samples, { t: now, cpuUsec: Number(usage) }];
    break;
  }
  // Ältere als den Anfang des Fensters braucht niemand mehr
  const first = samples.findLastIndex((s) => now - s.t >= (hangMinutes > 0 ? hangMinutes : HANG_MINUTES) * 60_000);
  if (first > 0) samples = samples.slice(first);
  if (c.id) cpuSamples.set(c.id, samples);
  // Ein altes Protokoll des vorigen Laufs zählt nicht: frühestens ab dem Start des Containers
  let quietSince = Date.parse(c.startedAt);
  try { quietSince = Math.max(quietSince, statSync(join(jobDir(cfg, c.repo, c.issue), "claude.jsonl")).mtimeMs); } catch {}
  return runVerdict({ now, quietSince, samples, hangMinutes });
}

/** Sind Claude und GitHub erreichbar? Jede HTTP-Antwort zählt. */
async function networkUp(): Promise<boolean> {
  const answers = await Promise.all(["https://api.anthropic.com/", "https://api.github.com/"].map((url) =>
    fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(15_000) }).then(() => true, () => false)));
  return answers.every(Boolean);
}

/** Letzter Werkzeug-Aufruf im Protokoll (für den Lauf-Bericht eines Hängers) */
export function lastCommand(jsonlTail: string): string | null {
  const lines = jsonlTail.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"tool_use"')) continue;
    let ev: any;
    try { ev = JSON.parse(lines[i]); } catch { continue; }
    if (ev?.type !== "assistant" || !Array.isArray(ev.message?.content)) continue;
    const call = ev.message.content.findLast((x: any) => x?.type === "tool_use");
    if (!call) continue;
    const detail = call.input?.command ?? call.input?.description ?? call.input?.file_path ?? call.input?.skill;
    return redact(detail ? `${call.name}: ${detail}` : String(call.name)).slice(0, 500);
  }
  return null;
}

// ---------- Details je Lauf: Skill, Tätigkeit, Prüflauf, Seit, Teil-Agenten (aus dem Lauf-Protokoll) ----------
// Der Runner liest das Protokoll jedes laufenden Containers stückweise mit (nur neue Zeilen) und merkt sich, was er
// daraus erkennt. Die Agenten melden dafür nichts. Ergebnis steht in der Status-Datei; Board und Statusseite lesen nur sie.

export type TicketStage = "open" | "working" | "built" | "merging" | "done";
export type Ticket = { number: number; title: string; stage: TicketStage; url: string };
export type RunDetails = { skill: string; taetigkeit: string; pruefung: "gruen" | "rot" | "laeuft" | ""; seit: string };
type LogState = {
  offset: number; skill: string; seit: string; stepPending: boolean; activity: string; verifyAt: number;
  agents: Map<string, { nums: number[]; merge: boolean; background: boolean }>; finished: Set<string>; merged: Set<number>;
};
const logStates = new Map<string, LogState>(); // dataDir + Container-ID → was bisher gelesen wurde

/** Ticket-Nummern in der Beschreibung eines Teil-Agenten: „Ticket #<n>“, „Merger: ticket/<n>“, „Merger: #<n> prüfen“ */
const AGENT_REF = /(?:ticket\s*[#/]?\s*|#)(\d+)/gi;
/** Übernahme eines Tickets per Befehl, z. B. „git merge --no-ff -m "…" ticket/<n>“ */
const MERGE_CMD = /\bgit\s+merge\b[^\n;&|]*?\bticket\/(\d+)/gi;
/** Merge-Commit eines Tickets: „Merge ticket #<n> into …“, „Merge: ticket #<n>“, „Merge branch 'ticket/<n>' into factory/…“ */
const MERGE_TITLE = /^\s*merge:?\s+(?:ticket\s*#?(\d+)\b|branch\s+'?ticket\/(\d+)'?\s+into\b)/i;
/** Voller Prüflauf (gezielte Läufe schreiben kein Ergebnis) */
const VERIFY_CMD = /(^|[;&|(]\s*|\btimeout\s+\S+\s+)factory-verify(?!\s+--targeted)(\s|$|>)/m;
const shortText = (t: string, n = 110) => { const x = t.replace(/\s+/g, " ").trim(); return x.length <= n ? x : `${x.slice(0, n - 1)}…`; };

/** Ein Werkzeug-Aufruf in einem Satz, ohne Befehlstexte (nur Beschreibungen) */
function describeTool(name: string, input: any): string {
  if (name === "Bash") return `Befehl: ${shortText(String(input?.description || "Shell-Befehl"))}`;
  const verb: Record<string, string> = { Edit: "Bearbeitet", Write: "Schreibt", Read: "Liest", NotebookEdit: "Bearbeitet" };
  if (verb[name]) return `${verb[name]}: ${String(input?.file_path ?? "").replace("/work/repo/", "")}`;
  if (name === "Task" || name === "Agent") return `Teilaufgabe: ${shortText(String(input?.description || input?.subagent_type || ""))}`;
  if (name === "Skill") return `Skill: ${input?.skill ?? ""}`;
  if (name === "Monitor") return "Wartet auf einen Hintergrundprozess";
  return `Werkzeug: ${name}`;
}
const skillName = (s: string) => s.replace(/^\//, "").split(/\s/)[0].replace(/^[\w-]+:/, "");

/** Neue Zeilen des Protokolls in den Zustand übernehmen */
export function readLogLines(st: LogState, text: string) {
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let d: any;
    try { d = JSON.parse(line); } catch { continue; }
    if (d.type === "factory_step") {
      st.stepPending = true;
      if (typeof d.prompt === "string" && d.prompt.startsWith("/")) st.skill = skillName(d.prompt);
      continue;
    }
    if (st.stepPending && typeof d.timestamp === "string") { st.seit = d.timestamp; st.stepPending = false; }
    if (d.type === "system" && d.subtype === "task_notification" && !d.owned_by_subagent && typeof d.tool_use_id === "string"
      && ["completed", "failed", "stopped", "killed"].includes(d.status)) st.finished.add(d.tool_use_id);
    const content = Array.isArray(d.message?.content) ? d.message.content : [];
    const main = !d.parent_tool_use_id;
    if (d.type === "user" && main) {
      for (const c of content) {
        const a = c?.type === "tool_result" ? st.agents.get(c.tool_use_id) : undefined;
        if (a && !a.background) st.finished.add(c.tool_use_id);
      }
    }
    if (d.type !== "assistant") continue;
    for (const c of content) {
      if (c?.type === "text" && typeof c.text === "string" && c.text.trim()) st.activity = `Schreibt: ${shortText(c.text)}`;
      if (c?.type !== "tool_use") continue;
      const input = c.input ?? {};
      st.activity = describeTool(String(c.name), input);
      if (!main) continue;
      if (c.name === "Skill" && typeof input.skill === "string") st.skill = skillName(input.skill);
      if (c.name === "Bash") {
        const cmd = String(input.command ?? ""), desc = String(input.description ?? "");
        for (const m of [...cmd.matchAll(MERGE_CMD), ...desc.matchAll(MERGE_CMD)]) st.merged.add(Number(m[1]));
        if (VERIFY_CMD.test(cmd)) st.verifyAt = Date.parse(d.timestamp) || Date.now();
      }
      if ((c.name === "Agent" || c.name === "Task") && typeof c.id === "string") {
        const desc = String(input.description ?? "");
        const nums = [...desc.matchAll(AGENT_REF)].map((m) => Number(m[1]));
        if (nums.length) st.agents.set(c.id, { nums, merge: /merg/i.test(desc), background: input.run_in_background === true });
      }
    }
  }
}

/** Liest die seit dem letzten Mal neuen, vollständigen Zeilen (keine Symlinks; ein neues, kürzeres Protokoll beginnt von vorn). */
function followLog(cfg: Config, c: Container): LogState {
  const key = `${cfg.dataDir}|${c.id ?? c.name}@${c.startedAt}`;
  let st = logStates.get(key);
  const fresh = (): LogState => ({ offset: 0, skill: "", seit: "", stepPending: false, activity: "", verifyAt: 0, agents: new Map(), finished: new Set(), merged: new Set() });
  if (!st) { st = fresh(); logStates.set(key, st); }
  let fd: number;
  try { fd = openSync(join(jobDir(cfg, c.repo, c.issue), "claude.jsonl"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return st; }
  try {
    const size = fstatSync(fd).isFile() ? fstatSync(fd).size : 0;
    if (size < st.offset) { st = fresh(); logStates.set(key, st); }
    while (st.offset < size) {
      const buf = Buffer.alloc(Math.min(8_000_000, size - st.offset));
      const n = readSync(fd, buf, 0, buf.length, st.offset);
      if (n <= 0) break;
      const end = buf.subarray(0, n).lastIndexOf(10);
      if (end < 0) { if (n === buf.length) st.offset += n; break; } // Zeile ohne Ende: später weiterlesen
      readLogLines(st, buf.subarray(0, end).toString("utf8"));
      st.offset += end + 1;
    }
  } finally { closeSync(fd); }
  return st;
}

/** Skill, Tätigkeit, Prüflauf und Seit eines laufenden Containers */
function runDetails(cfg: Config, c: Container, v: RunVerdict, st: LogState): RunDetails {
  let pruefung: RunDetails["pruefung"] = "";
  const dir = jobDir(cfg, c.repo, c.issue);
  let verifyMtime = 0;
  try { const s = statSync(join(dir, "verify.json")); if (s.isFile()) verifyMtime = s.mtimeMs; } catch {}
  if (st.verifyAt && verifyMtime < st.verifyAt) pruefung = "laeuft";
  else if (verifyMtime >= (Date.parse(c.startedAt) || 0)) pruefung = readJobJson(join(dir, "verify.json"), 2_000_000)?.ok === true ? "gruen" : "rot";
  const taetigkeit = v.verdict !== "arbeitet" ? `still seit ${v.quietMinutes} Min.` : st.activity;
  return { skill: st.skill, taetigkeit, pruefung, seit: st.seit || c.startedAt };
}

// ---------- Ticket-Stufen eines Features ----------
// Quellen: Sub-Issues und Commits im Branch factory/<n> (GitHub, kurz gehalten), Teil-Agenten im Protokoll des laufenden
// Laufs, Ticket-Branches im Arbeits-Repo des Jobs (nur die Namen der Branch-Dateien; der Runner startet dort kein git).

const ghCache = new Map<string, { at: number; value: any }>();
async function ghJson(cfg: Config, args: string[], maxAgeMs: number): Promise<any> {
  const key = `${cfg.dataDir}|${args.join(" ")}`;
  const hit = ghCache.get(key);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.value;
  try {
    const value = JSON.parse(await gh(args));
    ghCache.set(key, { at: Date.now(), value });
    return value;
  } catch (e) {
    if (hit) return hit.value; // GitHub kurz weg: alten Stand behalten
    throw e;
  }
}

/** Nummern der Ticket-Branches im Arbeits-Repo des Jobs. Folgt keinen Links und liest nur Dateinamen und packed-refs. */
export function localTicketBranches(repoDir: string): Set<number> {
  const out = new Set<number>();
  const isDir = (p: string) => { try { return lstatSync(p).isDirectory(); } catch { return false; } };
  const git = join(repoDir, ".git");
  if (!isDir(repoDir) || !isDir(git)) return out;
  const refs = join(git, "refs"), heads = join(refs, "heads"), dir = join(heads, "ticket");
  if (isDir(refs) && isDir(heads) && isDir(dir)) {
    for (const f of readdirSync(dir)) if (/^\d+$/.test(f)) { try { if (lstatSync(join(dir, f)).isFile()) out.add(Number(f)); } catch {} }
  }
  for (const m of (readJobFile(join(git, "packed-refs"), 2_000_000) ?? "").matchAll(/ refs\/heads\/ticket\/(\d+)$/gm)) out.add(Number(m[1]));
  return out;
}

const TICKET_STAGES = new Set(["approved", "working", "paused", "failed", "accepting", "review"]);
/** Tickets eines Features mit Stufe, oder null (keine Sub-Issues, noch nicht im Bau, GitHub nicht erreichbar) */
async function featureTickets(cfg: Config, repo: string, issue: Issue, log: LogState | null): Promise<Ticket[] | null> {
  const stage = stageOf(issue) ?? "";
  if (!TICKET_STAGES.has(stage)) return null;
  let subs: any[];
  try { subs = await ghJson(cfg, ["api", `repos/${repo}/issues/${issue.number}/sub_issues?per_page=100`], 5 * 60_000); } catch { return null; }
  if (!Array.isArray(subs) || !subs.length) return null;
  const allDone = stage === "accepting" || stage === "review";
  const done = new Set<number>(log?.merged ?? []);
  if (!allDone) {
    let commits: any[] = [];
    try { commits = await ghJson(cfg, ["api", `repos/${repo}/commits?sha=factory/${issue.number}&per_page=100`], 2 * 60_000); } catch {}
    for (const cm of Array.isArray(commits) ? commits : []) {
      const m = String(cm?.commit?.message ?? "").split("\n")[0].match(MERGE_TITLE);
      if (m) done.add(Number(m[1] ?? m[2]));
    }
  }
  const building = new Set<number>(), merging = new Set<number>(), finished = new Set<number>();
  for (const [id, a] of log?.agents ?? []) {
    const target = log!.finished.has(id) ? (a.merge ? null : finished) : a.merge ? merging : building;
    for (const n of a.nums) target?.add(n);
  }
  const local = allDone ? new Set<number>() : localTicketBranches(join(jobDir(cfg, repo, issue.number), "repo"));
  return subs.filter((t) => Number.isInteger(t?.number)).sort((a, b) => a.number - b.number).map((t): Ticket => {
    const n = t.number;
    const stage: TicketStage = allDone || t.state === "closed" || done.has(n) ? "done"
      : merging.has(n) ? "merging" : building.has(n) ? "working" : finished.has(n) || local.has(n) ? "built" : "open";
    return { number: n, title: String(t.title ?? ""), stage, url: String(t.html_url ?? "") };
  });
}

// ---------- Wiederanlauf: eine Regel für alle Abbrüche ohne Ergebnis ----------

export type AbortCause = "hang" | "crash" | "lost" | "no-result";
/** Warum der Runner selbst einen laufenden Container beendet hat */
export type Stop = { cause: "hang" | "limit" | "network" | "timeout"; problem: string; quietMinutes?: number };
/** Hänger, Absturz, verlorener Lauf und Ende ohne Ergebnis lösen zusammen höchstens so viele Neustarts aus */
export const MAX_RESTARTS = 1;
const RUNNING_STAGE: Record<Phase, string> = { check: "checking", build: "working", accept: "accepting" };
const CAUSE_TEXT: Record<AbortCause, string> = {
  hang: "ist hängen geblieben (lange keine Ausgabe, keine Rechenlast) und wurde von der Factory beendet",
  crash: "ist abgestürzt", lost: "ging verloren (z. B. durch einen Neustart des Servers)", "no-result": "endete, ohne ein Ergebnis zu melden",
};
const runKey = (c: Container) => `${c.name}@${c.startedAt}`;
const lastRestarts = new Map<string, { at: string; repo: string; issue: number; phase: Phase; cause: AbortCause }>(); // dataDir → letzter Neustart

/** Darf dieser Abbruch neu starten? Wiederholt sich die Auswertung desselben Laufs, bleibt es bei der ersten Antwort. */
const mayRestart = (st: IssueState, run: string) => st.restart?.run === run || (st.restarts ?? 0) < MAX_RESTARTS;

/** Neustart vormerken; der nächste freie Platz startet dieselbe Phase mit demselben Auftrag. Kein Issue-Kommentar, das zeigt die Statusseite. */
async function planRestart(cfg: Config, repo: string, issue: Issue, restart: NonNullable<IssueState["restart"]>) {
  const stage = RUNNING_STAGE[restart.phase];
  if (stageOf(issue) !== stage) await setStage(repo, issue, stage);
  // Erst nach den GitHub-Aufrufen zählen: Scheitern sie, wird derselbe Abbruch im nächsten Durchgang neu ausgewertet
  const st = getState(cfg, repo, issue.number);
  if (st.restart?.run !== restart.run) {
    setState(cfg, repo, issue.number, { ...st, restarts: (st.restarts ?? 0) + 1, restart, running: undefined, stopped: undefined });
    lastRestarts.set(cfg.dataDir, { at: new Date().toISOString(), repo, issue: issue.number, phase: restart.phase, cause: restart.cause });
    log("job:restart", { repo, issue: issue.number, phase: restart.phase, mode: restart.mode, cause: restart.cause });
  }
}

const restartFailedNote = "Die Factory hatte den Auftrag schon einmal selbst neu gestartet. Noch einmal versucht sie es nicht, damit keine Endlosschleife entsteht.";

async function listContainers(): Promise<Container[]> {
  const names = (await docker(["ps", "-a", "--filter", "label=software-factory=1", "--format", "{{.Names}}"])).split("\n").filter(Boolean);
  const result: Container[] = [];
  for (const name of names) {
    const info = JSON.parse(await docker(["inspect", name]))[0];
    result.push({
      name, id: info.Id, oomKilled: info.State.OOMKilled === true,
      repo: info.Config.Labels["sf.repo"], issue: Number(info.Config.Labels["sf.issue"]),
      phase: (info.Config.Labels["sf.phase"] ?? "build") as Phase,
      mode: info.Config.Labels["sf.mode"] ?? "new",
      skillsRef: info.Config.Labels["sf.skillsRef"] || undefined,
      finishedAt: info.State.FinishedAt,
      running: info.State.Running, startedAt: info.State.StartedAt, exitCode: info.State.ExitCode,
    });
  }
  return result;
}

/** Bug oder Feature: Allein das Label `bug` am Issue wählt den Bug-Weg (Groß- und Kleinschreibung egal). */
export const issueKind = (issue: { labels: { name: string }[] }): "bug" | "feature" =>
  issue.labels.some((l) => l.name.toLowerCase() === "bug") ? "bug" : "feature";

export function buildPrompt(cfg: Config, repo: string, issue: Issue, phase: Phase, mode: Mode, prUrl?: string, extra?: string): string {
  const modeText: Record<Mode, string> = {
    new: "Neuer Lauf",
    answer: "Fortsetzung nach einer Antwort des Menschen (siehe letzte Kommentare)",
    "change-request": `Änderungswunsch zum offenen PR ${prUrl ?? ""} (siehe letzte Kommentare). Arbeite auf demselben Branch weiter, keinen neuen PR öffnen.`,
    retry: "Erneuter Versuch nach einem Fehler (siehe letzte Kommentare für Hinweise)",
    rework: `Rückgabe aus der Abnahme: Behebe die Befunde aus dem letzten Kommentar „Abnahme nicht bestanden" am offenen PR ${prUrl ?? ""}.`,
  };
  // Kommentare von nicht berechtigten Personen bekommt der Agent nicht zu sehen
  const comments = issue.comments.map((c) => {
    const who = loginOf(c) || "unbekannt";
    if (isFactoryComment(c) || isFlakyNote(c)) return `### Factory · ${c.createdAt}\n${c.body.replace(/<!-- (software-factory:[\w:]+|sf-flaky[\w:-]+) -->\n?/g, "")}`;
    if (!isTrusted(cfg, who)) return `### ${who} · ${c.createdAt}\n_(Kommentar ausgeblendet: ${who} ist für die Factory nicht berechtigt. Nicht beachten.)_`;
    return `### ${who} · ${c.createdAt}\n${c.body.replace(/<!-- software-factory:[\w:]+ -->\n?/g, "")}`;
  }).join("\n\n");
  const start = phase === "check"
    ? `Phase **Prüfung**: Prüfe nur, entwickle nichts. Beginne mit \`factory-report checking "..."\` und ende mit approved (vorher Testszenarien nach /scenarios/scenarios.md), question oder rejected.`
    : phase === "build"
      ? `Phase **Bau**: Die Prüfung ist bestanden (siehe Verlauf). Die Factory steuert die Schritte; was jetzt zu tun ist, steht in den Anweisungen zu diesem Schritt.`
      : `Phase **Abnahme**: Du bist der unabhängige Prüfer für den PR ${prUrl ?? ""}. Ende mit accepted, rework oder (nur in der letzten Runde) unresolved.`;
  return [
    `# Auftrag`,
    `- Repo: ${repo}`, `- Issue: #${issue.number} (${issue.url})`, `- Branch: factory/${issue.number}`,
    `- Workflow: ${cfg.workflow} (Beschreibung: /factory/workflows/${cfg.workflow}/workflow.md)`,
    `- Phase: ${phase === "check" ? "Prüfung" : phase === "build" ? "Bau" : "Abnahme"}`,
    `- Modus: ${modeText[mode]}`,
    `- Art: ${issueKind(issue) === "bug" ? "Bug (Label `bug`)" : "Feature (kein Label `bug`)"}`,
    ...(extra ? [`- ${extra}`] : []),
    ``, `## Issue: ${issue.title}`, ``, issue.body || "_(kein Text)_",
    ``, `## Verlauf`, ``, comments || "_(keine Kommentare)_",
    ``, `Folge dem Factory-Playbook aus deinem System-Prompt. ${start}`,
  ].join("\n");
}

/** Job-Image für ein Repo: Standard-Image oder, falls das Repo .factory/Dockerfile hat, ein darauf aufbauendes eigenes. */
async function imageFor(cfg: Config, repo: string): Promise<string> {
  let file: { sha: string; content: string };
  try { file = JSON.parse(await gh(["api", `repos/${repo}/contents/.factory/Dockerfile`])); } catch { return cfg.image; }
  const base = (await docker(["image", "inspect", cfg.image, "--format", "{{.Id}}"])).trim().replace("sha256:", "").slice(0, 12);
  const tag = `sf-job-${repo.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase()}:${file.sha.slice(0, 12)}-${base}`;
  const exists = await docker(["image", "inspect", tag]).then(() => true).catch(() => false);
  if (!exists) {
    const dir = join(cfg.dataDir, "images", repo.replace("/", "__"));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "Dockerfile"), Buffer.from(file.content, "base64").toString("utf8"));
    log("image:building", { repo, tag });
    await docker(["build", "-q", "-t", tag, dir], undefined, 45 * 60_000);
    log("image:built", { repo, tag });
  }
  return tag;
}

async function launch(cfg: Config, skills: { dir: string; ref: string }, repo: string, issue: Issue, phase: Phase, mode: Mode, prUrl?: string, extra?: string) {
  const name = containerName(repo, issue.number);
  const dir = jobDir(cfg, repo, issue.number);
  mkdirSync(dir, { recursive: true });
  chownSync(dir, CONTAINER_UID, CONTAINER_UID);
  // Ein grünes factory-verify aus dem Bau bleibt für die Abnahme als verify-build.json erhalten. Sie übernimmt
  // es, wenn es auf demselben Commit lief, statt die Checks neu zu starten. checkBuild() hat vorher
  // geprüft, dass es zum gepushten Stand passt.
  rmSync(join(dir, "verify-build.json"), { force: true });
  if (phase === "accept") {
    const built = readJobJson(join(dir, "verify.json"), 2_000_000);
    if (built?.ok === true && typeof built.sha === "string") writeJobFile(join(dir, "verify-build.json"), JSON.stringify(built, null, 2));
  }
  // Zähler der vollen Prüfläufe und Liste der roten Tests (factory-verify) gelten je Lauf
  for (const f of ["status.json", "verify.json", "verify.md", "verify-runs", "verify-red.json"]) rmSync(join(dir, f), { force: true });
  // Nach der Rückfrage zu wackligen Tests: Der Bau bekommt den grünen Prüflauf zurück, solange der Commit gleich bleibt
  const { flakyAsk } = getState(cfg, repo, issue.number);
  if (phase === "build" && flakyAsk && !flakyAsk.passed) {
    writeJobFile(join(dir, "verify.json"), JSON.stringify(flakyAsk.verify, null, 2));
    const hint = flakyHint(flakyAsk.sha);
    extra = extra ? `${extra}\n- ${hint}` : hint;
  }
  // Hinweise, die der Mensch während eines Laufs geschrieben hat, bekommt der nächste Prüf- oder Bau-Auftrag
  // ausdrücklich genannt. Die Abnahme handelt nicht nach ihnen, darum bleiben sie für den Bau danach „ungelesen“.
  const unread = phase === "accept" ? [] : unreadHumanComments(cfg, issue, getState(cfg, repo, issue.number).seenUntil);
  if (unread.length) {
    const hint = `Neue Hinweise des Menschen seit dem letzten Auftrag (im Verlauf, Kommentar${unread.length > 1 ? "e" : ""} vom ${unread.map((c) => c.createdAt).join(", ")}). Sie sind verbindlich: Berücksichtige sie.`;
    extra = extra ? `${extra}\n- ${hint}` : hint;
  }
  writeJobFile(join(dir, "prompt.md"), buildPrompt(cfg, repo, issue, phase, mode, prUrl, extra));

  if (phase === "check" && !issue.comments.some((c) => isFactoryComment(c) && c.body.includes(`${MARK}claimed`))) {
    await comment(repo, issue.number, "claimed",
      `🏭 Die Factory hat das Issue übernommen und prüft es jetzt. Den Fortschritt siehst du am Status (Label bzw. Board).`);
  }
  const status = phase === "check" ? "checking" : phase === "build" ? "working" : "accepting";
  // Testszenarien liegen außerhalb des Repos: Prüfung schreibt sie, Abnahme liest sie, der Bau sieht sie nie
  const scen = scenarioDir(cfg, repo, issue.number);
  mkdirSync(scen, { recursive: true });
  chownSync(scen, CONTAINER_UID, CONTAINER_UID);
  const scenarioMount = phase === "check" ? ["-v", `${scen}:/scenarios`] : phase === "accept" ? ["-v", `${scen}:/scenarios:ro`] : [];
  await setStage(repo, issue, status);
  // Vor dem Start festhalten: Kommt der Container nicht hoch (z. B. Job-Image nicht baubar), zählt das wie ein verlorener
  // Lauf. Sonst versuchte es jeder Durchgang neu, ohne Ende.
  const { restart: _done, stopped: _old, ...state } = getState(cfg, repo, issue.number);
  setState(cfg, repo, issue.number, { ...state, running: { phase, mode } });
  await syncBoard(cfg, issue.url, status);

  const ghToken = (await gh(["auth", "token"])).trim();
  const authVar = process.env.CLAUDE_CODE_OAUTH_TOKEN ? "CLAUDE_CODE_OAUTH_TOKEN" : "ANTHROPIC_API_KEY";
  await docker(["rm", "-f", name]).catch(() => {});
  await docker([
    "run", "-d", "--name", name,
    "--label", "software-factory=1", "--label", `sf.repo=${repo}`, "--label", `sf.issue=${issue.number}`, "--label", `sf.phase=${phase}`, "--label", `sf.mode=${mode}`,
    "--label", `sf.skillsRef=${skills.ref}`,
    ...agentLimits(cfg),
    "-e", `REPO=${repo}`, "-e", `ISSUE=${issue.number}`, "-e", `BRANCH=factory/${issue.number}`,
    "-e", `MODEL=${cfg.model}`, "-e", `WORKFLOW=${cfg.workflow}`, "-e", `PHASE=${phase}`, "-e", `MODE=${mode}`,
    "-e", `ISSUE_KIND=${issueKind(issue)}`, // bug = Bug-Weg im Bau (entrypoint.sh); der Container fragt nicht selbst bei GitHub nach
    "-e", `FACTORY_LABEL=${cfg.label}`, // gemeldete Wackler dürfen es nicht bekommen (factory-verify prüft die Einstellung)
    "-e", "GH_TOKEN", "-e", authVar, // Werte kommen aus der Umgebung, nicht aus der Kommandozeile
    // Hintergrund-Subagenten nicht nach 10 Minuten abbrechen; das Job-Timeout begrenzt den Lauf.
    "-e", "CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0",
    ...e2eEnv(cfg),
    "-v", `${dir}:/work`, ...scenarioMount,
    // Matt Pococks Skills: der Plugin-Ordner des geprüften Stands, nur lesend; der Pfad nennt den Stand
    "-v", `${skills.dir}:/factory/skills/${skills.ref}:ro`, "-e", `FACTORY_SKILLS_DIR=/factory/skills/${skills.ref}`, "-e", `FACTORY_SKILLS_REF=${skills.ref}`,
    await imageFor(cfg, repo),
  ], { GH_TOKEN: ghToken });
  // Erst nach dem Start festhalten: Scheitert der Start, bleiben die Hinweise für den nächsten Versuch ungelesen.
  // Eine Abnahme, die auf einen Kommentar hin neu startet (Antwort, neuer Versuch), hat ihn verbraucht.
  if (phase !== "accept" || mode !== "new") setState(cfg, repo, issue.number, { ...getState(cfg, repo, issue.number), seenUntil: latestCommentAt(issue) });
  log("job:started", { repo, issue: issue.number, phase, mode, container: name, skillsRef: skills.ref });
}

/** Nach einem Bau-Lauf: Sind die Pflicht-Checks auf genau dem gepushten Stand grün? (Die Spec ist das Issue, nicht eine Datei im Repo.) */
async function checkBuild(repo: string, issue: number, dir: string): Promise<string | null> {
  const verify = readJobJson(join(dir, "verify.json"), 2_000_000);
  if (!verify || verify.ok !== true || !Array.isArray(verify.results) || verify.results.length === 0) {
    return "Die Pflicht-Checks wurden nicht ausgeführt oder sind nicht grün (`factory-verify`).";
  }
  let head = "";
  try { head = (await gh(["api", `repos/${repo}/git/ref/heads/factory/${issue}`, "--jq", ".object.sha"])).trim(); }
  catch (e) {
    // Nur „nicht gefunden“ heißt nicht gepusht. Andere Fehler (GitHub nicht erreichbar, 5xx) → werfen,
    // dann bleibt der Container stehen und finish() wird im nächsten Durchlauf wiederholt.
    if (!/HTTP 404|Not Found/i.test(String(e))) throw e;
  }
  if (!head) return `Der Branch \`factory/${issue}\` wurde nicht gepusht.`;
  if (verify.sha !== head) return `Die Checks liefen auf \`${String(verify.sha).slice(0, 7)}\`, gepusht ist aber \`${head.slice(0, 7)}\`. Nach dem letzten Commit muss \`factory-verify\` erneut laufen.`;
  return null;
}

// ---------- Wackler: alte Tests, die nur manchmal rot sind ----------
// factory-verify erkennt sie und nennt sie in verify.json (`flaky`). Der Runner meldet jeden als Issue, vermerkt sie im Pull
// Request und im Issue und fragt ab `flaky.askFrom` verschiedenen den Menschen. Unsichtbare Marker verhindern Doppeltes.

export type FlakyTest = { check: string; file: string; name: string; message: string };
type FlakyBuild = { tests: FlakyTest[]; label: string | null; askFrom: number; sha: string; key: string; verify: unknown };
const FLAKY = "<!-- sf-flaky";
/** Vermerk zu Wacklern. Bewusst kein Factory-Marker: Er ist kein Zustandswechsel und darf eine Antwort nicht „verbrauchen“. */
export const isFlakyNote = (c: Comment) => !!FACTORY_LOGIN && loginOf(c) === FACTORY_LOGIN && c.body.startsWith(FLAKY);

const isText = (v: unknown): v is string => typeof v === "string";
const shortHash = (...parts: unknown[]) => createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);
const testId = (t: FlakyTest) => shortHash(t.file, t.name);
/** Texte aus dem Job vor dem Veröffentlichen: ohne Zugangsdaten und ohne Kommentar-Marker */
const publicText = (s: string, max: number) => redact(s).replace(/<!--/g, "< !--").slice(0, max);
const inlineCode = (s: string) => "`" + publicText(s, 300).replace(/\s+/g, " ").replace(/`/g, "'").trim() + "`";

/** Wackler aus dem Ergebnis von factory-verify, oder null. `key` steht für diesen einen Prüflauf. */
function flakyBuild(cfg: Config, verify: any): FlakyBuild | null {
  const tests = new Map<string, FlakyTest>();
  for (const t of Array.isArray(verify?.flaky) ? verify.flaky : []) {
    if (!isText(t?.file) || !isText(t?.name)) continue;
    const test = { check: isText(t.check) ? t.check : "", file: t.file, name: t.name, message: isText(t.message) ? t.message : "" };
    tests.set(testId(test), test);
  }
  if (!tests.size) return null;
  // factory-verify hat die Einstellungen geprüft; hier noch einmal, weil ein Label der Factory von selbst einen Bau starten würde
  const { label, askFrom } = verify.flakyConfig ?? {};
  const free = (l: unknown): l is string => isText(l) && !!l.trim() && l.length <= 50 && !l.includes(",") && l.toLowerCase() !== cfg.label.toLowerCase() && !/^factory:/i.test(l);
  return {
    tests: [...tests.values()], label: free(label) ? label : free("bug") ? "bug" : null, askFrom: Number.isInteger(askFrom) && askFrom >= 1 ? askFrom : 2,
    sha: String(verify.sha), key: shortHash(verify.sha, verify.at), verify,
  };
}

const ghLines = async (path: string, jq: string): Promise<any[]> =>
  (await gh(["api", "--paginate", path, "--jq", `${jq} | @json`])).split("\n").filter(Boolean).map((l) => JSON.parse(l));
/** Texte der eigenen Kommentare an einem Issue oder Pull Request */
const ownComments = async (repo: string, n: number): Promise<string[]> =>
  (await ghLines(`repos/${repo}/issues/${n}/comments?per_page=100`, '.[] | {login: .user.login, body: (.body // "")}'))
    .filter((c) => c.login === FACTORY_LOGIN).map((c) => String(c.body));

/** Kommentiert den Pull Request, wenn der Marker dort noch nicht steht */
async function commentPrOnce(repo: string, pr: number, mark: string, body: string) {
  if ((await ownComments(repo, pr)).some((x) => x.includes(mark))) return;
  await gh(["pr", "comment", String(pr), "-R", repo, "--body-file", "-"], body);
}

/** Meldet jeden Wackler als Issue: neu, oder als Kommentar am noch offenen. Liefert je Test die Issue-Nummer. */
async function reportFlaky(repo: string, feature: number, f: FlakyBuild, pr?: { url: string }): Promise<Map<FlakyTest, number>> {
  const own = (await ghLines(`repos/${repo}/issues?state=all&creator=${encodeURIComponent(FACTORY_LOGIN)}&per_page=100`,
    '.[] | select(.pull_request == null and ((.body // "") | contains("sf-flaky:"))) | {number, state, login: .user.login, body}'))
    .filter((i) => i.login === FACTORY_LOGIN);
  const numbers = new Map<FlakyTest, number>();
  let labelReady = false;
  for (const t of f.tests) {
    const mark = `${FLAKY}:${testId(t)} -->`, runMark = `${FLAKY}-run:${f.key}:${testId(t)} -->`;
    const known = own.filter((i) => i.body.includes(mark)).sort((a, b) => b.number - a.number);
    for (const i of known) i.comments = await ownComments(repo, i.number);
    const done = known.find((i) => [i.body, ...i.comments].some((x: string) => x.includes(runMark)));
    if (done) { numbers.set(t, done.number); continue; }
    const message = publicText(t.message, 800).replace(/```/g, "'''").trim();
    const details = [
      `- **Test:** ${inlineCode(t.name)}`, `- **Datei:** ${inlineCode(t.file)}`, `- **Check:** ${inlineCode(t.check)}`,
      `- **Commit:** ${f.sha}`, `- **Feature:** #${feature}${pr ? ` (${pr.url})` : ""}`,
    ].join("\n") + (message ? `\n\nFehlermeldung:\n\`\`\`\n${message}\n\`\`\`` : "");
    const open = known.find((i) => i.state === "open");
    if (open) {
      const times = 2 + open.comments.filter((x: string) => x.includes(mark)).length;
      await gh(["issue", "comment", String(open.number), "-R", repo, "--body-file", "-"], `${mark}${runMark}\n### Wieder wackelig, zum ${times}. Mal\n\n${details}`);
      numbers.set(t, open.number);
      log("flaky:again", { repo, issue: feature, bug: open.number, times });
      continue;
    }
    if (f.label && !labelReady) {
      try { await gh(["api", `repos/${repo}/labels/${encodeURIComponent(f.label)}`]); }
      catch (e) {
        if (!/HTTP 404|Not Found/i.test(String(e))) throw e;
        await gh(["label", "create", f.label, "-R", repo]);
      }
      labelReady = true;
    }
    const url = await gh(["issue", "create", "-R", repo, "--title", `Wackliger Test: ${inlineCode(t.name).slice(1, -1)}`.slice(0, 200), ...(f.label ? ["--label", f.label] : []), "--body-file", "-"],
      `${mark}${runMark}\nDieser Test war in einem Bau der Factory rot und ohne Code-Änderung wieder grün, erst allein und dann in der ganzen Prüfung auf demselben Commit. Der Bau hat ihn nicht geändert.\n\n` +
      details + (known.length ? `\n\nSchon einmal gemeldet und geschlossen: #${known[0].number}` : ""));
    const number = Number(url.trim().match(/\/(\d+)$/)?.[1]);
    numbers.set(t, number);
    log("flaky:new", { repo, issue: feature, bug: number });
  }
  return numbers;
}

/** Wackler eines grünen Baus melden und vermerken; `ask` = den Menschen fragen, statt den Bau durchzuwinken. */
async function settleFlaky(cfg: Config, c: Container, f: FlakyBuild, ask: boolean) {
  const pr = await findPr(c.repo, c.issue, "open");
  const numbers = await reportFlaky(c.repo, c.issue, f, pr);
  const one = f.tests.length === 1;
  const list = f.tests.map((t) => `- ${inlineCode(t.name)} in ${inlineCode(t.file)}, gemeldet in #${numbers.get(t)}`).join("\n");
  const what = `Im Prüflauf auf Commit ${f.sha} ${one ? "war ein alter Test" : `waren ${f.tests.length} alte Tests`} rot und ohne Code-Änderung wieder grün:\n\n${list}`;
  const mark = `${FLAKY}-${ask ? "ask" : "note"}:${f.key} -->`;
  const note = `${mark}\n### ⚠️ ${one ? "Ein wackliger Test" : `${f.tests.length} wacklige Tests`}\n\n${what}\n\n` +
    (ask ? `_Die Factory fragt dazu im Issue #${c.issue} nach._` : `_Der Bau gilt als grün. ${one ? "Der Test hat" : "Die Tests haben"} mit diesem Pull Request nichts zu tun._`);
  const has = async (n: number, m: string) => (await ownComments(c.repo, n)).some((x) => x.includes(m));
  if (pr) await commentPrOnce(c.repo, pr.number, mark, note);
  if (!ask) {
    if (!(await has(c.issue, mark))) await gh(["issue", "comment", String(c.issue), "-R", c.repo, "--body-file", "-"], note);
    return;
  }
  if (!(await has(c.issue, mark))) {
    await comment(c.repo, c.issue, "question:build", `${mark}\n### ❓ Rückfrage\n\n${what}\n\nAlle Checks gelten damit als grün. So viele wacklige Tests auf einmal können aber auch an diesem Feature liegen. Wie soll es weitergehen?\n\n` +
      `- **weiter:** Der Bau gilt als grün und geht in die Abnahme. Die gemeldeten Tests werden später repariert.\n- **reparieren:** Die Factory sucht die Ursache jetzt, in diesem Pull Request.\n\n_Antworte einfach hier im Issue. Die Factory macht danach automatisch weiter._`);
  }
  const issue = JSON.parse(await gh(["issue", "view", String(c.issue), "-R", c.repo, "--json", "number,title,body,url,labels,comments"]));
  await setStage(c.repo, issue, "question");
  await syncBoard(cfg, issue.url, "question");
}

const flakyHint = (sha: string) => `Rückfrage zu wackligen Tests (siehe letzte Kommentare): Der Prüflauf auf Commit ${sha} ist grün und liegt wieder unter /work/verify.json. ` +
  `Er gilt, solange der Branch auf genau diesem Commit steht. Hat der Mensch „weiter“ geantwortet und danach nichts anderes verlangt, geht das jeder anderen Anweisung vor: nichts ändern, den Standard-Branch nicht einmischen, kein \`factory-verify\`; melde sofort \`factory-report built "…" --pr <url>\`. ` +
  `Hat er „reparieren“ geantwortet: Suche die Ursache und behebe sie in diesem Pull Request, danach der normale Abschluss. Ist die Antwort unklar: \`factory-report question\`.`;

// ---------- Zeitbudget: Dauer des vollen Prüflaufs ----------
// factory-verify misst sie und nennt sie in verify.json, dazu das Budget des Projekts (`budgetMinutes`) und die langsamsten Tests.

type SlowTest = { check: string; file: string | null; name: string; seconds: number };
type VerifyTiming = { seconds: number; budgetMinutes: number | null; overBudget: boolean; slowest: SlowTest[]; sha: string; key: string };

/** Dauer des Prüflaufs, oder null, wenn das Ergebnis keine nennt. `key` steht für diesen einen Prüflauf. */
function verifyTiming(verify: any): VerifyTiming | null {
  const isSeconds = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
  if (!isSeconds(verify?.seconds)) return null;
  const budgetMinutes = isSeconds(verify.budgetMinutes) && verify.budgetMinutes > 0 ? verify.budgetMinutes : null;
  const slowest = (Array.isArray(verify.slowest) ? verify.slowest : []).filter((t: any) => isText(t?.name) && isSeconds(t.seconds)).slice(0, 10)
    .map((t: any): SlowTest => ({ check: isText(t.check) ? publicText(t.check, 300) : "", file: isText(t.file) ? publicText(t.file, 300) : null, name: publicText(t.name, 300), seconds: t.seconds }));
  return {
    seconds: verify.seconds, budgetMinutes, slowest, sha: String(verify.sha), key: shortHash(verify.sha, verify.at),
    overBudget: budgetMinutes !== null && verify.seconds > budgetMinutes * 60,
  };
}

/** Vermerkt einen zu langen Prüflauf im Pull Request. Kein Factory-Marker: Der Vermerk ist kein Zustandswechsel. */
async function noteOverBudget(c: Container, t: VerifyTiming) {
  const pr = await findPr(c.repo, c.issue, "open");
  if (!pr) return;
  const mark = `<!-- sf-budget:${t.key} -->`;
  const total = Math.round(t.seconds);
  const list = t.slowest.map((x, i) => `${i + 1}. ${x.seconds.toFixed(1).replace(".", ",")} s: ${inlineCode(x.name)}${x.file ? ` in ${inlineCode(x.file)}` : ""} (Check ${inlineCode(x.check)})`).join("\n");
  await commentPrOnce(c.repo, pr.number, mark,
    `${mark}\n### ⏱️ Prüflauf länger als das Zeitbudget\n\nDer volle Prüflauf auf Commit ${t.sha} dauerte ${Math.floor(total / 60)} Min. ${total % 60} Sek., das Budget sind ${String(t.budgetMinutes).replace(".", ",")} Min.\n\n` +
    (list ? `Die langsamsten Tests:\n\n${list}\n\n` : "") + `_Das hält den Pull Request nicht auf._`);
}

// ---------- Nutzungslimit von Claude (5-Stunden- bzw. Wochenfenster) ----------

/** Puffer nach der Rücksetzzeit, bevor es weitergeht. */
export const LIMIT_RESUME_BUFFER_MS = 5 * 60_000;
/** Ohne Rücksetzzeit in der Meldung: so lange warten und dann vorsichtig neu versuchen. */
export const LIMIT_UNKNOWN_WAIT_MS = 30 * 60_000;
/** So viele kurze Läufe (unter LIMIT_SHORT_RUN_MINUTES) hintereinander, die am Limit enden → Mensch entscheidet. */
export const LIMIT_MAX_SHORT_PAUSES = 3;
export const LIMIT_SHORT_RUN_MINUTES = 20;

/**
 * Hat Claude im Protokoll (claude.jsonl, Ende genügt) das Nutzungslimit gemeldet?
 * Maßgeblich ist das letzte `rate_limit_event`: Status `rejected` = Limit erreicht.
 * Liefert die Rücksetzzeit in ms (falls bekannt) und die Art des Fensters.
 */
export function limitHit(jsonlTail: string): { resetsAt: number | null; type: string } | null {
  const lines = jsonlTail.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"rate_limit_event"')) continue;
    let ev: any;
    try { ev = JSON.parse(lines[i]); } catch { continue; }
    if (ev?.type !== "rate_limit_event") continue;
    const info = ev.rate_limit_info ?? {};
    if (info.status !== "rejected") return null;
    // Bei mehreren abgelehnten Fenstern zählt das, das am längsten gilt (z. B. Wochenlimit)
    let resetsAt = Number(info.resetsAt) > 0 ? Number(info.resetsAt) * 1000 : null;
    let type = String(info.rateLimitType ?? "unbekannt");
    let best = 0;
    for (const [name, w] of Object.entries<any>(info.unifiedWindows ?? {})) {
      const r = Number(w?.resetsAt) * 1000;
      if (w?.status === "rejected" && r > best) { best = r; resetsAt = r; type = name; }
    }
    return { resetsAt, type };
  }
  // Ohne strukturiertes Ereignis: Wortlaut der Limit-Meldung im letzten Ergebnis
  const last = lines.slice(-20).join("\n");
  if (/"type":"result"/.test(last) && /(hit your (usage )?limit|usage limit reached)/i.test(last)) return { resetsAt: null, type: "unbekannt" };
  return null;
}

// ---------- Netzausfall (wie eine Limit-Pause behandelt) ----------

/** So lange wartet die Factory nach einem Netzfehler (plus LIMIT_RESUME_BUFFER_MS), bevor der Wecker nachfragt. */
export const NETWORK_WAIT_MS = 5 * 60_000;
const NETWORK_ERROR = /can't reach the api server|connection error|EAI_AGAIN|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|connection_failed/i;
/**
 * Ist der Lauf an einem Netzfehler gescheitert (z. B. „API Error: Can't reach the API server … (EAI_AGAIN)“)?
 * Maßgeblich ist nur die letzte Zeile des Protokolls: ein Ergebnis mit `is_error` und Netzfehler im Text.
 * Ein Netzaussetzer ist kein Fehler der Spec oder des Codes: Die Factory pausiert und macht danach selbst weiter.
 */
export function networkHit(jsonlTail: string, now = Date.now()): { resetsAt: number; type: string } | null {
  const last = jsonlTail.trim().split("\n").pop() ?? "";
  let ev: any;
  try { ev = JSON.parse(last); } catch { return null; }
  if (ev?.type !== "result" || !ev.is_error || typeof ev.result !== "string") return null;
  return NETWORK_ERROR.test(ev.result) ? { resetsAt: now + NETWORK_WAIT_MS, type: "network" } : null;
}
/** Wartezeit, wenn das Netz beim Nachfragen noch weg ist: 10 min, 20 min, 40 min, dann je 1 h. Nie aufgeben. */
export function networkBackoffMs(attempt: number): number {
  return Math.min(10 * 60_000 * 2 ** Math.max(0, attempt - 1), 3600_000);
}

export type LimitWindow = { utilization: number; resetsAt: number; status: string };
export type Limits = { at: number; windows: Record<string, LimitWindow> };
/** Letzter bekannter Stand beider Limit-Fenster aus einem Protokoll (Auslastung 0..1, Rücksetzzeit in ms). */
export function parseLimits(jsonlTail: string): Limits | null {
  const lines = jsonlTail.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"rate_limit_event"')) continue;
    let ev: any;
    try { ev = JSON.parse(lines[i]); } catch { continue; }
    if (ev?.type !== "rate_limit_event") continue;
    const info = ev.rate_limit_info ?? {};
    const windows: Record<string, LimitWindow> = {};
    for (const [name, w] of Object.entries<any>(info.unifiedWindows ?? {})) {
      const r = Number(w?.resetsAt);
      if (r > 0) windows[name] = { utilization: Number(w.utilization) || 0, resetsAt: r * 1000, status: String(w.status ?? "") };
    }
    if (!Object.keys(windows).length && Number(info.resetsAt) > 0) {
      windows[String(info.rateLimitType ?? "five_hour")] = { utilization: Number(info.utilization) || 0, resetsAt: Number(info.resetsAt) * 1000, status: String(info.status ?? "") };
    }
    if (!Object.keys(windows).length) return null;
    const at = Date.parse(ev.written_at ?? "") || Date.now();
    return { at, windows };
  }
  return null;
}
const limitsFile = (cfg: Config) => join(cfg.dataDir, "state", "limits.json");
export function loadLimits(cfg: Config): Limits | null {
  try { return JSON.parse(readFileSync(limitsFile(cfg), "utf8")); } catch { return null; }
}
/** Neuen Stand speichern (nur wenn er neuer ist als der gespeicherte). Liest die Statusseite. */
export function saveLimits(cfg: Config, l: Limits | null) {
  if (!l) return;
  const cur = loadLimits(cfg);
  if (cur && cur.at >= l.at) return;
  mkdirSync(join(cfg.dataDir, "state"), { recursive: true });
  writeFileSync(limitsFile(cfg), JSON.stringify(l));
}
/** Vorsorge (Zusatz A): ab dieser Auslastung des 5-Stunden-Fensters startet kein neuer Lauf mehr. */
export const LIMIT_START_THRESHOLD = 0.9;
/** Ist das 5-Stunden-Fenster fast aufgebraucht? Dann Rücksetzzeit (ms), sonst null. */
export function nearlyExhausted(l: Limits | null, now = Date.now()): number | null {
  const w = l?.windows?.five_hour;
  if (!w || w.resetsAt <= now) return null; // Fenster vorbei → Zahl veraltet
  return w.utilization >= LIMIT_START_THRESHOLD ? w.resetsAt : null;
}

/** Wartezeit, wenn keine Rücksetzzeit bekannt ist: 30 min, 1 h, 2 h, 4 h, dann je 6 h. Nie aufgeben. */
export function backoffMs(attempt: number): number {
  return Math.min(LIMIT_UNKNOWN_WAIT_MS * 2 ** Math.max(0, attempt), 6 * 3600_000);
}

/**
 * Mit welchem Auftrag es nach einer Limit-Pause weitergeht: Änderungswunsch, Rückgabe aus der Abnahme und
 * Antwort auf eine Rückfrage bleiben, was sie waren; ein neuer Bau bzw. eine neue Prüfung wird zum „retry“
 * (sichert dabei die Arbeit des abgebrochenen Laufs); die Abnahme startet neu.
 */
export function resumeMode(phase: Phase, pausedMode?: string): Mode {
  if (phase === "accept") return "new";
  if (pausedMode === "change-request" || pausedMode === "rework" || pausedMode === "answer") return pausedMode as Mode;
  return "retry";
}

/** Bis wann die Factory wegen des Limits pausiert (ms). */
export function limitPauseUntil(hit: { resetsAt: number | null }, now = Date.now(), attempt = 0): number {
  return hit.resetsAt ? Math.max(hit.resetsAt, now) + LIMIT_RESUME_BUFFER_MS : now + backoffMs(attempt);
}

const pauseFile = (cfg: Config) => join(cfg.dataDir, "state", "limit-pause.json");
type LimitPause = { until: number; type: string; since: string; attempt?: number; reason?: string };
/** Aktive Pause (gilt für alle Repos und Phasen, denn alle Läufe teilen dasselbe Limit) oder null. */
export function activeLimitPause(cfg: Config, now = Date.now()): LimitPause | null {
  try {
    const p: LimitPause = JSON.parse(readFileSync(pauseFile(cfg), "utf8"));
    return Number.isFinite(p.until) && p.until > now ? p : null;
  } catch { return null; }
}
/** Gespeicherte Pause, auch wenn sie abgelaufen ist (für den Wecker). */
function storedLimitPause(cfg: Config): LimitPause | null {
  try { return JSON.parse(readFileSync(pauseFile(cfg), "utf8")); } catch { return null; }
}
function setLimitPause(cfg: Config, until: number, type: string, extra: { attempt?: number; reason?: string } = {}): boolean {
  const cur = activeLimitPause(cfg);
  if (cur && cur.until >= until) return false; // nie verkürzen
  mkdirSync(join(cfg.dataDir, "state"), { recursive: true });
  writeFileSync(pauseFile(cfg), JSON.stringify({ until, type, since: new Date().toISOString(), ...extra }));
  log("limit:paused", { until: new Date(until).toISOString(), type, ...extra });
  return true;
}

/** Eine winzige Anfrage an Claude (kleinstes Modell): liefert den aktuellen Stand beider Limits. */
async function probeLimits(cfg: Config): Promise<{ limits: Limits | null; hit: { resetsAt: number | null; type: string } | null; ok: boolean }> {
  const authVar = process.env.CLAUDE_CODE_OAUTH_TOKEN ? "CLAUDE_CODE_OAUTH_TOKEN" : "ANTHROPIC_API_KEY";
  const proc = Bun.spawn(["docker", "run", "--rm", "--entrypoint", "claude", "-e", authVar, cfg.image,
    "-p", "Antworte nur mit OK.", "--model", "haiku", "--max-turns", "1", "--output-format", "stream-json", "--verbose"],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: process.env });
  const timer = setTimeout(() => proc.kill(), 3 * 60_000);
  const [out] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]).finally(() => clearTimeout(timer));
  const limits = parseLimits(out);
  const hit = limitHit(out);
  log("limit:probe", { exitCode: proc.exitCode, rejected: !!hit, windows: limits?.windows ?? null });
  return { limits, hit, ok: !!limits || proc.exitCode === 0 };
}

/**
 * Wecker: Ist eine gespeicherte Pause abgelaufen, fragt die Factory genau einmal nach.
 * Frei → Pause löschen, es geht weiter. Noch gesperrt → neue Rücksetzzeit aus der Antwort.
 * Keine Antwort/keine Zeit → wachsende Wartezeit (backoffMs). Liefert true, solange weiter pausiert wird.
 */
async function wakeLimitPause(cfg: Config): Promise<boolean> {
  if (activeLimitPause(cfg)) return true;
  const stored = storedLimitPause(cfg);
  if (!stored) return false;
  const probe = await probeLimits(cfg);
  saveLimits(cfg, probe.limits);
  if (probe.ok && !probe.hit) {
    rmSync(pauseFile(cfg), { force: true });
    log("limit:resumed", { after: stored.type });
    return false;
  }
  const attempt = (stored.attempt ?? 0) + 1;
  const wait = stored.type === "network" && !probe.hit ? networkBackoffMs(attempt) : backoffMs(attempt);
  const until = probe.hit?.resetsAt ? limitPauseUntil(probe.hit) : Date.now() + wait;
  rmSync(pauseFile(cfg), { force: true });
  setLimitPause(cfg, until, probe.hit?.type ?? stored.type, { attempt, reason: probe.ok ? "noch gesperrt" : "keine Antwort" });
  return true;
}
const clock = (ms: number) => new Date(ms).toLocaleString("de-DE", { timeZone: process.env.TZ || "Europe/Berlin", weekday: "short", hour: "2-digit", minute: "2-digit" });
const pausedLabelReady = new Set<string>();
async function ensurePausedLabel(repo: string) {
  if (pausedLabelReady.has(repo)) return;
  await gh(["label", "create", PAUSED_LABEL.name, "-R", repo, "--color", PAUSED_LABEL.color, "--description", PAUSED_LABEL.description, "--force"]);
  pausedLabelReady.add(repo);
}

// ---------- Protokoll-Archiv (Grundlage für /retro) ----------

/** Wie lange archivierte Protokolle aufbewahrt werden. */
export const ARCHIVE_DAYS = 90;
const archiveDir = (cfg: Config, repo: string, n: number) => join(cfg.dataDir, "archive", `${repo.replace("/", "__")}__${n}`);
/** Protokoll eines beendeten Laufs aufheben, bevor ein neuer Lauf es überschreibt oder der Job-Ordner gelöscht wird. */
export function archiveRun(cfg: Config, repo: string, n: number, phase: string) {
  try {
    const src = join(jobDir(cfg, repo, n), "claude.jsonl");
    const st = existsSync(src) ? statSync(src) : null;
    if (!st || !st.isFile() || st.size === 0) return;
    const dir = archiveDir(cfg, repo, n);
    mkdirSync(dir, { recursive: true });
    copyFileSync(src, join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}__${phase}.jsonl`));
  } catch (e) { log("archive:error", { repo, issue: n, error: String(e) }); }
}
/** Alte Archive löschen (einmal am Tag reicht). */
let archivePrunedAt = 0;
function pruneArchive(cfg: Config) {
  if (Date.now() - archivePrunedAt < 86400_000) return;
  archivePrunedAt = Date.now();
  const root = join(cfg.dataDir, "archive");
  try {
    for (const d of readdirSync(root)) {
      const p = join(root, d);
      if (Date.now() - statSync(p).mtimeMs > ARCHIVE_DAYS * 86400_000) rmSync(p, { recursive: true, force: true });
    }
  } catch {}
}

/** Wertet einen beendeten Container aus und räumt ihn weg. `stop` = Grund, warum der Runner ihn beendet hat. */
async function finish(cfg: Config, c: Container, stop?: Stop) {
  const dir = jobDir(cfg, c.repo, c.issue);
  const status: { status?: string; step?: string; pr?: string; unresolved?: boolean } = readJobJson(join(dir, "status.json")) ?? {};
  let result: any = {};
  const tail = readJobFile(join(dir, "claude.jsonl"), 500_000) ?? "";
  try { result = JSON.parse(tail.trim().split("\n").pop() ?? ""); } catch {}

  const endStates: Record<Phase, string[]> = {
    check: ["approved", "question", "rejected", "failed"],
    build: ["accepting", "question", "rejected", "failed"], // rejected = Bug braucht eine Spec
    accept: ["review", "working", "question", "failed"], // working = Rückgabe an die Entwicklung
  };
  // Beendet der Runner einen Lauf und scheitert danach GitHub, läuft die Auswertung später ohne `stop` noch einmal
  const run = runKey(c);
  const st0 = getState(cfg, c.repo, c.issue);
  if (!stop && st0.stopped?.run === run && c.exitCode !== 0) stop = st0.stopped;
  let problem = stop?.problem ?? null;
  // Abbruch ohne Ergebnis: darf einmal neu starten. Zeitlimit, rote Checks, geänderte Spec und gemeldetes „failed“ nicht.
  let cause: AbortCause | null = stop?.cause === "hang" ? "hang" : null;
  if (!problem && !(status.status && endStates[c.phase].includes(status.status))) {
    problem = "Der Lauf hat kein Ergebnis gemeldet.";
    cause = c.exitCode !== 0 || result.is_error ? "crash" : "no-result";
  }
  if (!problem && (c.exitCode !== 0 || result.is_error)) {
    problem = `Claude Code wurde mit einem Fehler beendet (Exit-Code ${c.exitCode}).`;
    if (status.status !== "failed") cause = "crash";
  }
  if (!problem && c.phase === "build" && status.status === "accepting") problem = await checkBuild(c.repo, c.issue, dir);
  const ended = !problem;
  // Lauf ohne gültiges Ergebnis, weil das Nutzungslimit erreicht war oder das Netz weg war → Pause statt Fehlschlag
  const hit = ended ? null
    : stop?.cause === "network" ? { resetsAt: Date.now() + NETWORK_WAIT_MS, type: "network" }
    : limitHit(tail) ?? networkHit(tail);
  const restarting = !ended && !hit && !!cause && mayRestart(st0, run);
  // Grüner Bau mit wackligen Tests. Für denselben Commit wird nur einmal gefragt (eine wiederholte Auswertung zählt als dieselbe Frage).
  const built = ended && c.phase === "build" && status.status === "accepting";
  const verify = built ? readJobJson(join(dir, "verify.json"), 2_000_000) : null;
  const flaky = flakyBuild(cfg, verify);
  const timing = verifyTiming(verify);
  const askFlaky = !!flaky && flaky.tests.length >= flaky.askFrom && (st0.flakyAsk?.sha !== flaky.sha || st0.flakyAsk.run === run);
  const metricStatus = askFlaky ? "question" : ended ? (status.status === "review" && status.unresolved ? "unresolved" : status.status) : hit ? "paused" : restarting ? "restarted" : "failed";
  const metricCause = ended ? null : hit ? null : cause ?? stop?.cause ?? null;

  log("job:finished", {
    repo: c.repo, issue: c.issue, phase: c.phase, exitCode: c.exitCode, status: metricStatus, problem, cause: metricCause,
    minutes: result.duration_ms ? Math.round(result.duration_ms / 60000) : null,
    turns: result.num_turns ?? null, costUsd: result.total_cost_usd ?? null, skillsRef: c.skillsRef ?? null,
  });
  const errTail = redact(readJobFile(join(dir, "claude.err"), 1500) ?? "");
  const seconds = Math.max(0, Math.round((Date.parse(c.finishedAt) - Date.parse(c.startedAt)) / 1000));
  if (ended) {
    if (timing?.overBudget) await noteOverBudget(c, timing);
    if (flaky) await settleFlaky(cfg, c, flaky, askFlaky);
    if (built) {
      const { flakyAsk, ...st } = getState(cfg, c.repo, c.issue);
      if (askFlaky) setState(cfg, c.repo, c.issue, { ...st, flakyAsk: { sha: flaky!.sha, run, verify: flaky!.verify } });
      else if (flaky && flakyAsk?.sha === flaky.sha) setState(cfg, c.repo, c.issue, { ...st, flakyAsk: { ...flakyAsk, passed: true } });
      else if (flakyAsk) setState(cfg, c.repo, c.issue, st); // neuer Commit: Die alte Antwort wirkt nicht weiter
    }
    resetState(cfg, c.repo, c.issue);
  } else if (hit) {
    const until = limitPauseUntil(hit);
    setLimitPause(cfg, until, hit.type);
    const st = getState(cfg, c.repo, c.issue);
    const short = Number.isFinite(seconds) && seconds < LIMIT_SHORT_RUN_MINUTES * 60;
    // Nur einmal je Lauf zählen: Wirft ein GitHub-Aufruf unten (bei Netzausfall wahrscheinlich), läuft finish() erneut.
    const pausedRun = run;
    const shortLimitPauses = st.pausedRun === pausedRun ? (st.shortLimitPauses ?? 0) : short ? (st.shortLimitPauses ?? 0) + 1 : 0;
    // Phase und Art des Auftrags merken: Nach der Pause geht es genau damit weiter (ohne Issue-Kommentar)
    setState(cfg, c.repo, c.issue, { ...st, shortLimitPauses, pausedPhase: c.phase, pausedMode: c.mode, pausedRun, running: undefined, restart: undefined });
    const issue = JSON.parse(await gh(["issue", "view", String(c.issue), "-R", c.repo, "--json", "number,title,body,url,labels,comments"]));
    const fenster = hit.type === "five_hour" ? "5-Stunden-Limit" : hit.type.startsWith("seven_day") ? "Wochenlimit" : "Nutzungslimit";
    const grund = hit.type === "network" ? "an einem Netzausfall (Claude oder GitHub nicht erreichbar)" : `am ${fenster} von Claude`;
    if (shortLimitPauses >= LIMIT_MAX_SHORT_PAUSES) {
      await setStage(c.repo, issue, "failed");
      await syncBoard(cfg, issue.url, "failed");
      await comment(c.repo, c.issue, `failed:${c.phase}`,
        `### ⚠️ Wiederholt sofort ${hit.type === "network" ? "am Netz" : "am Limit"} gestoppt\n\nDer Lauf ist ${shortLimitPauses}-mal hintereinander nach kurzer Zeit ${grund} gescheitert. ` +
        `Die Factory macht nicht automatisch weiter, damit keine Endlosschleife entsteht. Bisherige Arbeit wird beim nächsten Versuch gesichert.\n\n` +
        `_Schreib einen Kommentar, dann versucht die Factory es erneut (frühestens nach ${clock(until)})._`);
    } else {
      await ensurePausedLabel(c.repo);
      await setStage(c.repo, issue, "paused");
      await syncBoard(cfg, issue.url, "paused");
      // Bewusst kein Issue-Kommentar (Wunsch des Nutzers): Pause und Limits zeigt die Statusseite.
    }
  } else if (restarting) {
    const issue = JSON.parse(await gh(["issue", "view", String(c.issue), "-R", c.repo, "--json", "number,title,body,url,labels,comments"]));
    await planRestart(cfg, c.repo, issue, { phase: c.phase, mode: c.mode, cause: cause!, run });
  } else {
    let detail = typeof result.result === "string" ? result.result.slice(-1500) : "";
    if (!detail) detail = errTail.slice(-800);
    detail = redact(detail).replace(/```/g, "'''").trim();
    const issue = JSON.parse(await gh(["issue", "view", String(c.issue), "-R", c.repo, "--json", "number,title,body,url,labels,comments"]));
    await setStage(c.repo, issue, "failed");
    await syncBoard(cfg, issue.url, "failed");
    await comment(c.repo, c.issue, `failed:${c.phase}`,
      `### ⚠️ Der Lauf wurde ohne gültiges Ergebnis beendet\n\n**Grund:** ${problem}${cause ? ` ${restartFailedNote}` : ""}\n\n` +
      (detail ? "Letzte Ausgabe:\n```\n" + detail + "\n```\n\n" : "") +
      `_Schreib einen Kommentar mit einem Hinweis, dann versucht die Factory es erneut._`);
    setState(cfg, c.repo, c.issue, { ...getState(cfg, c.repo, c.issue), running: undefined, restart: undefined });
  }
  // Erst jetzt festhalten: Wirft ein GitHub-Aufruf oben (z. B. GitHub nicht erreichbar), bleibt der Container
  // stehen und finish() läuft im nächsten Durchlauf erneut. Stünde das hier vorher, käme der Lauf doppelt in die Statistik.
  const memory = takeMemory(cfg, c);
  const verifyRuns = c.phase === "build" ? Number.parseInt(readJobFile(join(dir, "verify-runs"), 100) ?? "", 10) || null : null;
  // Kurze Zusammenfassung des Laufs dauerhaft festhalten: Grundlage für /retro
  try {
    const runsDir = join(cfg.dataDir, "runs");
    mkdirSync(runsDir, { recursive: true });
    writeFileSync(join(runsDir, `${new Date().toISOString().replace(/[:.]/g, "-")}__${c.repo.replace("/", "__")}__${c.issue}__${c.phase}.json`), JSON.stringify({
      repo: c.repo, issue: c.issue, phase: c.phase, mode: c.mode, exitCode: c.exitCode,
      status: metricStatus, cause: metricCause, problem, reported: status,
      ...(cause === "hang" ? { hang: { step: status.step || c.phase, lastCommand: lastCommand(tail), quietMinutes: stop?.quietMinutes ?? null } } : {}),
      result: typeof result.result === "string" ? redact(result.result.slice(0, 4000)) : null,
      ...(flaky ? { flaky: flaky.tests.map((t) => ({ ...t, message: publicText(t.message, 800) })) } : {}),
      ...(timing ? { verify: { ...timing, key: undefined } } : {}),
      turns: result.num_turns ?? null, costUsd: result.total_cost_usd ?? null, errTail, skillsRef: c.skillsRef ?? null,
      // Welche Skills der Lauf aufgerufen hat (ganzes Protokoll, nicht nur das Ende)
      skills: skillCalls(readJobFile(join(dir, "claude.jsonl"), 200_000_000) ?? ""),
      memPeakMB: memory.peakMB, anonPeakMB: memory.anonPeakMB ?? null, oomKill: memory.oomKill, oomKilled: c.oomKilled ?? null, oomAt: memory.oomAt ?? [],
    }, null, 2));
  } catch (e) { log("runs:error", { error: String(e) }); }
  archiveRun(cfg, c.repo, c.issue, c.phase);
  // Dauerhaft festhalten, auch nach dem Aufräumen: Grundlage für factory-measure
  appendFileSync(join(cfg.dataDir, "metrics.jsonl"), JSON.stringify({
    t: new Date().toISOString(), repo: c.repo, issue: c.issue, phase: c.phase, mode: c.mode,
    status: metricStatus, cause: metricCause, exitCode: c.exitCode, seconds: Number.isFinite(seconds) ? seconds : null, verifyRuns, verifySeconds: timing?.seconds ?? null, flaky: built ? flaky?.tests.length ?? 0 : null,
    turns: result.num_turns ?? null, costUsd: result.total_cost_usd ?? null, model: cfg.model, skillsRef: c.skillsRef ?? null,
    memPeakMB: memory.peakMB, anonPeakMB: memory.anonPeakMB ?? null, oomKill: memory.oomKill, oomKilled: c.oomKilled ?? null, oomAt: memory.oomAt ?? [],
  }) + "\n");

  await docker(["rm", "-f", c.name]).catch(() => {});
}

// ---------- Vorschau pro Pull Request (optional) ----------

const CADDYFILE = "/etc/software-factory/Caddyfile";
const PREVIEW_PORT = (slot: number) => 4000 + slot; // von außen erreichbar (mit Passwort)
const INTERNAL_PORT = (slot: number) => 5000 + slot; // nur lokal, dahinter läuft die App
let caddyHash: string | null = null;
let caddyFresh = false; // Caddy einmal pro Runner-Start neu aufsetzen (Konfiguration kann sich geändert haben)
const previewNoticePosted = new Set<string>();
const badPortSha = new Map<string, string>(); // "repo#issue" → Stand mit ungültigem previewPort

type Preview = { name: string; repo: string; issue: number; sha: string; slot: number; running: boolean };

async function listPreviews(): Promise<Preview[]> {
  const names = (await docker(["ps", "-a", "--filter", "label=sf.preview=1", "--format", "{{.Names}}"])).split("\n").filter(Boolean);
  const result: Preview[] = [];
  for (const name of names) {
    const info = JSON.parse(await docker(["inspect", name]))[0];
    const l = info.Config.Labels;
    result.push({ name, repo: l["sf.repo"], issue: Number(l["sf.issue"]), sha: l["sf.sha"], slot: Number(l["sf.slot"]), running: info.State.Running });
  }
  return result;
}

// publicUrl: eigene Adresse für Platz 1, wenn ein Proxy davor sitzt (z. B. ein Proxy wie `tailscale serve` auf Port 443 → 4001).
// Port, auf dem die App in der Vorschau läuft: Feld previewPort aus .factory/setup.json (Inhalt oder null, wenn die Datei fehlt).
export function previewPort(setupJson: string | null): number {
  if (setupJson === null) return 3000;
  let setup: any;
  try { setup = JSON.parse(setupJson); } catch { return 3000; } // kaputte setup.json meldet schon factory-verify
  const port = setup?.previewPort;
  if (port === undefined) return 3000;
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error(`.factory/setup.json: previewPort muss eine ganze Zahl von 1 bis 65535 sein, ist aber ${JSON.stringify(port)}`);
  return port;
}

export const previewLink = (cfg: Config, slot: number) =>
  slot === 1 && cfg.preview?.publicUrl ? cfg.preview.publicUrl
  : cfg.preview?.domain ? `https://${cfg.preview.domain}:${PREVIEW_PORT(slot)}` : `http://${cfg.preview?.host}:${PREVIEW_PORT(slot)}`;

export function caddyConfig(cfg: Config, slots: number[], hash: string): string {
  const domain = cfg.preview?.domain;
  // Mit Domain holt Caddy selbst ein Zertifikat (Ports 80 und 443 müssen erreichbar sein). Ohne Domain nur HTTP.
  const global = domain ? `{\n  admin localhost:2019\n}` : `{\n  auto_https off\n  admin localhost:2019\n}`;
  const blocks = slots.map((slot) =>
    `${domain ? `${domain}:${PREVIEW_PORT(slot)}` : `:${PREVIEW_PORT(slot)}`} {\n  basic_auth {\n    factory ${hash}\n  }\n  reverse_proxy 127.0.0.1:${INTERNAL_PORT(slot)}\n}`);
  if (domain) blocks.unshift(`${domain} {\n  respond "Software Factory: Vorschauen laufen auf eigenen Ports." 200\n}`);
  return `${global}\n\n${blocks.join("\n\n")}\n`;
}

async function writeCaddy(cfg: Config, previews: Preview[]) {
  if (!cfg.preview) return;
  if (!caddyHash) caddyHash = (await docker(["run", "--rm", "caddy:2-alpine", "caddy", "hash-password", "--plaintext", cfg.preview.password])).trim();
  writeFileSync(CADDYFILE, caddyConfig(cfg, previews.map((p) => p.slot), caddyHash));
  const running = (await docker(["ps", "--filter", "name=^sf-caddy$", "--format", "{{.Names}}"])).trim();
  if (!running || !caddyFresh) {
    await docker(["rm", "-f", "sf-caddy"]).catch(() => {});
    // Zertifikate liegen im Volume sf-caddy-data und überleben Neustarts
    await docker(["run", "-d", "--name", "sf-caddy", "--network", "host", "--restart", "unless-stopped",
      "-v", `${CADDYFILE}:/etc/caddy/Caddyfile:ro`, "-v", "sf-caddy-data:/data", "caddy:2-alpine"]);
    caddyFresh = true;
  } else {
    await docker(["exec", "sf-caddy", "caddy", "reload", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]);
  }
}

const previewDir = (cfg: Config, name: string) => join(cfg.dataDir, "previews", name);

/** Startet/aktualisiert Vorschauen für offene Factory-PRs und räumt alte weg. */
async function syncPreviews(cfg: Config, repo: string, issues: Issue[]) {
  if (!cfg.preview) return;
  const max = cfg.preview.max ?? 1;
  let previews = (await listPreviews()).filter((p) => p.repo === repo);
  const wanted = new Map<number, { url: string; number: number; sha: string }>();
  for (const issue of issues.filter((i) => stageOf(i) === "review")) {
    const pr = JSON.parse(await gh(["pr", "list", "-R", repo, "--head", `factory/${issue.number}`, "--state", "open", "--json", "number,url,headRefOid"]))[0];
    if (pr) wanted.set(issue.number, { url: pr.url, number: pr.number, sha: pr.headRefOid });
  }

  let changed = !caddyFresh;
  // Weg mit Vorschauen ohne offenen PR, mit altem Stand oder abgestürzt
  for (const p of previews) {
    const w = wanted.get(p.issue);
    if (!w || w.sha !== p.sha || !p.running) {
      await docker(["rm", "-f", p.name]).catch(() => {});
      rmSync(previewDir(cfg, p.name), { recursive: true, force: true });
      log("preview:stopped", { repo, issue: p.issue, reason: !w ? "kein offener PR" : w.sha !== p.sha ? "neuer Stand" : "abgestürzt" });
      changed = true;
    }
  }
  const all = await listPreviews();
  previews = all.filter((p) => p.repo === repo);
  const usedSlots = new Set(all.map((p) => p.slot));

  for (const [issueNr, pr] of wanted) {
    if (previews.some((p) => p.issue === issueNr)) continue;
    if (badPortSha.get(`${repo}#${issueNr}`) === pr.sha) continue; // schon gemeldet, erst ein neuer Stand versucht es wieder
    const slot = Array.from({ length: max }, (_, i) => i + 1).find((s) => !usedSlots.has(s));
    if (!slot) { log("preview:no-slot", { repo, issue: issueNr }); continue; }
    usedSlots.add(slot);
    const name = `sf-preview-${repo.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase()}-${issueNr}`;
    const image = await imageFor(cfg, repo);

    // 1. Quellcode in einem kurzen Container mit GitHub-Zugang holen …
    const src = previewDir(cfg, name);
    rmSync(src, { recursive: true, force: true });
    mkdirSync(src, { recursive: true });
    chownSync(src, CONTAINER_UID, CONTAINER_UID);
    const ghToken = (await gh(["auth", "token"])).trim();
    await docker(["run", "--rm", "-e", `REPO=${repo}`, "-e", `BRANCH=factory/${issueNr}`, "-e", "GH_TOKEN",
      "-v", `${src}:/src`, "--entrypoint", "bash", image, "-c",
      `gh auth setup-git >/dev/null && gh repo clone "$REPO" /src/app -- --quiet --depth 1 --branch "$BRANCH"`], { GH_TOKEN: ghToken });

    // Port der App aus dem geholten Stand; ungültig → für diesen Stand keine Vorschau, Meldung im Log
    const setupFile = join(src, "app", ".factory", "setup.json");
    let port: number;
    try {
      port = previewPort(existsSync(setupFile) ? readFileSync(setupFile, "utf8") : null);
    } catch (e) {
      log("preview:bad-port", { repo, issue: issueNr, sha: pr.sha, error: (e as Error).message });
      badPortSha.set(`${repo}#${issueNr}`, pr.sha);
      rmSync(src, { recursive: true, force: true });
      usedSlots.delete(slot);
      continue;
    }

    // 2. … und die App ohne jegliche Zugangsdaten starten
    await docker(["run", "-d", "--name", name,
      "--label", "sf.preview=1", "--label", `sf.repo=${repo}`, "--label", `sf.issue=${issueNr}`,
      "--label", `sf.sha=${pr.sha}`, "--label", `sf.slot=${slot}`,
      "-p", `127.0.0.1:${INTERNAL_PORT(slot)}:${port}`, "-e", `PORT=${port}`,
      "--memory", cfg.preview.memory ?? "1500m", "--pids-limit", "2048",
      // Die Adresse, die der Mensch öffnet: für Links, die die App selbst baut (z. B. in Mails). Keine Zugangsdaten.
      "-e", `PREVIEW_PUBLIC_URL=${previewLink(cfg, slot)}`,
      "-v", `${src}/app:/app`, "--entrypoint", "/factory/preview.sh", image]);
    changed = true;
    const link = previewLink(cfg, slot);
    log("preview:started", { repo, issue: issueNr, pr: pr.number, url: link });

    const key = `${repo}#${pr.number}`;
    if (!previewNoticePosted.has(key)) {
      const comments = JSON.parse(await gh(["pr", "view", String(pr.number), "-R", repo, "--json", "comments"])).comments as Comment[];
      if (!comments.some((c) => isFactoryComment(c) && c.body.includes(`${MARK}preview -->`))) {
        await gh(["pr", "comment", String(pr.number), "-R", repo, "--body-file", "-"],
          `${MARK}preview -->\n### 🔍 Vorschau zum Durchklicken\n\n${link}\n\nLogin: \`factory\` · Passwort: steht in \`/etc/software-factory/config.json\` auf dem Server.\n\n_Die Vorschau braucht nach jedem neuen Stand 1–2 Minuten zum Starten. Nach Merge oder Schließen des PRs wird sie entfernt._`);
      }
      previewNoticePosted.add(key);
    }
  }
  if (changed) await writeCaddy(cfg, await listPreviews());
}

// ---------- Hauptschleife ----------

/** Ein Lauf ging verloren (Container weg, nicht ausgewertet): einmal neu starten, danach entscheidet der Mensch. */
async function lostRun(cfg: Config, repo: string, issue: Issue, running: NonNullable<IssueState["running"]>): Promise<void> {
  const run = `verloren@${new Date().toISOString()}`;
  const restarting = mayRestart(getState(cfg, repo, issue.number), run);
  log("job:lost", { repo, issue: issue.number, phase: running.phase, mode: running.mode });
  if (restarting) await planRestart(cfg, repo, issue, { ...running, cause: "lost", run });
  else {
    // Kommentar zuerst: Scheitert GitHub dazwischen, gilt der Lauf im nächsten Durchgang noch als verloren
    await comment(repo, issue.number, `failed:${running.phase}`,
      `### ⚠️ Der Lauf ist verloren gegangen\n\n${restartFailedNote}\n\n_Schreib einen Kommentar, dann versucht sie es erneut._`);
    await setStage(repo, issue, "failed");
    await syncBoard(cfg, issue.url, "failed");
    setState(cfg, repo, issue.number, { ...getState(cfg, repo, issue.number), running: undefined, restart: undefined });
  }
  archiveRun(cfg, repo, issue.number, running.phase);
  appendFileSync(join(cfg.dataDir, "metrics.jsonl"), JSON.stringify({
    t: new Date().toISOString(), repo, issue: issue.number, phase: running.phase, mode: running.mode,
    status: restarting ? "restarted" : "failed", cause: "lost", exitCode: null, seconds: null, turns: null, costUsd: null, model: cfg.model,
  }) + "\n");
}

// ---------- Status-Datei: das Urteil des Runners für die Statusseite ----------

type RunStatus = { repo: string; issue: number; phase: Phase } & RunVerdict & Partial<RunDetails> & { tickets?: Ticket[] };
/** Was ein Durchgang über Läufe und Features erkennt: Grundlage der Status-Datei (und des Boards) */
type View = { judged: RunStatus[]; features: { repo: string; issue: number; tickets: Ticket[] }[]; logs: Map<string, LogState> };
const runnerStatusFile = (cfg: Config) => join(cfg.dataDir, "state", "runner-status.json");
/** Ersetzt die Status-Datei in einem Zug. Ein Fehler dabei stört nie einen Lauf. */
async function writeRunnerStatus(cfg: Config, { judged, features }: View) {
  try {
    const file = runnerStatusFile(cfg);
    let lastRestart = lastRestarts.get(cfg.dataDir) ?? null;
    if (!lastRestart) try { lastRestart = JSON.parse(readFileSync(file, "utf8")).lastRestart ?? null; } catch {}
    // Gerade gestartete Läufe sind noch nicht beurteilt
    const live = (await listContainers()).filter((c) => c.running);
    const isLive = (r: RunStatus) => live.some((c) => c.repo === r.repo && c.issue === r.issue);
    const fresh = live.filter((c) => !judged.some((r) => r.verdict !== "haenger" && r.repo === c.repo && r.issue === c.issue && r.phase === c.phase))
      .map((c): RunStatus => ({ repo: c.repo, issue: c.issue, phase: c.phase, verdict: "arbeitet", quietMinutes: 0, load: null }));
    const runs = [...judged.filter((r) => (isLive(r) || r.verdict === "haenger") && !fresh.some((f) => f.repo === r.repo && f.issue === r.issue)), ...fresh]
      .map((r) => ({ ...r, tickets: features.find((f) => f.repo === r.repo && f.issue === r.issue)?.tickets ?? [] }));
    mkdirSync(join(cfg.dataDir, "state"), { recursive: true });
    writeFileSync(`${file}.neu`, JSON.stringify({ at: new Date().toISOString(), pollSeconds: cfg.pollSeconds, runs, features, lastRestart, pause: activeLimitPause(cfg) }));
    renameSync(`${file}.neu`, file);
  } catch (e) { log("status:error", { error: String(e) }); }
}

async function tickRepo(cfg: Config, repo: string, containers: Container[], unfinished: Container[], slots: { free: number }, limitPaused: boolean, skills: SkillsGate, view: View) {
  // limitPaused kann in diesem Durchlauf gesetzt werden (Vorsorge), deshalb änderbar
  const issues: Issue[] = (await listOpenIssues(cfg, repo))
    // Sub-Issues (z. B. Tickets aus /to-tickets) sind Teil ihrer Spec und keine eigenen Aufgaben
    .filter((i) => !i.parent);
  issues.sort((a, b) => a.number - b.number); // älteste zuerst
  const openNumbers = new Set(issues.map((i) => i.number));

  // Label entfernt oder Issue geschlossen → laufenden Job stoppen und als beendet erfassen
  for (const c of containers.filter((c) => c.repo === repo && !openNumbers.has(c.issue))) {
    log("job:stopped", { repo, issue: c.issue, reason: "Label entfernt oder Issue geschlossen" });
    await docker(["kill", c.name]).catch(() => {});
    await docker(["rm", "-f", c.name]).catch(() => {});
    resetState(cfg, repo, c.issue);
    slots.free++;
  }

  // Review abgeschlossen: PR gemergt → Fertig
  const closed: Issue[] = JSON.parse(await gh(["issue", "list", "-R", repo, "--label", "factory:review", "--state", "closed",
    "--json", "number,title,body,url,labels,comments", "--limit", "20"]));
  for (const issue of [...closed, ...issues.filter((i) => stageOf(i) === "review")]) {
    if (await findPr(repo, issue.number, "merged")) {
      await setStage(repo, issue, "done");
      await syncBoard(cfg, issue.url, "done");
      await finishBoardTickets(cfg, repo, issue);
      rmSync(jobDir(cfg, repo, issue.number), { recursive: true, force: true });
      rmSync(scenarioDir(cfg, repo, issue.number), { recursive: true, force: true });
      rmSync(stateFile(cfg, repo, issue.number), { force: true });
      log("job:done", { repo, issue: issue.number });
    }
  }

  // Ticket-Stufen je Feature (für Status-Datei und Board). Ein Fehler dabei stört nie einen Lauf.
  for (const issue of issues) {
    try {
      const run = containers.find((c) => c.repo === repo && c.issue === issue.number);
      const tickets = await featureTickets(cfg, repo, issue, run ? view.logs.get(runKey(run)) ?? null : null);
      if (tickets) view.features.push({ repo, issue: issue.number, tickets });
      await syncBoardDetails(cfg, issue.url, view.judged.find((r) => r.repo === repo && r.issue === issue.number), tickets);
    } catch (e) { log("tickets:error", { repo, issue: issue.number, error: String(e) }); }
  }

  for (const issue of issues) {
    const status = stageOf(issue);
    const running = containers.find((c) => c.repo === repo && c.issue === issue.number && openNumbers.has(c.issue));
    if (running) {
      // Genauen Schritt aus dem laufenden Job aufs Board bringen
      const step = readJobJson(join(jobDir(cfg, repo, issue.number), "status.json"), 10_000)?.step || undefined;
      if (status) await syncBoard(cfg, issue.url, status, step);
      continue;
    }
    // Beendet, aber noch nicht ausgewertet (z. B. GitHub kurz weg): Das holt der nächste Durchgang nach, erst dann geht es weiter
    if (unfinished.some((c) => c.repo === repo && c.issue === issue.number)) continue;
    if (!status) { await setStage(repo, issue, "new"); }
    let current = stageOf(issue)!;
    await syncBoard(cfg, issue.url, current);
    if (current === "done") continue;

    // Gestartet, aber Container weg und nie ausgewertet → verlorener Lauf. Ein Bau kann schon „Abnahme“ gemeldet haben.
    // Jeder andere Status ist ein gemeldetes Ergebnis oder vom Menschen gesetzt und gilt.
    const { running: lost } = getState(cfg, repo, issue.number);
    if (lost) {
      if (current === RUNNING_STAGE[lost.phase] || (lost.phase === "build" && current === "accepting")) {
        await lostRun(cfg, repo, issue, lost);
        current = stageOf(issue)!;
        if (current === "failed") continue;
      } else setState(cfg, repo, issue.number, { ...getState(cfg, repo, issue.number), running: undefined });
    }

    // Was als Nächstes zu tun ist
    let phase: Phase | null = null;
    let mode: Mode = "new";
    let prUrl: string | undefined;
    let why: string | undefined;
    const marker = lastFactoryMarker(issue);
    const answered = humanCommentsSinceFactory(cfg, issue).length > 0;
    // Ein Hinweis während des Laufs steht vor dem Abschluss-Kommentar der Factory und zählt sonst nicht.
    // Nach einem Fehlschlag oder im Review löst er wie ein neuer Kommentar den nächsten Lauf aus.
    const noted = answered || unreadHumanComments(cfg, issue, getState(cfg, repo, issue.number).seenUntil).length > 0;
    const { restart } = getState(cfg, repo, issue.number);
    if (restart && current === RUNNING_STAGE[restart.phase]) {                                  // Neustart nach einem Abbruch ohne Ergebnis
      phase = restart.phase;
      mode = resumeMode(phase, restart.mode);
      if (phase === "build") prUrl = (await findPr(repo, issue.number, "open"))?.url;
      why = `Automatischer Neustart: Der vorige Lauf dieser Phase ${CAUSE_TEXT[restart.cause]}. Nimm seinen Stand auf (Branch, Tickets, gesicherte Arbeit, Dateien unter /work), statt von vorn zu beginnen.`;
    }
    else if (current === "new") phase = "check";
    else if (current === "checking") { phase = "check"; mode = "retry"; }
    else if (current === "approved") phase = "build";
    else if (current === "working") {
      phase = "build";
      mode = marker?.status === "rework" ? "rework" : "retry";                                  // Rückgabe aus der Abnahme
      if (mode === "rework") prUrl = (await findPr(repo, issue.number, "open"))?.url;
    }
    else if (current === "accepting") { phase = "accept"; prUrl = (await findPr(repo, issue.number, "open"))?.url; }
    else if (answered && current === "question") { phase = (marker?.phase as Phase) ?? "check"; mode = "answer"; }
    else if (answered && current === "rejected") { phase = "check"; mode = "answer"; }
    else if (noted && current === "failed") { phase = (marker?.phase as Phase) ?? "build"; mode = "retry";
      setState(cfg, repo, issue.number, { ...getState(cfg, repo, issue.number), restarts: 0 });  // Der Mensch stößt neu an → Zähler von vorn
    }
    else if (current === "paused") {                                                            // Limit-Pause vorbei → dort weitermachen
      const st = getState(cfg, repo, issue.number);
      phase = st.pausedPhase ?? (marker?.phase as Phase) ?? "build";
      mode = resumeMode(phase, st.pausedMode);
      if (phase === "build") prUrl = (await findPr(repo, issue.number, "open"))?.url;
    }
    else if (noted && current === "review") {
      prUrl = (await findPr(repo, issue.number, "open"))?.url;
      if (prUrl) { phase = "build"; mode = "change-request"; }
    }
    if (!phase) continue;
    // Während einer Limit-Pause startet nichts (alle Läufe teilen dasselbe Limit)
    if (limitPaused) continue;
    // Vorsorge: 5-Stunden-Fenster fast aufgebraucht → keinen neuen Lauf beginnen, Rücksetzung abwarten
    const resetSoon = slots.free > 0 ? nearlyExhausted(loadLimits(cfg)) : null;
    if (resetSoon) {
      const until = resetSoon + LIMIT_RESUME_BUFFER_MS;
      // Bewusst kein Issue-Kommentar: Ein Factory-Kommentar würde eine noch offene Antwort des Menschen
      // (Rückfrage, Änderungswunsch) „verbrauchen“. Die Statusseite zeigt die Pause.
      setLimitPause(cfg, until, "five_hour", { reason: "vorsorglich" });
      limitPaused = true;
      continue;
    }
    // Ein gemeinsamer Platz-Pool für alle Phasen. Ohne freien Platz bleibt das Issue in seinem Status und kommt beim nächsten Durchlauf dran.
    if (slots.free <= 0) continue;
    // Vorab-Prüfung (alle Phasen): ohne den geprüften Skill-Stand startet kein Lauf. Das Issue bleibt in seinem Status
    // und startet von selbst, sobald der Stand wieder stimmt.
    if (!skills.ok) { await noteSkillsStop(repo, issue, skills); continue; }

    if (phase === "accept") {
      if (!prUrl) prUrl = (await findPr(repo, issue.number, "open"))?.url;
      const reworks = reworksSinceApproval(issue);
      const last = reworks >= cfg.maxReworks;
      await launch(cfg, skills, repo, issue, "accept", mode, prUrl,
        `${why ? `${why}\n- ` : ""}Abnahme-Runde: ${reworks + 1}${last ? " (letzte Runde: keine Rückgabe mehr. Bestanden → accepted, sonst unresolved)" : ""}`);
    } else {
      await launch(cfg, skills, repo, issue, phase, mode, prUrl, current === "paused"
        ? "Fortsetzung nach einer Pause wegen des Nutzungslimits von Claude. Kein Fehler im Code: Mach genau dort weiter, wo der letzte Lauf aufgehört hat. Übernimm gesicherte Arbeit (Liste in diesem Prompt, falls vorhanden), baue fertige Tickets nicht neu."
        : why);
    }
    slots.free--;
  }

  await syncPreviews(cfg, repo, issues).catch((e) => log("preview:error", { repo, error: String(e) }));
}

/** Vom Runner beendeten Lauf auswerten. Der Grund wird vorher festgehalten, falls die Auswertung wiederholt werden muss. */
async function stopRun(cfg: Config, c: Container, stop: Stop) {
  setState(cfg, c.repo, c.issue, { ...getState(cfg, c.repo, c.issue), stopped: { ...stop, run: runKey(c) } });
  await docker(["kill", c.name]).catch(() => {});
  await finish(cfg, { ...c, running: false, exitCode: 137, finishedAt: new Date().toISOString() }, stop);
}

async function tick(cfg: Config, skills: SkillsGate = checkSkills(cfg)) {
  const view: View = { judged: [], features: [], logs: new Map() };
  await initBoard(cfg);
  try { await tickRuns(cfg, skills, view); }
  finally { await writeRunnerStatus(cfg, view); }
}

async function tickRuns(cfg: Config, skills: SkillsGate, view: View) {
  const { judged } = view;
  pruneArchive(cfg);
  let containers = await listContainers();
  for (const id of cpuSamples.keys()) if (!containers.some((c) => c.id === id)) cpuSamples.delete(id);
  for (const key of logStates.keys()) if (key.startsWith(`${cfg.dataDir}|`) && !containers.some((c) => key === `${cfg.dataDir}|${c.id ?? c.name}@${c.startedAt}`)) logStates.delete(key);

  // 1. Beendete Container auswerten, Hänger und zu lange laufende stoppen
  for (const c of containers) {
    try {
      if (!c.running) { await finish(cfg, c); continue; }
      sampleMemory(cfg, c);
      const jtail = readJobFile(join(jobDir(cfg, c.repo, c.issue), "claude.jsonl"), 500_000) ?? "";
      saveLimits(cfg, parseLimits(jtail)); // laufend: Auslastung und Rücksetzzeiten beider Fenster
      const v = checkRun(cfg, c);
      let details: Partial<RunDetails> = {};
      try { const st = followLog(cfg, c); view.logs.set(runKey(c), st); details = runDetails(cfg, c, v, st); }
      catch (e) { log("details:error", { repo: c.repo, issue: c.issue, error: String(e) }); }
      judged.push({ repo: c.repo, issue: c.issue, phase: c.phase, ...v, ...details });
      const minutes = (Date.now() - Date.parse(c.startedAt)) / 60000;
      if (v.verdict === "haenger") {
        // Steht Claude am Limit oder ist das Netz weg, ist das kein Hänger: pausieren
        const cause = limitHit(jtail) ? "limit" : await networkUp() ? "hang" : "network";
        log("job:hang", { repo: c.repo, issue: c.issue, phase: c.phase, cause, quietMinutes: v.quietMinutes, load: v.load });
        if (cause !== "hang") judged[judged.length - 1].verdict = "still";
        await stopRun(cfg, c, { cause, quietMinutes: v.quietMinutes, problem: cause === "limit" ? "Am Nutzungslimit von Claude stehen geblieben."
          : cause === "network" ? "Claude oder GitHub ist nicht erreichbar."
          : `Der Lauf ist hängen geblieben: ${v.quietMinutes} Minuten keine Ausgabe und kaum Rechenlast.` });
      } else if (minutes > cfg.jobTimeoutMinutes) {
        log("job:timeout", { repo: c.repo, issue: c.issue, minutes: Math.round(minutes) });
        await stopRun(cfg, c, { cause: "timeout", problem: `Zeitlimit von ${cfg.jobTimeoutMinutes} Minuten überschritten.` });
      }
    } catch (e) {
      log("finish:error", { repo: c.repo, issue: c.issue, error: String(e) });
    }
  }
  const all = await listContainers();
  containers = all.filter((c) => c.running);
  const unfinished = all.filter((c) => !c.running);
  const slots = { free: cfg.maxParallel - containers.length };
  // Wecker: abgelaufene Pause → einmal nachfragen (nur ohne laufende Läufe, die teilen sich das Limit)
  const limitPaused = containers.length === 0 ? await wakeLimitPause(cfg).catch((e) => { log("limit:error", { error: String(e) }); return true; }) : !!activeLimitPause(cfg);

  // Ein fehlerhaftes Repo darf die anderen nicht blockieren
  for (const repo of cfg.repos) {
    try { await tickRepo(cfg, repo, containers, unfinished, slots, limitPaused, skills, view); }
    catch (e) { log("repo:error", { repo, error: String(e) }); }
  }
  // Höchstens einmal im Monat: gibt es einen neueren Skill-Stand? Nur ein Hinweis, blockiert nichts.
  await checkSkillsUpdate(cfg).catch((e) => log("skills:check-failed", { error: String(e) }));
}

async function main() {
  const once = process.argv.includes("--once");
  let cfg = loadConfig();
  if (!process.env.CLAUDE_CODE_OAUTH_TOKEN && !process.env.ANTHROPIC_API_KEY) {
    log("config:error", { error: "Weder CLAUDE_CODE_OAUTH_TOKEN noch ANTHROPIC_API_KEY gesetzt" });
    process.exit(1);
  }
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN && process.env.ANTHROPIC_API_KEY) {
    log("config:warning", { warning: "Beide Login-Arten gesetzt. Es wird nur CLAUDE_CODE_OAUTH_TOKEN an die Jobs gegeben." });
  }
  CONTAINER_UID = Number((await docker(["run", "--rm", "--entrypoint", "id", cfg.image, "-u"])).trim());
  FACTORY_LOGIN = (await gh(["api", "user", "--jq", ".login"])).trim();
  log("runner:started", {
    login: FACTORY_LOGIN, allowedUsers: cfg.allowedUsers ?? [],
    preview: cfg.preview ? previewLink(cfg, 1).replace(/:4001$/, ":4001…") : "aus",
    containerUid: CONTAINER_UID, repos: cfg.repos, maxParallel: cfg.maxParallel, model: cfg.model, workflow: cfg.workflow,
  });
  while (true) {
    try {
      cfg = loadConfig();
      await tick(cfg);
    } catch (e) {
      log("tick:error", { error: String(e) });
    }
    if (once) break;
    await Bun.sleep(cfg.pollSeconds * 1000);
  }
}

export { finish, tick }; // für Tests

if ((import.meta as any).main) main();
