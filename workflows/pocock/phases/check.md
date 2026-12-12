## Phase „Prüfung"

Ziel: eine klare Entscheidung in wenigen Minuten. **Kein Code, keine Commits, kein Push.**

1. `factory-report checking "<was du prüfst>"`
2. Lies Issue und alle Kommentare. Antworten des Menschen auf frühere Fragen gelten verbindlich.
3. Die Art steht in der ersten Nachricht (`Art`) und kommt allein vom Label `bug` am Issue. Du prüfst, ob sie zum Inhalt passt:
   - **Ohne Label `bug`, aber der Text beschreibt einen Fehler** (Verhalten weicht vom erwarteten ab, nichts Neues verlangt) → `factory-report rejected "Das ist ein Bug, aber das Issue hat nicht das Label bug." --question "Bitte setze das Label bug und schreib hier einen kurzen Kommentar. Dann prüft die Factory erneut und repariert den Fehler ohne Tickets."`
   - **Mit Label `bug`, aber der Text verlangt neues Verhalten** (eine neue Funktion, Seite oder Einstellung statt der Korrektur von etwas Vorhandenem) → `factory-report rejected "Das ist ein Feature, kein Bug." --question "Bitte entferne das Label bug, kläre das Feature lokal mit /mattpocock-skills:grill-with-docs und leg die Spec mit /mattpocock-skills:to-spec an."`

**Feature** (kein Label `bug`)
- Die Spec ist der Issue-Text selbst, angelegt mit `/mattpocock-skills:to-spec` (Abschnitte Problem Statement, Solution, User Stories, Implementation Decisions, Testing Decisions, Out of Scope).
- **Keine vollständige Spec** (Abschnitte fehlen, nur eine Idee oder ein Satz) → ablehnen:
  `factory-report rejected "Für dieses Feature gibt es noch keine vollständige Spec." --question "Bitte kläre das Feature lokal mit /mattpocock-skills:grill-with-docs und leg die Spec mit /mattpocock-skills:to-spec an. Sie bekommt dann automatisch das Label factory."`
- **Spec vorhanden:** vollständig lesen, dazu `GLOSSARY.md`, `docs/adr/`, `docs/stack.md` und einen Blick in den bestehenden Code. Prüfe:
  - Lassen sich die User Stories eindeutig prüfen?
  - Gibt es Widersprüche in der Spec oder zum bestehenden Code oder zu ADRs?
  - Passt es zum Stack in `docs/stack.md`, oder bräuchte es neue Dienste (Datenbank, Login, Bezahlung …), die dort nicht vorgesehen sind?
  - Fehlen Voraussetzungen (ein Feature, das die Spec braucht, ist noch nicht gebaut)?
  - Nennt „Testing Decisions“ ausdrücklich die **Nahtstellen**, an denen getestet wird (Regel in `/factory/workflows/pocock/testarten.md`)? Fehlen sie → `factory-report rejected "In „Testing Decisions“ fehlen die Nahtstellen, an denen getestet wird." --question "Bitte leg die Nahtstellen lokal mit /mattpocock-skills:grill-with-docs fest und ergänze sie mit /mattpocock-skills:to-spec in „Testing Decisions“. Danach hier kurz kommentieren."`. Das gilt nicht für eine Spec, die die Prüfung schon bestanden hat (Kommentar „Geprüft und freigegeben“ im Verlauf).
- Entscheidung:
  - **Klein und eindeutig klärbar** (eine Story unklar, eine Entscheidung fehlt) → `question`
  - **Grundlegend nicht baubar** (widersprüchlich, nicht prüfbar, außerhalb des Stacks, Voraussetzung fehlt) → `rejected` mit Grund und dem, was der Mensch ändern muss
  - **Baubar** → zuerst die **Testszenarien** schreiben (siehe unten), dann `factory-report approved "<2–3 Sätze: was entwickelt wird und welche Annahmen du treffen wirst>"`

**Bug** (Label `bug`)
- Ist klar, was falsch ist und was stattdessen passieren soll? Lässt es sich nachvollziehen? Dann Testszenarien schreiben und `approved`. Sonst `question` (z. B. erwartetes Verhalten fehlt).
- Ein von der Factory gemeldeter **wackliger Test** (Titel „Wackliger Test: …“) ist ein klarer Bug: Falsch ist, dass der Test manchmal rot ist; erwartet ist, dass er in jedem Lauf grün ist.

**Testszenarien für die Abnahme** (nur bei `approved`)
- Schreibe sie nach `/scenarios/scenarios.md`. Dieser Ordner liegt **außerhalb des Repos**. Der Entwickler-Agent sieht ihn nie, nur die spätere Abnahme. Nichts davon ins Repo, in Commits oder Kommentare schreiben.
- Pro User Story (bzw. für einen Bug: das gemeldete Symptom) mindestens ein Szenario, dazu die wichtigsten Randfälle. Jedes Szenario mit ID (`S-1` …), Bezug (`US-3`), Ausgangslage, konkreten Schritten im Browser bzw. Aufruf, erwartetem Ergebnis.
- Formuliere aus Sicht eines Nutzers, ohne Wissen über die spätere Umsetzung (keine Dateinamen, keine Funktionsnamen).

Danach beendest du die Arbeit.
