# Skill-Update: neuen Stand von Matt Pococks Skills übernehmen

Die Factory nutzt genau **einen** Stand von Matt Pococks Skills: das Plugin `mattpocock-skills` aus Matts eigenem Verzeichnis (`mattpocock/skills`, Marketplace `mattpocock`), festgenagelt auf den geprüften Commit in [`skills.json`](../skills.json). Chats auf dem Server und alle Factory-Läufe nutzen denselben Plugin-Ordner. Die Befehle heißen überall `/mattpocock-skills:<name>`. Installiert wird der Stand bei der [Einrichtung](einrichtung.md) mit `scripts/install-skills.sh`.

Ein neuer Stand von Matt wird **nie einfach installiert**. Er kann Skills ändern, die die Factory selbst aufruft, Skills entfernen, umbenennen oder neue bringen. Deshalb läuft ein Update wie ein Feature, mit Pococks eigenen Schritten.

## Wie du davon erfährst

- Der Runner fragt höchstens einmal im Monat bei GitHub nach Matts neuestem Commit (verglichen wird der Commit, nicht die Versionsnummer). Er installiert dabei nichts. Bei einem GitHub-Fehler versucht er es am nächsten Tag noch einmal.
- Die Statusseite zeigt dauerhaft „Skills: geprüfter Stand vom …“ und gegebenenfalls „neuer Stand vom … verfügbar (N Änderungen, Factory-Skills betroffen: ja/nein)“. Die Ampel bleibt dabei grün.
- Der Factory-Wächter meldet einen neuen Stand einmal im Chat. Schreibst du dort **„aktualisieren“**, startet der Update-Ablauf unten.

Factory-Skills (Liste `factorySkills` in `skills.json`): Skills, die die Factory oder ihre Texte aufrufen. „Betroffen: ja“ heißt, eine Datei unter einem dieser Skills hat sich geändert.

## Der Update-Ablauf (für die Projektleitung)

Der Mensch wird nur gefragt, was er beurteilen kann: ob ein neuer Skill genutzt werden soll, Kosten, Zeit, Maschine. Alles Technische entscheidet die Projektleitung.

1. **Bestandsaufnahme.** Alten Stand (`skills.json`) und neuen Stand vergleichen: `gh api repos/mattpocock/skills/compare/<alt>...<neu>`, dazu Matts Änderungsnotizen (`.changeset/`, `CHANGELOG.md`). Jede Änderung einordnen:
   - **Factory-Skill betroffen** (Text eines Skills geändert, den die Factory aufruft)
   - **neuer Skill**
   - **Skill entfernt oder umbenannt**
   - **nur Chats** (betrifft die Factory nicht)

   Ergebnis als Issue im Factory-Repo: „Skill-Update auf Stand vom …“, mit der Einordnung und dem Commit.
2. **Nichts betroffen?** Dann bleibt es kurz: Im Issue „nichts zu tun, weil …“ festhalten, `skills.json` ändern (Schritt 4), ausrollen (Schritt 5), Prüf-Bau (Schritt 6).
3. **Sonst wie ein Feature:** `/mattpocock-skills:grill-with-docs` (nur Fragen, die der Mensch beurteilen kann) → `/mattpocock-skills:to-spec` (Spec als Issue im Factory-Repo) → Umsetzung im Chat mit `/mattpocock-skills:tdd`.
   - Ein **entfernter oder umbenannter** Skill, den die Factory aufruft, blockiert das Update, bis die Anpassung fertig ist (Startskript, Workflow-, Phasen- und Schritt-Texte, `factorySkills`).
   - **Neue Skills** sind nach dem Update in den Chats sofort nutzbar. Die Factory setzt sie nur ein, wenn eine Spec das festlegt.
4. **Ein Commit im Factory-Repo:** `skills.json` auf den neuen Commit (`commit` und `date`), dazu alle Anpassungen. Plugin-Stand und Factory-Anpassung gehen nur zusammen live.
5. **Ausrollen in einem Rutsch, nur ohne laufenden Bau** (`docker ps --filter label=software-factory=1` ist leer): `/usr/local/bin/factory-rollout`. Das holt den neuen Stand des Factory-Repos, bringt das Plugin mit `scripts/install-skills.sh` auf den neuen Stand, baut das Image und startet den Runner neu. Hat sich `setup-matt-pocock-skills` geändert, im Projekt `/mattpocock-skills:setup-matt-pocock-skills` erneut ausführen und das Ergebnis mit ausrollen.
6. **Prüf-Bau:** der nächste Bau. Nachweis: `skillsRef` in `metrics.jsonl` ist der neue Commit, im Protokoll stehen die Aufrufe mit `mattpocock-skills:`, kein „Skill nicht gefunden“.
7. **Retro** wie nach jedem Feature.
8. Dem Menschen sagen: **„Bitte einen neuen Chat öffnen.“** Laufende Chats sehen den neuen Stand erst nach einem Neustart. Die Projektleitung startet den Chat-Dienst nicht selbst neu.

## Rückweg

Je Update: den Commit im Factory-Repo zurücknehmen (`git revert <commit>`, push), dann ohne laufenden Bau `/usr/local/bin/factory-rollout`. Das bringt das Plugin wieder auf den alten geprüften Stand und die Factory auf den alten Stand.

## Vorab-Prüfung vor jedem Lauf

Vor jedem Lauf (Prüfung, Bau, Abnahme) prüft der Runner: Ist `mattpocock-skills@mattpocock` installiert, und ist es genau der Commit aus `skills.json`? Wenn nicht, startet **kein** Lauf. Das Issue bekommt einmal je Ursache einen Kommentar mit Grund und Abhilfe, die Statusseite zeigt rot. Ein schon laufender Lauf läuft zu Ende. Sobald der Stand wieder stimmt, macht die Factory von selbst weiter.

Abhilfe in fast allen Fällen: `cd /opt/software-factory && sudo ./scripts/install-skills.sh`.

## Rückweg für die Umstellung selbst

Falls die Umstellung auf das Plugin zurückgenommen werden muss, nur ohne laufenden Bau: den Commit der Umstellung im Factory-Repo zurücknehmen (`git revert`, push), dann `/usr/local/bin/factory-rollout` (das Image hat danach wieder die eingebauten Skills) und `sudo ./setup.sh`. Auf dem Server das Plugin aus Anthropics Verzeichnis wieder installieren: `claude plugin install mattpocock-skills@claude-plugins-official`.
