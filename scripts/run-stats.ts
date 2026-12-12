// Auswertung aller Läufe aus metrics.jsonl (Prüfung, Bau, Abnahme), Teil von factory-measure.
// Weil jede Aufgabe denselben Ablauf durchläuft, lässt sich messen, ob eine Änderung (Playbook, Skills, Modell) etwas bringt.

export type MetricRun = {
  t: string; repo: string; issue: number; phase: string; mode?: string;
  status: string; seconds?: number | null; turns?: number | null; costUsd?: number | null;
};

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const avg = (xs: number[]) => (xs.length ? sum(xs) / xs.length : 0);
const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Läufe nach Zeitraum und Repo filtern (seit/bis als Datum, tage = die letzten n Tage) */
export function filterRuns(runs: MetricRun[], o: { tage?: number; repo?: string; seit?: string; bis?: string }, now = Date.now()): MetricRun[] {
  return runs.filter((r) => (!o.tage || now - Date.parse(r.t) <= o.tage * 86400000) && (!o.repo || r.repo.includes(o.repo))
    && (!o.seit || r.t >= o.seit) && (!o.bis || r.t < o.bis));
}

export function runStats(runs: MetricRun[]) {
  const byPhase = (p: string) => runs.filter((r) => r.phase === p);
  const checks = byPhase("check"), builds = byPhase("build"), accepts = byPhase("accept");
  // Pro Aufgabe (Repo + Issue): reine Laufzeit aller Läufe, bis Review erreicht wurde (mit oder ohne bestandene Abnahme)
  const tasks = new Map<string, MetricRun[]>();
  for (const r of runs) tasks.set(`${r.repo}#${r.issue}`, [...(tasks.get(`${r.repo}#${r.issue}`) ?? []), r]);
  const finished = [...tasks.values()].filter((rs) => rs.some((r) => r.status === "review" || r.status === "unresolved"));
  const taskSeconds = finished.map((rs) => sum(rs.map((r) => r.seconds ?? 0)));
  // Abnahme: beim ersten Versuch bestanden?
  const firstAccept = [...tasks.values()].map((rs) => rs.find((r) => r.phase === "accept" && r.status !== "restarted")).filter(Boolean) as MetricRun[];
  return {
    laeufe: runs.length,
    aufgabenBisReview: finished.length,
    laufzeitProAufgabeMedianSek: median(taskSeconds),
    laufzeitProAufgabeSchnittSek: avg(taskSeconds),
    pruefung: { laeufe: checks.length, freigegeben: checks.filter((r) => r.status === "approved").length, rueckfrage: checks.filter((r) => r.status === "question").length, abgelehnt: checks.filter((r) => r.status === "rejected").length },
    entwicklung: { laeufe: builds.length, schnittSek: avg(builds.map((r) => r.seconds ?? 0)), schnittSchritte: avg(builds.map((r) => r.turns ?? 0)), aenderungswuensche: builds.filter((r) => r.mode === "change-request").length, rueckgabenAusAbnahme: builds.filter((r) => r.mode === "rework").length },
    abnahme: { laeufe: accepts.length, bestanden: accepts.filter((r) => r.status === "review").length, zurueckgegeben: accepts.filter((r) => r.status === "working").length, nichtBestandenMensch: accepts.filter((r) => r.status === "unresolved").length, beimErstenMalBestanden: firstAccept.filter((r) => r.status === "review").length, mitAbnahme: firstAccept.length },
    neuGestartet: runs.filter((r) => r.status === "restarted").length,
    fehlgeschlagen: runs.filter((r) => r.status === "failed").length,
    kostenGegenwertUsd: sum(runs.map((r) => r.costUsd ?? 0)),
  };
}

export function runStatsText(s: ReturnType<typeof runStats>): string {
  if (!s.laeufe) return "Keine Läufe im gewählten Zeitraum.";
  const min = (sec: number) => `${(sec / 60).toFixed(1).replace(".", ",")} Min.`;
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : "–");
  const usd = (x: number) => `${x.toFixed(2).replace(".", ",")} $`;
  const p = s.pruefung, e = s.entwicklung, a = s.abnahme;
  return [
    `Läufe insgesamt              ${s.laeufe}`,
    `Aufgaben bis Review          ${s.aufgabenBisReview}`,
    `Laufzeit pro Aufgabe         Median ${min(s.laufzeitProAufgabeMedianSek)} · Schnitt ${min(s.laufzeitProAufgabeSchnittSek)}`,
    `Prüfung                      ${p.laeufe} Läufe: freigegeben ${p.freigegeben} (${pct(p.freigegeben, p.laeufe)}), Rückfrage ${p.rueckfrage} (${pct(p.rueckfrage, p.laeufe)}), abgelehnt ${p.abgelehnt} (${pct(p.abgelehnt, p.laeufe)})`,
    `Entwicklung                  ${e.laeufe} Läufe · Schnitt ${min(e.schnittSek)} · ${Math.round(e.schnittSchritte)} Schritte · Änderungswünsche ${e.aenderungswuensche} · Rückgaben aus der Abnahme ${e.rueckgabenAusAbnahme}`,
    `Abnahme                      ${a.laeufe} Läufe: beim ersten Mal bestanden ${a.beimErstenMalBestanden} von ${a.mitAbnahme} (${pct(a.beimErstenMalBestanden, a.mitAbnahme)}), zurückgegeben ${a.zurueckgegeben}, nicht bestanden (Mensch entscheidet) ${a.nichtBestandenMensch}`,
    `Automatisch neu gestartet    ${s.neuGestartet}`,
    `Fehlgeschlagen               ${s.fehlgeschlagen}`,
    `Kosten-Gegenwert (API-Preis) ${usd(s.kostenGegenwertUsd)} · läuft über das Abo, zählt gegen dessen Limits`,
  ].join("\n");
}
