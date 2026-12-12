## Abschluss des Bau-Laufs (Factory)

Die Umsetzung ist fertig. Jetzt die Belege, dann die Meldung.

1. `factory-report verifying "Pflicht-Checks und Pull Request"`
2. **Auf den neuesten Stand des Standard-Branches bringen** (auch bei Rückgabe, Änderungswunsch und erneutem Versuch): `git fetch origin`, dann `git merge origin/$FACTORY_DEFAULT_BRANCH` in `factory/$ISSUE`. Kein Rebase, kein Force-Push.
   - Konflikte selbst lösen. Was schon auf dem Standard-Branch liegt, bleibt dort unverändert: Ist etwas doppelt belegt (Testdaten, Kennungen, Migrationsnummern, Routen), passt du die Seite dieses PRs an.
   - Die Spec und Dateien unter `features/` nimmst du unverändert vom Standard-Branch.
   - Lässt sich ein Konflikt nur durch eine fachliche Entscheidung lösen: `question` mit Optionen statt raten.
3. Alles committet und `factory/$ISSUE` gepusht. Daneben läuft nichts: kein Teil-Agent, kein Dev-Server, kein Browser-Test (vorher `factory-mem` ansehen, Liegengebliebenes mit `factory-cleanup <worktree>` beenden).
4. **Wiederholungs-Nachweise**, falls die Spec welche verlangt (z. B. „dreimal grün auf demselben Commit“): jetzt, auf dem gepushten Stand, mit genau dem Testumfang, den die Spec nennt. Erst danach `factory-verify`.
5. `factory-verify` im Repo-Ordner. Es kann länger als 10 Minuten dauern: dann **im Hintergrund** mit Ausgabe in eine Datei (`factory-verify > /tmp/verify.log 2>&1`, Bash-Parameter `run_in_background`) und auf die Meldung warten, dass es fertig ist. Währenddessen nichts anderes starten und den Zug nicht beenden. Das Ergebnis steht in `/work/verify.md`, bei Rot die volle Ausgabe je Check in `/work/verify-logs/<check>.log`. Dort suchst du den roten Test, statt den Check noch einmal laufen zu lassen.
   - Es gilt das Ergebnis von `factory-verify`. Ob ein Test nur wackelt, entscheidet allein dieses Werkzeug: Es wiederholt rote Tests selbst. Grün mit „Wackler“ (alter Test, der nur manchmal rot ist) ist grün; nenne die Wackler im PR-Text.
   - Bleibt es rot, ist es ein echter Fehler, auch wenn du den Test einzeln grün siehst oder das Ergebnis ihn als „allein grün“ nennt. Auch eine gerissene Zeitgrenze oder ein per SIGKILL beendeter Worker ist dann rot. Scheitert so ein Test, den dieser PR nicht berührt, liegt es fast immer an geteilten Daten, an der gewachsenen Test-Datenbank oder an der Zeitgrenze (Stack-Pack, „Jeder Test muss auch in der vollen Suite bestehen“). Behebe die Ursache für alle betroffenen Tests auf einmal.
   - Rot: beheben und committen, dann `factory-verify --targeted` (im Hintergrund wie oben). Es prüft nur die zuletzt roten und die in diesem Branch neuen oder geänderten Testdateien, dazu Lint, Typecheck usw. ganz. Wiederhole das, bis es grün ist. Dann pushen und ein voller `factory-verify`, weil ein gezielter Lauf nie als bestanden zählt. Meldet der Befehl, dass er nicht eingerichtet ist, prüfst du die roten Tests einzeln.
   - Ist derselbe Fehler nach dem ersten Fix-Versuch noch rot, gilt Regel 8 des Playbooks (`/mattpocock-skills:diagnosing-bugs`).
   - Grenzen: höchstens drei Fix-Versuche am selben Fehler und höchstens drei volle Läufe je Bau-Lauf (ohne eingerichtetes `--targeted`: drei Runden nach dem ersten Rot). Ist eine erreicht (oder lehnt `factory-verify` ab): `factory-report failed "<was nicht grün wird und warum>"` und beenden.
6. Bei sichtbaren Änderungen: App starten (`.factory/setup.json` → `dev`, freier Port, als Prozessgruppe nach Regel 7) und Screenshots mit `factory-screenshot`. Den Dev-Server danach stoppen.
7. PR-Text aktualisieren (Skill `mattpocock-skills:pr`: Summary, Evidence, Merge Danger). Ergänze die Checks aus `/work/verify.md`, die Screenshots und eine Zeile „Spec: #$ISSUE“. Behalte `Closes #…` für Spec und Tickets.
8. PR als bereit markieren: `gh pr ready <url>`.
9. `factory-report built "<1–2 Sätze, was umgesetzt wurde>" --pr <url>` als letzte Handlung.

Der Runner übernimmt `built` nur, wenn `factory-verify` auf genau dem gepushten Commit grün war. Nach jedem weiteren Commit also erneut `factory-verify`.
