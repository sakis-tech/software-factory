# Workflow: Matt Pocock

Baut auf den Skills aus [mattpocock/skills](https://github.com/mattpocock/skills) von Matt Pocock auf (MIT-Lizenz). Die Skills kommen als Plugin `mattpocock-skills` aus Matts eigenem Verzeichnis, festgenagelt auf den geprüften Commit in `skills.json`. Der Runner bindet den Plugin-Ordner des Servers nur lesend in jeden Lauf ein; aufgerufen wird mit vollem Namen (`/mattpocock-skills:<name>`).

## Aufgabenteilung

- **Du (lokal mit Claude Code):** einmal pro Repo `/mattpocock-skills:setup-matt-pocock-skills` (GitHub als Tracker, das Label für `ready-for-agent` heißt `factory`). Pro Feature: `/mattpocock-skills:grill-with-docs` → `/mattpocock-skills:to-spec`. Die Spec landet als GitHub Issue und bekommt automatisch das Label `factory`. Damit übernimmt die Factory.
- **Factory (auf dem Server, ohne dich):** Prüfung der Spec, bei einem Bug `/mattpocock-skills:diagnosing-bugs` statt Tickets, sonst `/mattpocock-skills:to-tickets` (Tickets als Sub-Issues), `/mattpocock-skills:implement-spec` (inkl. `/mattpocock-skills:code-review`), Pull Request, unabhängige Abnahme.
- **Du:** Pull Request prüfen, mergen, danach `/mattpocock-skills:retro` (startet der Factory-Wächter).

## Ablage

- **Spec:** das GitHub Issue selbst (Vorlage aus `/mattpocock-skills:to-spec`: Problem Statement, Solution, User Stories, Implementation Decisions, Testing Decisions, Out of Scope). Die Factory ändert den Issue-Text nie.
- **Tickets:** Sub-Issues des Spec-Issues mit nativen Abhängigkeiten („blocked by“). Kein Label `factory` an Tickets.
- **Domänen-Doku:** `GLOSSARY.md` und `docs/adr/` im Repo (entstehen beim Grillen).
- **Konfiguration für die Skills:** `docs/agents/*.md` im Repo (von `/mattpocock-skills:setup-matt-pocock-skills`).
- **Stack und Prüfbefehle:** weiterhin `docs/stack.md` und `.factory/setup.json`.

## Zuordnung zu den Factory-Phasen

- **Prüfung** (eigener Lauf, entwickelt nichts): Ist das Issue eine vollständige Spec bzw. ein klarer Bug? Testbar, widerspruchsfrei, im Stack? Bei Freigabe Testszenarien nach `/scenarios/scenarios.md` (außerhalb des Repos).
- **Bau** (die Factory ruft die Skills nacheinander auf, jeder Schritt mit frischem Kontext):
  1. Schritt **Architektur** → `/mattpocock-skills:to-tickets` (ohne Rückfrage an den Menschen; Zerlegung als Info-Kommentar ins Spec-Issue)
  2. Schritt **Umsetzung** → `/mattpocock-skills:implement-spec` auf dem Branch `factory/<nummer>` (Sub-Agents, `/mattpocock-skills:tdd`, `/mattpocock-skills:code-review`), Entwurfs-PR
  3. Schritt **Tests** → Abschluss: `factory-verify` auf dem gepushten Stand, PR-Text nach `/mattpocock-skills:pr`, Meldung `built`
- **Abnahme** (eigener Lauf, neuer Agent): Spec-Issue, Akzeptanzkriterien der Tickets und Testszenarien im Browser prüfen. Bestanden → **Review**, sonst zurück in den Bau (max. 2 Runden, danach Review mit „Abnahme nicht bestanden“).
- **Bug** (allein das Label `bug` am Issue entscheidet; der Runner gibt die Art an den Lauf weiter): Die Prüfung gibt ein Issue zurück, dessen Label nicht zum Inhalt passt. Im Bau ersetzt der Schritt **Fehlersuche** → `/mattpocock-skills:diagnosing-bugs` die Schritte Architektur und Umsetzung: Ursache finden, roter Test als eigener Commit, Reparatur als zweiter, Code-Review, Entwurfs-PR, keine Tickets. Braucht die Reparatur neues Verhalten oder einen großen Umbau, endet der Bau mit `rejected` („braucht eine Spec“) und der Fehlersuche als Kommentar im Issue. Abschluss und Abnahme wie bei Features.
- **Rückgabe, Änderungswunsch, erneuter Versuch:** `/mattpocock-skills:implement` mit den Befunden auf demselben Branch, dann wieder Abschluss. Bei einem Bug startet ein erneuter Versuch (oder eine Antwort auf eine Rückfrage) wieder die Fehlersuche.

Stack-Regeln: `/factory/stacks/<name>.md` (laut `docs/stack.md`). Regeln für Teil-Agenten: `/factory/workflows/pocock/helfer.md`.
