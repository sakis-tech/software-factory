// Skill-Aufrufe aus einem Lauf-Protokoll (stream-json von claude -p): Haupt-Agent und Teil-Agenten getrennt.
// Gezählt werden Aufrufe des Skill-Werkzeugs und der /befehl am Anfang eines Auftrags. Den Auftrag schreibt
// das Startskript des Containers als Zeile {"type":"factory_step","prompt":…} vor jeden Aufruf von Claude Code,
// weil stream-json ihn selbst nicht enthält. Unlesbare Zeilen zählen nicht.

export type SkillCalls = { main: Record<string, number>; helpers: Record<string, number> };

export function skillCalls(jsonl: string): SkillCalls {
  const out: SkillCalls = { main: {}, helpers: {} };
  const add = (to: Record<string, number>, name: unknown) => {
    if (typeof name !== "string" || !name.trim()) return;
    to[name.trim()] = (to[name.trim()] ?? 0) + 1;
  };
  for (const line of jsonl.split("\n")) {
    if (!line.includes('"Skill"') && !line.includes('"factory_step"')) continue;
    let ev: any;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev?.type === "factory_step") { add(out.main, String(ev.prompt ?? "").match(/^\/([\w.-]+(?::[\w.-]+)?)/)?.[1]); continue; }
    if (ev?.type !== "assistant" || !Array.isArray(ev.message?.content)) continue;
    for (const c of ev.message.content) {
      if (c?.type === "tool_use" && c.name === "Skill") add(ev.parent_tool_use_id ? out.helpers : out.main, c.input?.skill);
    }
  }
  return out;
}

/** Summe mehrerer Zählungen (z. B. alle Läufe eines Features). Fehlt das Feld (ältere Berichte), zählt es als leer. */
export function sumSkillCalls(list: (SkillCalls | undefined | null)[]): SkillCalls {
  const out: SkillCalls = { main: {}, helpers: {} };
  for (const s of list) for (const k of ["main", "helpers"] as const) {
    for (const [name, n] of Object.entries(s?.[k] ?? {})) out[k][name] = (out[k][name] ?? 0) + n;
  }
  return out;
}

/** Eine Zeile zum Lesen, ohne Plugin-Vorsilbe: „code-review 1, tdd 2 · Teil-Agenten: tdd 4“, ohne Aufrufe „-“. */
export function skillCallsText(s: SkillCalls | undefined | null): string {
  const part = (m: Record<string, number> = {}) => Object.entries(m)
    .map(([name, n]) => [name.replace(/^[\w.-]+:/, ""), n] as const)
    .sort(([a], [b]) => a.localeCompare(b)).map(([name, n]) => `${name} ${n}`).join(", ");
  const main = part(s?.main), helpers = part(s?.helpers);
  return [main, helpers && `Teil-Agenten: ${helpers}`].filter(Boolean).join(" · ") || "-";
}
