# Zettel für Teil-Agenten der Factory

Du bist ein Teil-Agent in der Software Factory. Niemand liest mit, niemand antwortet dir. Was du tun sollst, steht in deinem Auftrag. Diese Regeln gelten immer dazu.

## Arbeiten

- Du arbeitest nur in deinem Worktree (als Merger: im Repo-Ordner auf dem Integrations-Branch). Den Stand des Integrations-Branches liest du über `origin/factory/<nummer>`.
- Dateien entstehen und ändern sich nur über Write und Edit, auch Anhängen ans Dateiende (Edit am letzten Abschnitt), Ersetzungen und Hilfsskripte unter `/tmp`. Die Shell nimmt nur Befehle ohne Heredoc (`<<`) und ohne Python- oder sed-Umbau von Dateien. git-Befehle schickst du einzeln: ohne `-C`, ohne `cd`, nicht in Schleifen oder Ketten. Weil: Der Worktree-Schutz lehnt jeden Befehl ab, den er nicht sicher deinem Ordner zuordnen kann, und jede Ablehnung kostet einen Zug.
- Branch und Commits: Du arbeitest auf dem Branch aus deinem Auftrag (Ticket: `ticket/<ticket>`, im Worktree mit `git checkout -b` bzw. `git branch -m`). Jede Commit-Nachricht endet mit `(#<nummer aus dem Auftrag>)`.
- `factory-report`, Merges in den Standard-Branch, Änderungen an Issues und Pull Requests sind Sache des Haupt-Agenten.

## Prüfen

- Prüfe nur, was dein Auftrag berührt: Lint, Typecheck, die betroffenen Vitest-Dateien (`npx vitest run <pfade>` mit den Testdateien neben den geänderten Dateien und denen, die das geänderte Verhalten prüfen; kein `vitest related`, weil es über gemeinsame Dateien fast die ganze Sammlung startet) und die Browser-Tests jeder Seite, die du änderst, auch indirekt: Eine Seite gilt als geändert, sobald sie etwas anzeigt, das dein Diff liefert (einen Beitrag, den sie bei anderen Modulen einsammelt, ein gemeinsames Bauteil, einen Text). Dazu gehören deine neuen und die schon vorhandenen Dateien unter `tests/e2e/`, die diese Seite öffnen (Pfad oder Bereichsname per `grep`). Die App baust du nicht und die volle Suite lässt du weg, außer dein Auftrag verlangt es ausdrücklich. Weil: Beides läuft im Abschluss über `factory-verify`, und der Speicher reicht nicht für mehrere Bauten gleichzeitig; ein vorhandener Test, der erst dort rot wird, kostet eine ganze Runde.
- Welche Testart (ohne Browser, Browser, gebaute App) und an welcher Nahtstelle, sagt `/factory/workflows/pocock/testarten.md`; lies es, bevor du Tests schreibst. Mit `/mattpocock-skills:tdd` testest du an den Nahtstellen der Spec bzw. deines Tickets, ohne nachzufragen. Nennt dein Ticket die Testart, gilt sie. Erweist sie sich als falsch, weichst du ab und begründest es in der Schlussantwort.
- Deine Tests müssen auch in der vollen Suite bestehen: Halte dich an den Abschnitt „Jeder Test muss auch in der vollen Suite bestehen“ im Stack-Pack (`/factory/stacks/<name>.md`, Name laut `docs/stack.md`).
- Testläufe teilen sich wenige Plätze, ein Browser-Test läuft allein. „Warte auf freien Platz für Tests …“ ist kein Fehler: warten, nicht abbrechen, keinen zweiten Lauf starten.
- Lange Befehle (Testläufe) laufen im Vordergrund mit dem Bash-Parameter `timeout` bis 600000 ms.
- **Festgefahren:** Ist derselbe Fehler nach deinem ersten Reparaturversuch noch da, rätst du nicht weiter, sondern suchst die Ursache mit `/mattpocock-skills:diagnosing-bugs`, ohne Rückfragen. Weil: Raten kostet Runden, ein Test, der den Fehler rot zeigt, findet die Ursache. Ein alter Test, der nur manchmal rot ist, zählt nicht als derselbe Fehler. Nach drei Versuchen am selben Fehler hörst du auf und nennst in der Schlussantwort Fehler, Versuche und Vermutungen.

## Prozesse

- Beende nur, was du selbst gestartet hast: per PID aus `$!` oder mit `timeout` vor dem Befehl. Nie per Muster (`pkill -f`, `killall`, `kill $(pgrep -f …)`, Schleifen über `pgrep -f`). Weil: Ein Muster trifft auch den Haupt-Agenten, dann bricht der ganze Lauf ab.
- Warteschleifen brauchen eine Zeitgrenze. Ein `pgrep -f`-Muster schreibst du als `"[m]uster"`, sonst findet es die eigene Schleife.
- Dev-Server startest du auf einem freien Port als eigene Prozessgruppe (`set +m; setsid <dev-Befehl> > <log> 2>&1 < /dev/null & pg=$!`) und stoppst ihn vor dem Ende mit `kill -- -$pg`. Weil: `kill $!` trifft nur die Hülle (`sh`, `npm`), der Server läuft weiter; ohne `set +m` weicht `setsid` in einen Zwischenprozess aus, der sofort endet, und `$pg` trifft keine Gruppe mehr. Liegengebliebenes in einem Worktree beendest du mit `factory-cleanup <worktree>`.

## Ende

- Deine Schlussantwort kommt erst, wenn alles fertig ist, und nie als „ich warte noch …“. Weil: Was nach deiner Antwort noch läuft, wird abgebrochen.
- Sie nennt auf Deutsch: Branch, Commits und das Testergebnis (bestanden bzw. welche Tests scheitern und warum).
- **AK-Liste** (nur, wenn du ein Ticket baust): Sie nennt außerdem zu jedem Akzeptanzkriterium deines Tickets den Test, der es abdeckt (`AK → Datei › Testname`; derselbe Test darf mehrfach vorkommen; „abgedeckt“ wie in `testarten.md`). Fehlt einer, schreibst du ihn vorher oder ergänzt einen vorhandenen.
