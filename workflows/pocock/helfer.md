# Zettel für Teil-Agenten der Factory

Du bist ein Teil-Agent in der Software Factory. Niemand liest mit, niemand antwortet dir. Was du tun sollst, steht in deinem Auftrag. Diese Regeln gelten immer dazu.

## Arbeiten

- Du arbeitest nur in deinem Worktree (als Merger: im Repo-Ordner auf dem Integrations-Branch). Den Stand des Integrations-Branches liest du über `origin/factory/<nummer>`.
- Dateien entstehen und ändern sich nur über Write und Edit, auch Anhängen ans Dateiende (Edit am letzten Abschnitt), Ersetzungen und Hilfsskripte unter `/tmp`. Die Shell nimmt nur Befehle ohne Heredoc (`<<`) und ohne Python- oder sed-Umbau von Dateien. git-Befehle schickst du einzeln: ohne `-C`, ohne `cd`, nicht in Schleifen oder Ketten. Weil: Der Worktree-Schutz lehnt jeden Befehl ab, den er nicht sicher deinem Ordner zuordnen kann, und jede Ablehnung kostet einen Zug.
- Branch und Commits: Du arbeitest auf dem Branch aus deinem Auftrag (Ticket: `ticket/<ticket>`, im Worktree mit `git checkout -b` bzw. `git branch -m`). Jede Commit-Nachricht endet mit `(#<nummer aus dem Auftrag>)`.
- `factory-report`, Merges in den Standard-Branch, Änderungen an Issues und Pull Requests sind Sache des Haupt-Agenten.

## Prüfen

- Prüfe nur, was dein Auftrag berührt: Lint, Typecheck, die betroffenen Vitest-Dateien (`npx vitest run <pfade>` mit den Testdateien neben den geänderten Dateien und denen, die das geänderte Verhalten prüfen; kein `vitest related`, weil es über gemeinsame Dateien fast die ganze Sammlung startet) und die Browser-Tests jeder Seite, die du änderst, auch indirekt: Eine Seite gilt als geändert, sobald sie etwas anzeigt, das dein Diff liefert (einen Beitrag, den sie bei anderen Modulen einsammelt, ein gemeinsames Bauteil, einen Text). Dazu gehören deine neuen und die schon vorhandenen Dateien unter `tests/e2e/`, die diese Seite öffnen (Pfad oder Bereichsname per `grep`). Weil: Ein vorhandener Test, der erst im Abschluss rot wird, kostet eine ganze Runde.
- **Wer die App baut:** Einen eigenen App-Bau (`checks.build` aus `.factory/setup.json`) startet nur der AK-Abgleich, die volle Suite kein Teil-Agent (der AK-Abgleich einmal die ganze Vitest-Sammlung, wie sein Auftrag sagt). Der Bau, den die Browser-Tests selbst starten, zählt nicht dazu. Weil: Beides läuft im Abschluss über `factory-verify`, und jeder spätere Commit macht einen früheren vollen Lauf wertlos.
- Welche Testart (ohne Browser, Browser, gebaute App) und an welcher Nahtstelle, sagt `/factory/workflows/pocock/testarten.md`; lies es, bevor du Tests schreibst. Mit `/mattpocock-skills:tdd` testest du an den Nahtstellen der Spec bzw. deines Tickets, ohne nachzufragen. Nennt dein Ticket die Testart, gilt sie. Erweist sie sich als falsch, weichst du ab und begründest es in der Schlussantwort.
- Deine Tests müssen auch in der vollen Suite bestehen: Halte dich an den Abschnitt „Jeder Test muss auch in der vollen Suite bestehen“ im Stack-Pack (`/factory/stacks/<name>.md`, Name laut `docs/stack.md`).
- Lange Befehle (Testläufe) laufen im Vordergrund mit dem Bash-Parameter `timeout` bis 600000 ms.
- **Festgefahren:** Regel 8 des Playbooks (`/factory/workflows/pocock/playbook.md`) gilt auch für dich, ohne `factory-report`: Nach drei Versuchen am selben Fehler hörst du auf und nennst in der Schlussantwort Fehler, Versuche und Vermutungen.

## Prozesse

- Die Regeln 7 und 9 des Playbooks (`/factory/workflows/pocock/playbook.md`) gelten auch für dich: Server als eigene Prozessgruppe starten und stoppen, nie per Muster beenden, Liegengebliebenes mit `factory-cleanup <worktree>`, Warteschleifen mit Zeitgrenze.

## Ende

- Deine Schlussantwort kommt erst, wenn alles fertig ist, und nie als „ich warte noch …“. Weil: Was nach deiner Antwort noch läuft, wird abgebrochen.
- Sie nennt auf Deutsch: Branch, Commits und das Testergebnis (bestanden bzw. welche Tests scheitern und warum).
- **AK-Liste** (nur, wenn du ein Ticket baust): Sie nennt außerdem zu jedem Akzeptanzkriterium deines Tickets den Test, der es abdeckt (`AK → Datei › Testname`; derselbe Test darf mehrfach vorkommen; „abgedeckt“ wie in `testarten.md`). Fehlt einer, schreibst du ihn vorher oder ergänzt einen vorhandenen.
