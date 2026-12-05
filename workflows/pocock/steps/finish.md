## Abschluss des Bau-Laufs (Factory)

Die Umsetzung ist fertig. Jetzt die Belege, dann die Meldung.

1. `factory-report verifying "Pflicht-Checks und Pull Request"`
2. **Auf den neuesten Stand des Standard-Branches bringen.** Während des Baus werden oft andere PRs gemergt. `git fetch origin`, dann `git merge origin/$FACTORY_DEFAULT_BRANCH` in `factory/$ISSUE` (kein Rebase, kein Force-Push). Das gilt auch bei Rückgabe, Änderungswunsch und erneutem Versuch.
   - Konflikte selbst lösen. Was schon auf dem Standard-Branch liegt, bleibt dort unverändert: Ist etwas doppelt belegt (Testdaten, Kennungen, Migrationsnummern, Routen), passt du die Seite dieses PRs an.
   - Die Spec und Dateien unter `features/` nimmst du unverändert vom Standard-Branch.
   - Lässt sich ein Konflikt nur durch eine fachliche Entscheidung lösen: `question` mit Optionen statt raten.
3. Stelle sicher, dass alles committet und `factory/$ISSUE` gepusht ist. Dann `factory-verify` im Repo-Ordner. Daneben läuft nichts: kein Teil-Agent, kein Dev-Server, kein Browser-Test (vorher `factory-mem` ansehen; Liegengebliebenes mit `factory-cleanup <worktree>` beenden).
   - `factory-verify` kann länger als 10 Minuten dauern, wenn die Checks die volle Browser-Suite enthalten (sakis-tech: rund 25 Minuten). Starte es dann **im Hintergrund** mit Ausgabe in eine Datei (`factory-verify > /tmp/verify.log 2>&1`, Bash-Parameter `run_in_background`) und warte auf die Meldung, dass es fertig ist. Starte währenddessen nichts anderes und beende deinen Zug nicht. Das Ergebnis steht danach in `/work/verify.md`; bei Rot steht die volle Ausgabe jedes Checks in `/work/verify-logs/<check>.log` (Pfad in `/tmp/verify.log`). Dort suchst du den roten Test, statt den Check noch einmal laufen zu lassen.
   - Reißt ein Test nur im vollen Lauf seine Zeitgrenze oder wird ein Worker per SIGKILL beendet, ist das trotzdem rot. Die Abnahme prüft auf demselben Container. Gib dem Test eine passende Zeitgrenze oder begrenze die Worker-Zahl, statt nur neu zu starten. Scheitert ein Test, den dieser PR nicht berührt, oder ist er einzeln grün, liegt es fast immer an geteilten Daten, an der gewachsenen Test-Datenbank oder an der Zeitgrenze (Stack-Pack `nextjs`, „Jeder Test muss auch in der vollen Suite bestehen“). Behebe diese Ursache für alle betroffenen Tests auf einmal, prüfe sie einzeln bzw. als Projekt und starte erst dann das nächste `factory-verify`.
   - Rot: Fehler beheben, committen, pushen, erneut `factory-verify` (höchstens drei Runden). Bleibt es rot: `factory-report failed "<was nicht grün wird und warum>"` und beenden.
4. Bei sichtbaren Änderungen: App starten (`.factory/setup.json` → `dev`, freier Port, PID merken, danach stoppen) und Screenshots mit `factory-screenshot`.
5. PR-Text aktualisieren (Skill `pr`: Summary, Evidence, Merge Danger). Ergänze die Checks aus `/work/verify.md`, die Screenshots und eine Zeile „Spec: #$ISSUE“. Behalte `Closes #…` für Spec und Tickets.
6. PR als bereit markieren: `gh pr ready <url>`.
7. Beende alle Hintergrund-Befehle, die du gestartet hast (z. B. den Dev-Server für die Screenshots).
8. `factory-report built "<1–2 Sätze, was umgesetzt wurde>" --pr <url>` und beenden. Das ist die letzte Handlung: Die Factory beendet den Lauf kurz danach, auch wenn im Hintergrund noch etwas läuft.

Der Runner übernimmt `built` nur, wenn `factory-verify` auf genau dem gepushten Commit grün war. Nach jedem weiteren Commit also erneut `factory-verify`.
