# Einstellungen

Drei Stellen: `config.json` auf dem Server (Runner), `.factory/setup.json` im Projekt (wie gebaut und geprüft wird) und `factory-lead.env` auf dem Server (Wächter, optional). Geheimnisse stehen nur in `/etc/software-factory/secrets.env`.

## Server: `/etc/software-factory/config.json`

Der Runner liest die Datei bei jedem Durchgang neu, ein Neustart ist nicht nötig. Vorlage: [`factory.config.example.json`](../factory.config.example.json). Speicher- und Serverwerte: Empfohlene Werte folgen nach einer Messung.

| Feld | Standard | Bedeutung |
|---|---|---|
| `repos` | – | Angebundene Repos (`besitzer/repo`). Trägt `scripts/add-repo.sh` ein. |
| `label` | `factory` | Label, mit dem ein Issue an die Factory geht |
| `maxParallel` | `1` | Wie viele Agent-Läufe gleichzeitig (Prüfung, Bau, Abnahme), über alle Repos zusammen. Abo-Limits gelten für Factory und deine normale Claude-Nutzung zusammen. |
| `model` | `opus` | Modell für alle Agents |
| `workflow` | `pocock` | Handbuch unter `workflows/<name>/` |
| `pollSeconds` | `60` | Abstand der Durchgänge des Runners |
| `jobTimeoutMinutes` | `360` | Danach wird ein Lauf hart beendet und steht auf „Fehlgeschlagen“. Große Features brauchen im Bau mehrere Stunden; mit `containerCpus` dauern Läufe länger. Die Limit-Pause zählt nicht mit. |
| `hangMinutes` | `20` | Nach so vielen Minuten ohne Ausgabe und ohne Rechenlast gilt ein Lauf als Hänger und startet einmal neu (siehe [Funktionsweise](funktionsweise.md#hänger-und-neustart)). `0` = aus; dann endet auch ein am Nutzungslimit stehen gebliebener Lauf erst am Zeitlimit. |
| `containerMemory` | siehe Vorlage | Speicher je Agent-Container (`docker --memory`). Ein laufender Container lässt sich ohne Neustart anheben: `docker update --memory <wert> --memory-swap <wert> <container>`. Den Wert schlägt die Factory vor, siehe [Speicher-Vorschlag](#speicher-vorschlag-für-containermemory). |
| `containerCpus` | keine Grenze | Höchstens so viele CPU-Kerne je Agent-Container (`docker --cpus`, auch Kommazahlen). Ohne Grenze belegen parallele Tests alle Kerne; mit Grenze bleiben Kerne frei für Vorschau und Bedienung, Läufe dauern länger. |
| `maxReworks` | `2` | Wie oft die Abnahme zurück in den Bau geben darf. Danach landet der PR mit „Abnahme nicht bestanden“ beim Menschen. |
| `allowedUsers` | `[]` | Weitere GitHub-Nutzer, deren Antworten und Änderungswünsche die Factory annimmt. Dein eigener Login zählt immer. |
| `image` | `software-factory-job:latest` | Job-Image |
| `dataDir` | `/var/lib/software-factory` | Arbeitsordner, Protokolle, Zustand, Metriken |
| `project` | – | Kanban-Board (`owner`, `number`). Legt `scripts/add-repo.sh` an. |
| `anzeige` | kein Eintrag | Wo du den Stand siehst: `board` (Board mit Ticket-Karten und den Feldern Skill, Tätigkeit, Prüflauf, Seit), `statusseite` (nur die Statusseite, kein Board) oder `beides`. `setup.sh` fragt danach und richtet bei `statusseite` und `beides` die Statusseite ein. Ohne Eintrag: Board wie bisher mit Status und Schritt, falls `project` gesetzt ist. Zurück zum Stand ohne Details: `statusseite`. |
| `tests.slots` | `2` | Plätze für Testläufe im Container: Ein Vitest-Lauf braucht einen, ein Browser-Test alle (siehe [Funktionsweise](funktionsweise.md#ein-schloss-für-tests)). `1` = immer nur ein Testlauf zur Zeit, der erste Hebel bei Speicher-Abbrüchen. |
| `tests.maxMinutes` | `15` | Danach wird ein Testlauf beendet, damit ein hängender nur sich selbst kostet. Wartezeit zählt nicht mit. |
| `e2e.workers` | `2` | Browser je Browser-Test. Eine kleinere Angabe im Aufruf bleibt, eine größere wird gekürzt. |
| `preview.host` | Server-IP | Adresse der Vorschau ohne Domain (`http://<host>:4001`) |
| `preview.domain` | leer | Subdomain für HTTPS-Vorschauen (Zertifikat über Caddy und Let's Encrypt) |
| `preview.publicUrl` | leer | Eigene Adresse der ersten Vorschau, wenn ein Proxy davor sitzt (z. B. `tailscale serve` von 443 auf Port 4001). Steht im PR-Kommentar und kommt als `PREVIEW_PUBLIC_URL` in den Container, damit Links der App (etwa in Mails) dorthin zeigen. |
| `preview.password` | zufällig (`setup.sh`) | Passwort der Vorschau, Nutzer `factory` |
| `preview.max` | `1` | Gleichzeitige Vorschauen (Ports 4001, 4002, …) |
| `preview.memory` | `1500m` | Speicher je Vorschau-Container |

Neue Repos bindest du mit `scripts/add-repo.sh besitzer/repo` an; einen Neustart braucht es nicht.

### Speicher-Vorschlag für `containerMemory`

Alles zusammen (Agent-Container, Vorschau, System) muss in den RAM der Maschine passen. Deshalb gilt ein Höchstwert:

- **Deckel** = RAM − 3 GB (System, Docker, Runner, Chats der Projektleitung) − Speicher je Vorschau × `preview.max`, abgerundet auf ganze GB. RAM ist `MemTotal` aus `/proc/meminfo`, in einem Container (z. B. LXC) also dessen Grenze. Ohne `preview.memory` zählt der Standard 1,5 GB, ohne `preview.max` eine Vorschau, ohne `preview` gar nichts.

Vorgeschlagen wird in zwei Momenten, eingestellt nur nach deinem Ja:

- **Bei der Installation** schlägt `setup.sh` den Deckel als Startwert vor. Liegt er unter 8 GB, meldet es „Maschine zu klein“ mit der Fehlmenge und den zwei Hebeln (mehr RAM oder weniger Vorschau-Speicher) und schlägt trotzdem nur den Deckel vor. Gefragt wird nur, wenn die Einstellung in diesem Lauf neu entsteht und ein Terminal da ist (Enter oder „j“ übernimmt, „n“ lässt den Wert der Vorlage). Sonst kommt nur eine Hinweiszeile, nichts wird geändert.
- **Nach echten Bauten** zeigt `factory-measure` am Ende den Abschnitt „Speicher“ (in `--json` das Feld `memory`). Bedarf = höchste Speicherspitze (`anonPeakMB`) aller Läufe der zwei zuletzt fertigen Features (archivierte Features, nach ihrem letzten Lauf; Läufe ohne Messung zählen nicht) + 25 %, aufgerundet auf ganze GB. Liegt der Bedarf über dem Deckel: „Maschine zu klein für dieses Projekt“ mit Fehlmenge und Hebeln. Weicht er mindestens 1 GB vom eingestellten Wert ab, nach oben oder unten: Vorschlag. Sonst: „Speicher-Grenze passt“. Mit weniger als zwei gemessenen Features: „noch zu wenig Messdaten“. `--issue` und `--seit` ändern den Abschnitt nicht.

Die Retro nach dem Merge legt einen Vorschlag dem Menschen als Frage vor und setzt ihn erst nach dem Ja (vorher Sicherung der Einstellung). Rechenteil: [`scripts/memory-advice.ts`](../scripts/memory-advice.ts).

## Projekt: `.factory/setup.json`

Die Factory liest die Datei im Ziel-Repo in jedem Lauf. `/init` legt sie passend zum Stack an.

```json
{
  "install": "npm ci",
  "dev": "npm run dev -- -p $PORT",
  "preview": "npm run build && npm run start -- -p $PORT -H 0.0.0.0",
  "previewPort": 3000,
  "checks": {
    "lint": "npm run lint",
    "typecheck": "npx tsc --noEmit",
    "test": "npm test",
    "build": "npm run build"
  }
}
```

- `install`: Installation (Standard in der Vorschau: `npm ci`)
- `dev`: Dev-Server für Screenshots im Bau und zum Anschauen von Hand
- `preview`: Start der App im gebauten Stand, für die Vorschau und die Abnahme. Ohne Angabe: `npm run build && npm run start -- -p $PORT -H 0.0.0.0`.
- `previewPort` (optional): Port, auf dem die App in der Vorschau läuft, ganze Zahl von 1 bis 65535. Ohne Eintrag `3000`. Die App bekommt ihn als Umgebungsvariable `PORT`. Ein ungültiger Wert (Text, Kommazahl, außerhalb des Bereichs) startet für diesen Stand keine Vorschau; im Log steht `preview:bad-port` mit Feld und Wert. Die Vorschau-Adresse für Menschen ändert sich nicht.
- `checks`: Pflicht-Checks, die `factory-verify` ausführt. Ein Bau zählt nur, wenn alle grün sind.
- `retest` (optional): je Check-Name ein Befehl, der nur bestimmte Testdateien prüft, z. B. `"retest": { "test": "node scripts/retest.mjs vitest" }`. Damit gibt es den gezielten Lauf nach Rot ([Funktionsweise](funktionsweise.md#wenn-der-prüflauf-rot-ist)). Ohne Eintrag laufen volle Prüfläufe wie immer. Ein ungültiger Eintrag (kein Text, leer, kein Check mit diesem Namen) gibt eine Meldung, und nichts gilt als geprüft.
- `budgetMinutes` (optional): Zeitbudget, die Höchstdauer des vollen Prüflaufs in Minuten, eine Zahl größer 0 (Kommazahl erlaubt), z. B. `"budgetMinutes": 20`. Dauert ein grüner Prüflauf länger, steht das im Pull Request ([Funktionsweise](funktionsweise.md#zeitbudget)). Ohne Eintrag gibt es keinen Hinweis. Ein ungültiger Wert gibt eine Meldung, und nichts gilt als geprüft.
- `flaky` (optional): was mit wackligen Tests geschieht ([Funktionsweise](funktionsweise.md#wackler)); wirkt nur zusammen mit `retest`. `flaky.label` (Standard `bug`) ist das Label der gemeldeten Issues; ein Label der Factory selbst ist nicht erlaubt, sonst würde die Meldung einen Bau starten. `flaky.askFrom` (Standard `2`): ab so vielen verschiedenen Wacklern in einem Bau fragt die Factory dich, statt den Pull Request als grün weiterzugeben.

**Vertrag für `retest`.** Checks mit einem `retest`-Eintrag und die Wiederhol-Befehle selbst bekommen Umgebungsvariablen:

- `FACTORY_TEST_RESULTS`: leerer Ordner, in den der Befehl seine Testergebnisse als JUnit-XML schreibt (beliebig viele `.xml`-Dateien). Ist die Variable nicht gesetzt, soll sich im Projekt nichts ändern.
- `FACTORY_TEST_FILES` (nur Wiederhol-Befehle): Datei mit den zu prüfenden Testdateien, eine je Zeile, relativ zum Repo. Der Befehl übergeht Dateien, die nicht zu ihm gehören, und endet grün, wenn keine übrig bleibt.

Ein Test ist durch Datei und Namen bestimmt; passt die Datei nicht eindeutig, gilt er nie als Wackler. Die Datei steht im JUnit-XML als `file` oder `classname` des Testfalls (oder als Name der Suite) und muss genau zu einer Datei im Repo passen. Im Branch geänderte Testdateien erkennt die Factory am Namen (`….test.…`, `….spec.…`, `…_test.…`, `test_…`).

Braucht der Stack eine andere Laufzeit als Node oder Python, ergänzt `/init` eine `.factory/Dockerfile`, die auf dem Factory-Image aufbaut.

Projekt-eigene Schritte der Projektleitung (*PR fertig*, *Nach dem Merge*) stehen im Abschnitt „Schritte der Projektleitung“ der `CLAUDE.md` des Projekts. Der Wächter verweist darauf.

## Wächter: `/etc/software-factory/factory-lead.env`

Nur nötig, wenn du den Wächter nutzt ([Extras](extras.md)). Vorlage: [`extras/factory-lead/factory-lead.env.example`](../extras/factory-lead/factory-lead.env.example). Nach Änderungen: `systemctl restart factory-lead`.

| Variable | Standard | Bedeutung |
|---|---|---|
| `FACTORY_LEAD_REPO` | – (Pflicht) | Repo, das der Wächter beobachtet |
| `FACTORY_LEAD_PROJECT_DIR` | – (Pflicht) | Lokaler Klon des Projekts; dort starten die Chats |
| `FACTORY_LEAD_PROJECT_NAME` | Repo-Name | Name des Projekts in den Chat-Aufträgen |
| `FACTORY_LEAD_PREVIEW_URL` | leer | Adresse, unter der du die Vorschau erreichst. Leer: Link aus dem PR. |
| `FACTORY_LEAD_RETRO_CMD` | `/mattpocock-skills:retro` | Befehl für die Retro nach jedem Merge. Leer = keine Retro. |
| `FACTORY_LEAD_LIVE_UPDATE_DOC` | leer | Datei im Projekt mit der Update-Anleitung. Gesetzt: Nach dem Merge erinnert der Chat ans Einspielen und bleibt offen, bis der Mensch „Update eingespielt“ schreibt. Leer = aus. |
| `FACTORY_LEAD_IDLE_HOURS` | `6` | Ruhende Chats nach so vielen Stunden beenden (Verlauf bleibt). `0` = nie. |
| `FACTORY_LEAD_INTERVAL` | `60` | Sekunden zwischen zwei Prüfungen |
| `FACTORY_LEAD_STATE_DIR` | `/var/lib/factory-lead` | Zustand des Wächters |
| `FACTORY_DATA_DIR` | `/var/lib/software-factory` | Datenordner der Factory (wie `dataDir`) |
| `FACTORY_DIR` | `/opt/software-factory` | Pfad der Factory |
