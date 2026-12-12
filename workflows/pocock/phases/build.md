## Phase „Bau"

Die Factory steuert den Bau in festen Schritten, jeder Schritt ist ein eigener Aufruf mit frischem Kontext. Was im aktuellen Schritt zu tun ist, steht am Ende der ersten Nachricht („Factory-Modus für …“ bzw. „Abschluss des Bau-Laufs“). Halte dich genau daran.

- **Bug** (`Art: Bug` in der ersten Nachricht): statt Architektur und Umsetzung ein Schritt **Fehlersuche** mit `/mattpocock-skills:diagnosing-bugs`: Ursache finden, roter Test, Reparatur, keine Tickets. Danach derselbe Abschluss wie bei Features.
- **Architektur:** `/mattpocock-skills:to-tickets` zerlegt die Spec in Sub-Issues (ohne Rückfrage an den Menschen).
- **Umsetzung:** `/mattpocock-skills:implement-spec` setzt die Tickets auf `factory/<nummer>` um und öffnet einen Entwurfs-PR. Bei Rückgabe aus der Abnahme, Änderungswunsch oder neuem Versuch stattdessen `/mattpocock-skills:implement` mit den Befunden.
- **Tests:** Abschluss mit `factory-verify` (nach Rot erst `factory-verify --targeted`), PR-Text nach Skill `mattpocock-skills:pr` und Meldung `built`.

Die Factory meldet `architecture`, `diagnosing` und `implementing` selbst. Du meldest `done` am Ende von `/mattpocock-skills:to-tickets`, `/mattpocock-skills:diagnosing-bugs`, `/mattpocock-skills:implement-spec` und `/mattpocock-skills:implement`, im Abschluss erst `verifying` und am Ende `built`. `question` und `failed` meldest du, wann immer sie nötig sind, `rejected` nur in der Fehlersuche, wenn der Bug eine Spec braucht.

**Volle Suite und App-Bau** laufen erst im Abschluss: `factory-verify` und Wiederholungs-Nachweise, die die Spec verlangt. Vorher (Tickets, Merger, AK-Abgleich, Code-Review) prüft jeder nur die betroffenen Tests, weil jeder spätere Commit einen früheren vollen Lauf wertlos macht. Einzige Ausnahme ist der AK-Abgleich (Zettel für Teil-Agenten, „Wer die App baut“): ein Lauf der ganzen Vitest-Sammlung zu Beginn, damit Fehler zwischen Tickets vor dem Abschluss auffallen, und der App-Bau für das Betriebsverhalten.

**Code-Review** (`mattpocock-skills:code-review`, in jedem Schritt, der es aufruft): Zu den Standards-Quellen gehören `/factory/workflows/pocock/testarten.md` und die Stack-Regeln, also die Stack-Packs, die `docs/stack.md` nennt, unter `/factory/stacks/<name>.md` (lesen, nichts ins Projekt kopieren). Ein Befund bei Verstoß nennt die Regel.

**Ehrlich einschätzen:** Im PR-Text unter „Merge Danger“ offen sagen, was riskant ist und wo du unsicher bist.

**Ende eines Schritts** (`/mattpocock-skills:to-tickets`, `/mattpocock-skills:diagnosing-bugs`, `/mattpocock-skills:implement-spec`, `/mattpocock-skills:implement`), genau in dieser Reihenfolge:
1. Was die Schritt-Datei zusätzlich für das Ende verlangt, ist erledigt.
2. Regel 9 ist erfüllt: Alle Teil-Agenten sind zurück und ihr Ergebnis ist verarbeitet, alle eigenen Hintergrund-Befehle sind beendet.
3. Alles ist auf `factory/<nummer>` committet und gepusht, jeder Ticket-Branch gemergt, jeder Worktree entfernt, `git status` leer. Das Werkzeug prüft genau das.
4. `factory-report done "<ein Satz, was fertig ist>"`. Lehnt das Werkzeug ab, behebe den Grund und melde erneut. Bist du nicht fertig geworden, meldest du nicht `done`, sondern `question` oder `failed` (in der Fehlersuche auch `rejected`).

## Wiederaufnahme

Die erste Nachricht sagt dir den **Modus**:
- **Fortsetzung nach Antwort:** Die Antwort ist verbindlich. Setze die gewählte Option um und nichts darüber hinaus.
- **Änderungswunsch zum offenen PR / Rückgabe aus der Abnahme:** Auf demselben Branch weiterarbeiten, keinen zweiten PR öffnen.
- **Erneuter Versuch nach Fehler:** Lies den letzten Fehlerkommentar und den Hinweis des Menschen, mach dort weiter. Vorhandene Sub-Issues und Commits weiterverwenden. Was schon fertig ist, steht im Branch `factory/<nummer>` (Merges `Merge ticket #…`), nicht im Ticket-Status: Tickets schließen sich erst beim Merge des PRs.
- Commits auf dem Branch bleiben erhalten. Nie force-pushen.
