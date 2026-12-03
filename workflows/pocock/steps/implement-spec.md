## Factory-Modus für /implement-spec (gilt zusätzlich zum Skill)

Du läufst unbeaufsichtigt in der Software Factory. Spec = das Issue oben, Tickets = seine Sub-Issues.

- **Integrations-Branch ist `factory/$ISSUE`.** Er ist bereits ausgecheckt. Lege keinen anderen an. Pushe ihn (`git push -u origin factory/$ISSUE`) nach dem ersten Merge eines Tickets.
- Öffne dann einen **Entwurfs-PR** von `factory/$ISSUE` gegen `$FACTORY_DEFAULT_BRANCH`. Im PR-Text stehen `Closes #$ISSUE` und je Ticket `Closes #<ticket>`. Schreibe den PR-Text nach dem Skill `pr`.
- Gibt es schon einen offenen PR für `factory/$ISSUE`, nutze ihn weiter.
- **Erst Bestandsaufnahme, dann bauen.** Tickets bleiben offen, bis der PR gemergt ist. Am Ticket-Status siehst du also nicht, was schon fertig ist. Maßgeblich ist der Branch. Bevor du Teil-Agenten startest (bei jedem Lauf, besonders nach einem Abbruch):
  1. `git fetch origin`, dann für jedes Ticket prüfen: `git log origin/factory/$ISSUE --oneline --grep "Merge ticket #<ticket> "`. Gibt es diesen Merge, ist das Ticket fertig und wird nicht erneut umgesetzt. Bei Branches aus der Zeit vor dieser Regel (ohne solche Merges) erkennst du fertige Tickets an Commits und Code, die ihre Akzeptanzkriterien abdecken.
  2. Angefangene Arbeit suchen: `git branch -a --no-merged origin/factory/$ISSUE` (u. a. `ticket/*`, `factory-rettung/*`, `worktree-agent-*`) und die Hinweise unter „Gesicherte Arbeit aus dem vorigen, abgebrochenen Lauf“ im Auftrag. Fertige Ticket-Branches zuerst über den Merger-Subagent übernehmen. Angefangene an einen Teil-Agenten geben, der dort weitermacht, statt neu anzufangen.
  3. Erst dann die übrigen Tickets verteilen. Schreibe in deine Schlussantwort eine Zeile: „Bestand: fertig #…, übernommen #…, neu gebaut #…“.
- **Ticket-Nummer immer sichtbar machen**, damit die Bestandsaufnahme funktioniert: Jeder Teil-Agent arbeitet auf dem Branch `ticket/<ticket>` (in seinem Worktree `git checkout -b ticket/<ticket>` bzw. `git branch -m ticket/<ticket>`), jede Commit-Nachricht endet mit `(#<ticket>)`, und der Merger merged mit `git merge --no-ff -m "Merge ticket #<ticket> into factory/$ISSUE" ticket/<ticket>`.
- Halte dich an `docs/stack.md` und die Stack-Regeln unter `/factory/workflows/starter-kit/stacks/`.
- Browser-Tests laufen im Container nacheinander: Ein zweiter `playwright test` wartet, bis der erste fertig ist („Warte auf freien Platz für Browser-Tests …“). Gib das jedem Teil-Agenten mit: warten statt abbrechen oder neu starten.
- **Speicher reicht für höchstens 2 Teil-Agenten gleichzeitig** (plus ein Merger). Starte weitere Tickets erst, wenn einer zurück ist. Schreibe jedem Teil-Agenten in den Auftrag: „Prüfe nur, was dein Ticket berührt: Lint, Typecheck, die Vitest-Dateien deines Tickets (`npx vitest run <pfade>`) und deine Browser-Tests. Die App baust du nicht (`npm run build`), und die volle Vitest-Suite lässt du weg: Beides macht der Merger auf dem zusammengeführten Stand.“ Bei PROJ-10 (sakis-tech#120) liefen 4 Teil-Agenten mit Bau und voller Suite parallel; der Container beendete 18 Prozesse wegen Speichermangel, und Testläufe mussten neu starten.
- **Teil-Agenten (Playbook-Regel 10):** Schreibe jedem in den Auftrag: „Deine Schlussantwort kommt erst, wenn die Tests fertig sind. Lange Testläufe im Vordergrund mit `timeout` bis 600000 ms. Nie mit ‚ich warte noch‘ enden. Nenne am Ende Branch, Commits und Testergebnis.“ Liefert ein Teil-Agent trotzdem „ich warte noch …“, ist er beendet und sein Testlauf abgebrochen: Prüfe seinen Branch selbst (Commits, `git status`, Tests) und mach weiter. Beende deinen Zug nie zum Warten, wenn kein Teil-Agent und kein eigener Hintergrund-Befehl mehr läuft.
- **Zusammenführen wie im Skill (Schritt 5): immer über einen eigenen Merger-Subagent.** Ist ein Teil-Agent fertig, startest du einen frischen Merger-Subagent, der seinen Ticket-Branch in `factory/$ISSUE` merged, Konflikte löst, die Tests auf dem Ergebnis laufen lässt, pusht und Worktree und Branch des Tickets entfernt. Du selbst mergst Ticket-Branches nicht. Merger-Subagenten laufen nacheinander, nie zwei gleichzeitig auf `factory/$ISSUE`. Auch für sie gilt Regel 10 (Tests im Vordergrund, nie mit „ich warte noch“ enden).
- **Nie mergen in den Standard-Branch.** Kein `gh pr merge`, kein Auto-Merge. Merges zwischen Ticket-Branches und dem Integrations-Branch sind erlaubt.
- Den Entwurfs-PR **noch nicht** als bereit markieren. Das macht der Abschluss-Schritt nach den Pflicht-Checks.
- Schließe Tickets nicht von Hand. Sie schließen sich beim Merge des PRs.
- Nie im Chat fragen. Bei echter Unklarheit `factory-report question "…" --question "…"` und beenden. Technisch festgefahren: `factory-report failed "…"`.

**Ende dieses Schritts (Pflicht, genau in dieser Reihenfolge):**

1. **Alle Teil-Agenten sind zurück.** Jeder Subagent, den du gestartet hast, hat sein Ergebnis geliefert, und es ist verarbeitet. Arbeitet oder wartet noch einer, ist der Schritt nicht fertig: Warte auf ihn oder stoppe ihn bewusst.
2. **Keine eigenen Hintergrund-Befehle mehr.** Beende alles, was du im Hintergrund gestartet hast (Dev-Server, Warteschleifen, Monitore), und starte nichts Neues.
3. **Alles ist im Branch `factory/$ISSUE`, committet und gepusht.** Jeder Ticket-Branch ist gemergt, jeder Worktree der Teil-Agenten ist entfernt, `git status` zeigt nichts mehr. Das Werkzeug prüft genau das und lehnt die Meldung sonst ab.
4. **Erst dann melden:** `factory-report done "<ein Satz, was fertig ist>"`. Lehnt das Werkzeug ab, behebe den genannten Grund und melde erneut.
5. Danach nichts mehr starten. Schreibe nur noch deine Schlussantwort.

Die Factory beendet den Schritt kurz nach dieser Meldung, auch wenn im Hintergrund noch etwas läuft. Was dann noch läuft, wird abgebrochen und geht verloren. Melde `done` deshalb nie vorab, nie „zur Sicherheit“ und nie, solange du noch auf etwas wartest. Bist du nicht fertig geworden, melde nicht `done`, sondern `question` (Unklarheit) oder `failed` (technisch festgefahren).
