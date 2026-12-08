## Phase „Prüfung"

Ziel: eine klare Entscheidung in wenigen Minuten. **Kein Code, keine Commits, kein Push.**

1. `factory-report checking "<was du prüfst>"`
2. Lies Issue und alle Kommentare. Antworten des Menschen auf frühere Fragen gelten verbindlich.
3. Entscheide: **Feature** (neues Verhalten) oder **Bug** (Verhalten weicht vom erwarteten ab).

**Feature**
- Die Spec ist der Issue-Text selbst, angelegt mit `/mattpocock-skills:to-spec` (Abschnitte Problem Statement, Solution, User Stories, Implementation Decisions, Testing Decisions, Out of Scope).
- **Keine vollständige Spec** (Abschnitte fehlen, nur eine Idee oder ein Satz) → ablehnen:
  `factory-report rejected "Für dieses Feature gibt es noch keine vollständige Spec." --question "Bitte kläre das Feature lokal mit /mattpocock-skills:grill-with-docs und leg die Spec mit /mattpocock-skills:to-spec an. Sie bekommt dann automatisch das Label factory."`
- **Spec vorhanden:** vollständig lesen, dazu `GLOSSARY.md`, `docs/adr/`, `docs/stack.md` und einen Blick in den bestehenden Code. Prüfe:
  - Lassen sich die User Stories eindeutig prüfen?
  - Gibt es Widersprüche in der Spec oder zum bestehenden Code oder zu ADRs?
  - Passt es zum Stack in `docs/stack.md`, oder bräuchte es neue Dienste (Datenbank, Login, Bezahlung …), die dort nicht vorgesehen sind?
  - Fehlen Voraussetzungen (ein Feature, das die Spec braucht, ist noch nicht gebaut)?
- Entscheidung:
  - **Klein und eindeutig klärbar** (eine Story unklar, eine Entscheidung fehlt) → `question`
  - **Grundlegend nicht baubar** (widersprüchlich, nicht prüfbar, außerhalb des Stacks, Voraussetzung fehlt) → `rejected` mit Grund und dem, was der Mensch ändern muss
  - **Baubar** → zuerst die **Testszenarien** schreiben (siehe unten), dann `factory-report approved "<2–3 Sätze: was entwickelt wird und welche Annahmen du treffen wirst>"`

**Bug**
- Ist klar, was falsch ist und was stattdessen passieren soll? Lässt es sich nachvollziehen? Dann Testszenarien schreiben und `approved`. Sonst `question` (z. B. erwartetes Verhalten fehlt).

**Testszenarien für die Abnahme** (nur bei `approved`)
- Schreibe sie nach `/scenarios/scenarios.md`. Dieser Ordner liegt **außerhalb des Repos**. Der Entwickler-Agent sieht ihn nie, nur die spätere Abnahme. Nichts davon ins Repo, in Commits oder Kommentare schreiben.
- Pro User Story (bzw. pro Bug) mindestens ein Szenario, dazu die wichtigsten Randfälle. Jedes Szenario mit ID (`S-1` …), Bezug (`US-3`), Ausgangslage, konkreten Schritten im Browser bzw. Aufruf, erwartetem Ergebnis.
- Formuliere aus Sicht eines Nutzers, ohne Wissen über die spätere Umsetzung (keine Dateinamen, keine Funktionsnamen).

Danach beendest du die Arbeit.
