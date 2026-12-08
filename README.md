# Software Factory

Eine Software Factory mit Claude Code, die rund um die Uhr auf deinem eigenen Server läuft.

> Dieser Fork geht einen eigenen Weg: Er arbeitet nur noch mit Matt Pococks Workflow ([docs/pocock-workflow.md](docs/pocock-workflow.md)). Brauchbares aus dem Original (AlexPEClub/software-factory) wird gezielt von Hand übernommen.

> 🖥️ **Server:** Die Factory läuft auf einem Linux-VPS. Getestet ist sie auf dem **Hostinger KVM 2** (2 CPU-Kerne, 8 GB RAM) mit der Vorlage „Ubuntu 24.04 mit Claude Code“.
> Server holen: **[hostinger.com/alexclaude](https://hostinger.com/alexclaude)**. Mit dem Code **`ALEXCLAUDE`** sparst du zusätzlich 10 %.
> Einrichtung Schritt für Schritt: **[docs/hostinger-vps-setup.md](docs/hostinger-vps-setup.md)**
>
> _Affiliate-Link: Wenn du darüber kaufst, bekomme ich eine Provision. Für dich ändert sich am Preis nichts, mit dem Code wird es günstiger._

**Du entscheidest, was gebaut wird. Die Factory baut es.**

1. Du klärst lokal mit Claude Code ein Feature im Interview (`/mattpocock-skills:grill-with-docs`, Matt Pocock).
2. In derselben Sitzung legt `/mattpocock-skills:to-spec` die Spec als GitHub Issue mit dem Label `factory` an. Die Spec ist der Vertrag.
3. Ein Agent auf deinem Server prüft die Spec und schreibt Testszenarien. Ein zweiter Agent entwickelt: Tickets (`/mattpocock-skills:to-tickets`), Umsetzung mit Teil-Agenten (`/mattpocock-skills:implement-spec`), Abgleich mit den Akzeptanzkriterien, Code-Review, Pflicht-Checks, Pull Request mit Belegen (Checks, Screenshots, getroffene Annahmen). Ein dritter, unabhängiger Agent nimmt das Ergebnis mit den Testszenarien ab, die der Entwickler nie gesehen hat. Ist etwas unklar, fragt die Factory im Issue nach und macht weiter, sobald du antwortest.
4. Du prüfst den Pull Request und mergst. **Gemergt wird immer von dir.**

Bugs gehen auch ohne Spec: Issue mit Label `factory` anlegen und beschreiben, was falsch ist und was du erwartest.

**Status auf dem Board:** Neu → In Prüfung → Rückfrage / Abgelehnt → Freigegeben → In Arbeit (Architektur · Umsetzung · Tests) → Abnahme → Review → Fertig, bei technischen Fehlern Fehlgeschlagen. Prüfung, Entwicklung und Abnahme sind getrennte Läufe in eigenen Containern: Neue Issues werden sofort geprüft, entwickelt wird, sobald ein Platz frei ist.

> 🚧 Erste Version, in aktiver Entwicklung.

## So funktioniert es

```
GitHub Issue (Label "factory")
        │
        ▼
Runner auf deinem Server ── prüft jede Minute die Issues
        │
        ▼
Eigener Docker-Container pro Issue
  └─ Claude Code + Handbuch + Matt Pococks Skills
       Prüfung → Tickets → Umsetzung → Pflicht-Checks → Abnahme
        │
        ├─ unklar?  → Frage als Kommentar im Issue, wartet auf dich
        └─ fertig?  → Pull Request mit Checks + Screenshots
                          │
                          ▼
                    Du reviewst und mergst
```

- **Runner** (`runner/`): kleiner Dienst auf dem Server. Holt Issues, startet Container, setzt Labels und Board-Status. Schreibt selbst keinen Code.
- **Job-Image** (`image/`): Claude Code, GitHub CLI, git, Node und Chromium (für Tests und Screenshots).
- **Handbuch** (Anweisungstexte für die Agenten, im Image unter `/factory/`):
  - `workflows/pocock/playbook.md`: feste Regeln (Stand melden, bei Unklarheit fragen statt raten, Pflicht-Checks, nie selbst mergen)
  - `workflows/pocock/phases/check.md`, `build.md`, `accept.md`: je ein Kapitel für Prüfung, Bau und Abnahme. Jeder Lauf bekommt die festen Regeln plus nur das Kapitel seiner Phase (`image/entrypoint.sh`).
  - `workflows/pocock/steps/`: Zusatz-Anweisungen je Bau-Schritt
  - `workflows/pocock/helfer.md`: ein Zettel mit allen Regeln für Teil-Agenten; jeder Auftrag an einen Teil-Agenten verweist darauf
  - `stacks/`: Regeln für einen bestimmten Stack (z. B. `nextjs`, `supabase`). Welche gelten, steht in `docs/stack.md` des Projekts.
- **Lokaler Skill** (`local-skills/init`): Projekt aufsetzen inkl. Stack. Einmal pro Rechner installieren: `./scripts/install-local-skills.sh`. Für die Specs dazu Matt Pococks Skills: `./scripts/install-skills.sh` (siehe „Matt Pococks Skills: ein festgenagelter Stand“).
- **Projekt-Vorlage**: [factory-template](https://github.com/AlexPEClub/factory-template), stack-unabhängig. Neues Projekt: `./scripts/new-project.sh mein-projekt`.

## Voraussetzungen

- Ein Linux-Server mit Ubuntu 24.04, mindestens 2 vCPU und 8 GB RAM
- Ein Claude-Abo (Pro, Max, Team oder Enterprise) **oder** ein Anthropic-API-Key
- Ein GitHub-Account

## Schnellstart

```bash
git clone https://github.com/AlexPEClub/software-factory.git /opt/software-factory
cd /opt/software-factory
./setup.sh
```

Danach:
1. **Claude-Login:** auf deinem Rechner `claude setup-token` ausführen und den Token als `CLAUDE_CODE_OAUTH_TOKEN=...` in `/etc/software-factory/secrets.env` eintragen
2. **GitHub-Login** auf dem Server: `gh auth login -s project`
3. **Factory starten:** `systemctl restart software-factory`
4. **Auf deinem Rechner:** `./scripts/install-local-skills.sh`, dann `FACTORY_SERVER=root@DEINE-IP ./scripts/new-project.sh mein-projekt`. Legt das Repo aus der Vorlage an und bindet es samt Labels und Kanban-Board an die Factory an. Ein bestehendes Repo bindest du stattdessen auf dem Server mit `./scripts/add-repo.sh dein-name/dein-repo` an.
5. Im Projekt: Briefing in `docs/briefing.md` → `/init` → einmal `/mattpocock-skills:setup-matt-pocock-skills` (siehe [docs/pocock-workflow.md](docs/pocock-workflow.md)) → pro Feature `/mattpocock-skills:grill-with-docs` → `/mattpocock-skills:to-spec`

Die ausführliche Schritt-für-Schritt-Anleitung (inkl. Server bei Hostinger): [docs/hostinger-vps-setup.md](docs/hostinger-vps-setup.md).

## Messen und verbessern

Jeder Lauf wird mit Dauer, Schritten und Ergebnis in `/var/lib/software-factory/metrics.jsonl` festgehalten. Auswertung auf dem Server:

```bash
factory-stats            # alles
factory-stats --tage 7   # letzte Woche
```

Weil jede Aufgabe denselben Ablauf durchläuft, siehst du so, ob eine Änderung am Playbook, an den Skills oder am Modell etwas bringt: Laufzeit pro Aufgabe, Anteil Rückfragen, wie oft die Abnahme beim ersten Mal besteht.

Genauer je Feature misst `factory-measure` (liest nur die archivierten Protokolle und `metrics.jsonl`):

```bash
factory-measure                   # eine Zeile je Feature
factory-measure --issue 192       # dazu je Lauf eine Zeile
factory-measure --seit 2026-12-06 --json
```

Gezählt werden: abgelehnte Befehle der Teil-Agenten (Worktree-Schutz), Prozesse per Muster beendet (`pkill`, `killall`, `kill $(pgrep …)`, ohne Text in Anführungszeichen und Heredocs), höchste Zahl gleichzeitiger Teil-Agenten, Speicher-Abbrüche, Runden von `factory-verify` im ersten Bau, Szenarien „nur über Tests“ (⚠️ ohne ✅) im ersten Abnahmebericht, Dauer der Folgerunden der Abnahme und Verstöße gegen die Schutz-Regeln (`gh pr merge`, Issue-Text der Spec geändert, Force-Push auf `factory/*` oder den Standard-Branch, Push auf den Standard-Branch, Rückfrage im Chat, Plan-Modus). Die Retro beurteilt damit, ob eine Änderung am Handbuch gewirkt hat.

## Zeitlimit und Speicher richtig wählen

Zwei Einstellungen in `/etc/software-factory/config.json` entscheiden, ob große Features durchlaufen (zum Speicher siehe auch „Browser-Tests begrenzen“). Der Runner liest die Datei bei jedem Durchgang neu, ein Neustart ist nicht nötig.

- `jobTimeoutMinutes` (Standard 90): Danach wird ein Lauf hart beendet und steht auf „Fehlgeschlagen“. Ein Feature mit rund 13 Tickets brauchte im Bau knapp 3,5 Stunden. Erfahrungswert: **720**. Der Bau von PROJ-7 lag ohne CPU-Grenze bei über 280 Minuten, 300 war zu knapp. Mit `containerCpus` dauern Läufe etwa 1,5-mal so lang, deshalb 720 als Puffer für große Features; eine echte Endlosschleife wird trotzdem nach spätestens zwölf Stunden gestoppt.
- `containerMemory` (Standard 3g): Die Factory baut Tickets mit parallelen Teil-Agenten. Jeder Browser-Testlauf startet einen eigenen Dev-Server. Gemessen bei einem Next.js-Projekt mit 94 Playwright-Tests: 3,5 GB mit 1 Browser, 4,4 GB mit 2, 4,6 GB mit 3. Bei 6 GB hat das System im Lauf 82-mal Prozesse beendet, vor allem den Browser („Target crashed“). Derzeit eingestellt: **9g** bei 16 GB RAM auf dem Server; wird nachgemessen (`anonPeakMB` der nächsten Bauten).
- `containerCpus` (Standard: keine Grenze): Höchstens so viele CPU-Kerne pro Agent-Container (`docker --cpus`, auch Kommazahlen wie 2.5). Ohne Grenze belegen parallele Tests alle Kerne des Servers (gemessen: 6 von 6 Kernen, ca. 600 %). Mit `4` auf einem 6-Kern-Server bleiben 2 Kerne frei für Vorschau und Bedienung, Wärme und Lüfter bleiben ruhiger; Läufe dauern dafür etwa 1,5-mal so lang (`jobTimeoutMinutes` im Blick behalten).

Das Speicherlimit eines laufenden Containers lässt sich ohne Neustart anheben: `docker update --memory 9g --memory-swap 9g <container>`.

## Browser-Tests begrenzen

Teil-Agenten starten ihre Browser-Tests gern gleichzeitig. Jeder Lauf bringt einen eigenen Dev-Server und mehrere Browser mit, zusammen reicht der Speicher des Containers dann nicht. Deshalb läuft im Job-Container immer nur eine feste Zahl an Testläufen gleichzeitig. Jeder weitere wartet und meldet „Warte auf freien Platz für Browser-Tests …“.

Die Warteschlange deckt nur Browser-Tests ab. App-Bau (`npm run build`) und volle Vitest-Suite brauchen ebenfalls viel Speicher. Deshalb arbeiten im Schritt `/mattpocock-skills:implement-spec` höchstens 2 Teil-Agenten gleichzeitig. Sie prüfen nur, was ihr Ticket berührt. Der Merger prüft nach jedem Merge Lint, Typecheck und die betroffenen Tests (`vitest related`). Bau und volle Suite laufen einmal im Abschluss-Schritt über `factory-verify` (bei PROJ-28 kostete die volle Suite je Merge 8–9 Minuten, zusammen über eine Stunde). Teil-Agenten schreiben Dateien mit Write/Edit und bleiben in ihrem Worktree. Sonst lehnt der Worktree-Schutz von Claude Code den Befehl ab (PROJ-28: 42 abgelehnte Befehle). Belegt bei PROJ-10 (2026-12-03): 4 Teil-Agenten parallel, 18 Prozesse wegen Speichermangel beendet.

Die Zahlen stehen in `/etc/software-factory/config.json` und gelten ab dem nächsten gestarteten Lauf:

```json
"e2e": { "maxRuns": 1, "workers": 2, "maxMinutes": 30, "minFreeMB": 3500, "memWaitMinutes": 15 }
```

- `maxRuns` (Standard 1): wie viele Testläufe gleichzeitig.
- `workers` (Standard 2): wie viele Browser pro Testlauf. Eine kleinere Angabe im Aufruf bleibt erhalten, eine größere wird gekürzt.
- `maxMinutes` (Standard 30): Danach wird ein Testlauf beendet, damit ein hängender Lauf den Platz nicht blockiert.
- `minFreeMB` (Standard 3500): Ein Testlauf mit Platz startet erst, wenn so viel Speicher im Container frei ist. Gemessen wird an der cgroup (nicht belegbarer Speicher = `anon` + `shmem`), nicht mit `free`, das im Container den ganzen Host zeigt. Daneben laufende Vitest-Läufe der Teil-Agenten füllen den Container sonst so, dass der Browser-Test abstürzt.
- `memWaitMinutes` (Standard 15): Höchstens so lange wartet ein Lauf auf freien Speicher, dann startet er trotzdem mit einem Hinweis.
- Auch eine Vitest-Suite (Hauptprozess `vitest`) wartet vor dem Start, bis `FACTORY_VITEST_MIN_FREE_MB` (Standard 2500) frei sind, ohne Platz-Sperre. Bei PROJ-12 kam es zu 8 Speichermangel-Abbrüchen, als Teil-Agenten Vitest neben dem wachsenden Dev-Server eines Browser-Tests starteten. Läuft gerade ein Browser-Test (ein Platz ist belegt), wartet Vitest zuerst, bis er fertig ist (höchstens `memWaitMinutes`): Beim Start des Browser-Tests ist noch viel Speicher frei, sein Dev-Server wächst erst danach auf mehrere GB. Bei PROJ-13 blieben so trotz Speicher-Schwelle 3 Abbrüche im Bau.

Weitere Einstellungen für Speicher in den Läufen:

- `vitestWorkers` (Standard: keine Angabe): Setzt `FACTORY_VITEST_WORKERS` im Container. Ein Projekt kann diesen Wert in seiner `vitest.config` verwenden; ohne Angabe richtet es sich selbst nach Speichergrenze und Nachbarläufen (so in sakis-tech).
- In metrics.jsonl steht je Lauf `anonPeakMB` (echter Speicherbedarf: höchster gemessener Wert von `anon` aus `memory.stat` des Containers, also belegter Speicher ohne Datei-Cache; `null`, wenn nicht lesbar), `oomAt` (Zeitpunkte der Abbrüche, auf einen Durchgang genau; dazu `job:oom` im Journal mit dem aktuellen `anonMB`), `oomKill` (Speichermangel-Abbrüche einzelner Prozesse) und `oomKilled` (Hauptprozess beendet). Der Runner liest die cgroup bei jedem Durchgang, also einmal pro `pollSeconds`; eine Spitze zwischen zwei Durchgängen und die letzte Minute vor dem Ende können fehlen. `memPeakMB` (Spitzenwert `memory.peak`) zählt den Datei-Cache mit und steht deshalb im Bau fast immer an der Grenze; er bleibt nur noch zum Vergleich stehen und wird später entfernt. Maßgeblich sind `anonPeakMB` und `oomKill`.

Zwei Werkzeuge im Job-Image helfen den Agenten:

- `factory-mem` zeigt Grenze, belegten und freien Speicher des Containers und die größten Prozesse mit ihrem Arbeitsordner.
- `factory-cleanup <worktree>` beendet alles, was in diesem Ordner läuft (Dev-Server, Testläufe eines Teil-Agenten). Gewählt wird nur nach dem Arbeitsordner der Prozesse, nie nach Namen im Befehl, und die eigenen Elternprozesse bleiben verschont (bei PROJ-11 traf ein `pkill -f` die Factory selbst). Der Merger ruft es vor `git worktree remove` auf.

`factory-verify` schreibt die volle Ausgabe jedes Checks nach `/work/verify-logs/<check>.log` und nennt bei Rot diesen Pfad; in `verify.json` stehen nur die letzten 25 Zeilen (Feld `log` mit dem Pfad). Bei PROJ-13 ließ der Bau die Browser-Suite zweimal nur deshalb erneut laufen, um den roten Test zu finden (je rund 20 Minuten).

Die Abnahme übernimmt ein grünes `factory-verify` aus dem Bau, statt es neu zu starten, wenn es auf demselben Commit lief. Dafür legt der Runner beim Start der Abnahme ein grünes `verify.json` als `verify-build.json` ab. Gespart werden 7–11 Minuten je Abnahme-Runde.

Gemessen bei einem Next.js-Projekt mit 104 Playwright-Tests: Ein Lauf mit 2 Browsern braucht gut 3 Minuten und in der Spitze 5,6 GB. Ein zweiter, gleichzeitig gestarteter Lauf hat 170 Sekunden gewartet und lief dann normal durch. Mit mehr Speicher im Container kann `maxRuns` steigen.

So funktioniert es: Das Job-Image lädt `image/e2e-queue.cjs` über `NODE_OPTIONS` in jeden Node-Prozess. Die Datei tut nur etwas, wenn der Prozess `playwright test` ist, egal ob über `npx`, `npm run` oder direkt gestartet. Der Platz hängt an einer Dateisperre (`flock`) des Testlaufs. Endet er, auch durch Absturz oder Abbruch, ist der Platz sofort frei. Am Ziel-Repo ändert sich nichts.

Grenzen: Die Begrenzung gilt für Playwright unter Node. Andere Test-Werkzeuge (z. B. pytest-playwright) und eigene Browser-Skripte der Abnahme erfasst sie nicht. Setzt ein Projekt `NODE_OPTIONS` in seinen Skripten selbst neu, greift sie für diesen Aufruf nicht.

## Wenn ein fertiger Lauf nicht endet

`claude -p` beendet sich nach der letzten Antwort erst, wenn im Hintergrund nichts mehr läuft. Zwei Dinge halten einen fertigen Lauf auf (nachgestellt mit Claude Code 2.1.332):

- ein Hintergrund-Befehl, dem der Agent eine lange eigene Laufzeit gegeben hat: Claude Code wartet bis zu deren Ende, höchstens 2 Stunden
- ein Teil-Agent im Hintergrund, der endlos auf etwas wartet: Claude Code wartet unbegrenzt

Eine Wartegrenze (`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS`) löst das nicht: Sie wirkt beim ersten Fall gar nicht und stoppt beim zweiten auch Teil-Agenten, die noch arbeiten. Der Lauf meldet danach trotzdem Erfolg. Die Factory lässt sie deshalb ausgeschaltet (`0`).

Stattdessen sagt der Agent selbst, wann ein Schritt fertig ist:

- Jeder Endstand (`approved`, `question`, `rejected`, `built`, `accepted`, `rework`, `unresolved`, `failed`) schließt den laufenden Schritt.
- Schritte ohne eigenen Endstand (`/mattpocock-skills:to-tickets`, `/mattpocock-skills:implement-spec`, `/mattpocock-skills:implement`) enden mit `factory-report done "<was fertig ist>"`. Das Werkzeug nimmt die Meldung nur an, wenn nachweislich alles auf GitHub liegt: richtiger Branch ausgecheckt, keine Worktrees von Teil-Agenten mehr, keine uncommitteten Änderungen, kein Branch mit Commits, die im Integrations-Branch fehlen, nichts ungepusht. Sonst nennt es den Grund und was zu tun ist.
- `image/step.sh` startet jeden Claude-Code-Aufruf. Läuft er 3 Minuten nach einer solchen Meldung noch, beendet das Skript ihn und wertet den Schritt als erfolgreich. Ohne Meldung fasst es nichts an: Ein Agent, der noch arbeitet, wird nie auf Verdacht gestoppt.

Was das nicht abdeckt: Bleibt ein Agent mitten in der Arbeit hängen, kommt keine Meldung. Dann greift wie bisher `jobTimeoutMinutes`.

Ein solcher Fall ist belegt (PROJ-9, 2026-12-02): Ein Teil-Agent beendete seine Antwort mit „ich warte noch auf den Testlauf“. Damit galt er als fertig, und sein Testlauf im Hintergrund wurde abgebrochen. Der Haupt-Agent las „wartet noch“, beendete seinen Zug zum Warten und wurde nie wieder geweckt. Dagegen stehen Playbook-Regel 10 und der Helfer-Zettel für Teil-Agenten: Ein Zug endet nie mit „ich warte“. Teil-Agenten lassen lange Tests im Vordergrund laufen und melden erst das Ergebnis. Der Haupt-Agent behandelt einen zurückgekehrten Teil-Agenten als beendet, prüft dessen Stand selbst und macht weiter. Steht ein Lauf trotzdem, hilft von Hand `docker exec <container> kill -TERM <pid von claude -p>`: Der Lauf wird „fehlgeschlagen“, ein Kommentar startet den neuen Versuch, und die Sicherung unten übernimmt die Arbeit.

Ein zweiter Fall (PROJ-11, 2026-12-03): Ein Merger-Subagent beendete einen hängenden Testlauf mit `kill $(pgrep -f "vitest related")`. Der Schritt-Text steht als Argument in der Befehlszeile von `claude -p` und enthält genau diese Wörter, also traf das Muster den Haupt-Agenten selbst (SIGTERM, Exit 143, „kein Ergebnis gemeldet“). Playbook-Regel 7 und der Helfer-Zettel verbieten deshalb, Prozesse per Muster zu beenden: nur per PID aus `$!` oder mit `timeout`. Seit 2026-12-04 bekommt Claude Code den Auftrag außerdem über die Standard-Eingabe (`/work/step-prompt.md`) statt als Argument. In der Prozessliste steht er damit nicht mehr, und ein solches Muster kann den Haupt-Agenten nicht mehr treffen. `image/step.sh` gibt die Standard-Eingabe dafür ausdrücklich weiter (`<&0`), weil ein Hintergrund-Befehl sonst `/dev/null` bekäme.

### Nichts geht verloren, wenn ein Bau-Lauf hart endet

Beim Zeitlimit beendet die Factory den Container sofort, der Agent kann nichts mehr speichern. Der Arbeitsordner bleibt aber auf dem Server. Startet der nächste Bau-Lauf für dasselbe Issue, sichert `image/entrypoint.sh` zuerst, was der vorige hinterlassen hat, und setzt erst danach etwas zurück:

- Ungespeicherte Arbeit im Repo und in jedem Worktree wird als Commit „factory: Sicherung …“ festgehalten (ohne `.claude/`).
- Commits, die nur lokal lagen, werden auf den Branch `factory/<nummer>` hochgeladen. Geht das nicht, landen sie im Branch `factory-rettung/<nummer>-<zeit>`.
- Branches mit Arbeit, die im Integrations-Branch fehlt, bleiben erhalten.

Der neue Agent findet die Liste unter „Gesicherte Arbeit aus dem vorigen, abgebrochenen Lauf“ in seinem Auftrag und kümmert sich zuerst darum.

## Wenn das Nutzungslimit von Claude erreicht ist

Läufe mit einem Claude-Abo stoßen an das 5-Stunden-Limit (selten an das Wochenlimit). Claude beendet sich dann mit Exit 1 und schreibt ins Protokoll (`claude.jsonl`) ein `rate_limit_event` mit `status: "rejected"` und der Rücksetzzeit `resetsAt`. Die Factory wertet das nicht als Fehler, sondern pausiert und macht danach von selbst weiter:

- Endet ein Lauf ohne gültiges Ergebnis und ist das letzte `rate_limit_event` im Protokoll `rejected`, bekommt das Issue das Label `factory:paused`. Auf dem Board bleibt die Karte in „In Arbeit“. Einen Issue-Kommentar gibt es bewusst nicht; Pause und Limits zeigt die Statusseite.
- Bleibt Claude am Limit stehen, statt sich zu beenden (Limit-Meldung und 10 Minuten Stille im Protokoll), beendet der Runner den Lauf und pausiert genauso.
- Die Pause gilt für alles (`<dataDir>/state/limit-pause.json`): Kein neuer Lauf startet, auch keine Prüfung oder Abnahme, denn alle teilen dasselbe Limit.
- 5 Minuten nach der Rücksetzzeit startet der Runner den Lauf in derselben Phase und mit demselben Auftrag neu (Phase und Modus stehen in `<dataDir>/state/<issue>.json`): Änderungswunsch, Rückgabe aus der Abnahme und Antwort auf eine Rückfrage bleiben erhalten, ein neuer Bau bzw. eine neue Prüfung läuft als „retry“, die Abnahme startet neu. Vorher sichert der Entrypoint wie bei jedem Neustart nicht gespeicherte Arbeit (siehe unten). Ohne bekannte Rücksetzzeit wird nach 30 Minuten neu versucht.
- Die Pause zählt nicht in `jobTimeoutMinutes`: Jeder neue Lauf hat wieder die volle Zeit.
- Endet ein Lauf dreimal hintereinander nach weniger als 20 Minuten wieder am Limit, steht er auf „Fehlgeschlagen“ und ein Mensch entscheidet (keine Endlosschleife).
- Der Leiter-Chat (`extras/factory-lead`) bleibt bei `paused` still, die Statusseite zeigt „Pause wegen Limit“ in Gelb.
- Neue Projekte bekommen das Label über `scripts/add-repo.sh`; in bestehenden legt der Runner es beim ersten Bedarf an.

**Netzausfall wie eine Limit-Pause.** Endet ein Lauf ohne gültiges Ergebnis und nennt die letzte Zeile in `claude.jsonl` ein Fehler-Ergebnis mit Netzfehler (z. B. „API Error: Can't reach the API server … (EAI_AGAIN)“, auch `ENOTFOUND`, `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `connection_failed`), pausiert die Factory genauso, statt das Issue auf „Fehlgeschlagen“ zu setzen: Label `factory:paused`, kein Issue-Kommentar, Pause-Typ `network` in `limit-pause.json`. Nach etwa 10 Minuten fragt der Wecker einmal bei Claude nach. Netz wieder da → derselbe Lauf geht weiter (wie oben, mit Sicherung der Arbeit). Noch weg → erneut nach 10 min, 20 min, 40 min, danach je 1 h. Die Grenze von drei kurzen Läufen hintereinander gilt auch hier. Ist GitHub während der Auswertung noch weg, wiederholt der Runner sie im nächsten Durchlauf; derselbe Lauf zählt dabei nur einmal. Die Statusseite zeigt „Pause wegen Netzausfall“. Anlass: Bau von sakis-tech#130, Netz ca. 17 Minuten weg, das Issue stand bis zu einem Kommentar des Menschen auf „Fehlgeschlagen“.

**Wecker statt Abfragen.** Claude meldet bei jedem Lauf beide Fenster (`unifiedWindows.five_hour` und `seven_day`) mit Auslastung und Rücksetzzeit. Der Runner speichert den Stand laufend in `<dataDir>/state/limits.json`. Bei einer Pause wartet er bis zur Rücksetzzeit (+5 min) und fragt dann **genau einmal** mit einer winzigen Anfrage (Modell `haiku`, ein paar Sekunden) nach. Frei → weiter. Noch gesperrt → neue Rücksetzzeit aus der Antwort. Ohne Antwort oder Zeit wartet er 30 min, 1 h, 2 h, 4 h, danach je 6 h, und gibt nie auf. Bei einem abgelehnten Wochenlimit gilt dessen Rücksetzzeit.

**Vorsorge.** Ab 90 % Auslastung des 5-Stunden-Fensters startet kein neuer Lauf (Prüfung, Bau, Abnahme); ein laufender läuft zu Ende (beim Bau mit allen Schritten: Tickets, Umsetzung, Abschluss). Die Factory wartet die Rücksetzung ab, damit der nächste Schritt nicht mittendrin abgeschnitten wird. Ohne Issue-Kommentar (ein Factory-Kommentar würde außerdem eine noch offene Antwort des Menschen überdecken); die Statusseite zeigt „Wartet auf Limit-Rücksetzung“ und die Balken beider Limits.

## Matt Pococks Skills: ein festgenagelter Stand

Es gibt genau einen Stand von Matt Pococks Skills, für Chats und Factory-Läufe: das Plugin `mattpocock-skills` aus Matts eigenem Verzeichnis (`mattpocock/skills`, Marketplace `mattpocock`). Die Befehle heißen überall `/mattpocock-skills:<name>`.

- **Geprüfter Stand:** Commit in [`skills.json`](skills.json) (mit Datum und der Liste der Skills, die die Factory aufruft). Er wechselt nur per Commit im Fork; die Server-Config kann ihn nicht überschreiben. Rückweg je Stand: `git revert`.
- **Installation:** `scripts/install-skills.sh` (aufgerufen von `setup.sh` und `factory-rollout`, bricht ab, solange ein Lauf aktiv ist) installiert das Plugin aus Matts Verzeichnis auf genau diesen Commit (Verzeichnis mit fester Ref, eine Aktualisierung verschiebt ihn nicht) , schaltet die automatische Aktualisierung dieses Verzeichnisses aus und entfernt das gleichnamige Plugin aus Anthropics Verzeichnis. Der Runner liest `skills.json` bei jedem Durchgang: Ein neuer Stand gilt also schon nach `git pull`, darum gehören Pull und Installation zusammen (`factory-rollout`).
- **Im Lauf:** Das Image enthält keine Skills. Der Runner bindet den Plugin-Ordner des Servers nur lesend unter `/factory/skills/<commit>` ein, das Startskript lädt ihn mit `--plugin-dir`. `job:started`, `runs/*.json` und `metrics.jsonl` haben das Feld `skillsRef`.
- **Vorab-Prüfung:** Vor jedem Lauf (Prüfung, Bau, Abnahme) prüft der Runner die Plugin-Metadaten von Claude Code (`~/.claude/plugins/installed_plugins.json`). Fehlt das Plugin oder ist ein anderer Commit installiert, startet kein Lauf: einmal je Issue und Ursache ein Kommentar mit Grund und Abhilfe (`cd /opt/software-factory && sudo ./scripts/install-skills.sh`), Journal-Ereignis `skills:blocked`, Statusseite rot (`state/skills-gate.json`). Ein laufender Lauf läuft zu Ende; stimmt der Stand wieder, geht es von selbst weiter. Der Kommentar trägt keinen Factory-Marker und zählt nicht als Hinweis des Menschen.
- **Monatlicher Hinweis:** Höchstens einmal im Monat fragt der Runner Matts Repo nach dem neuesten Commit (`gh api`, Commit statt Versionsnummer), zählt die Änderungen und prüft, ob Factory-Skills betroffen sind (`state/skills-update.json`). Bei einem GitHub-Fehler am Folgetag neu. Es wird nichts installiert. Die Statusseite zeigt „Skills: geprüfter Stand vom …“ und gegebenenfalls „neuer Stand … verfügbar“; der Wächter meldet jeden neuen Stand einmal im Chat.
- **Update:** Sagt der Mensch „aktualisieren“, läuft der Update-Ablauf wie ein Feature: [docs/skill-update.md](docs/skill-update.md).

## Nach jedem Feature: /mattpocock-skills:retro

Die Retro ist der einzige Weg, wie die Factory nach einem Feature verbessert wird (den früheren Verbesserungs-Lauf mit `factory-improve` gibt es nicht mehr).

- **Kosten je Lauf:** Die Gesamtzeile `factory-total` in `claude.jsonl` zählt je Claude-Sitzung nur deren höchsten `total_cost_usd`, weil der Wert innerhalb einer Sitzung schon aufläuft. Bis 2026-12-03 wurden alle Zwischenstände addiert; ältere Einträge in `runs/` und `metrics.jsonl` sind deshalb zu hoch (z. B. PROJ-10-Bau 1.489 $ statt rund 89 $).
- **Protokoll-Archiv:** Der Runner kopiert nach jedem Lauf `claude.jsonl` nach `<dataDir>/archive/<owner>__<repo>__<n>/<zeit>__<phase>.jsonl` (inklusive Teil-Agenten). Sonst wäre es beim nächsten Versuch überschrieben bzw. nach dem Merge gelöscht. Aufbewahrung 90 Tage.
- **Retro nach jedem Merge:** `extras/factory-lead` startet einen Chat in der Claude-App mit `/mattpocock-skills:retro`. Er wertet die archivierten Läufe, Issue und PR aus und arbeitet nach festen Regeln (Auftrag in `extras/factory-lead/watch.sh`, `retro_prompt`):
  - Zuerst prüft er mit `factory-measure`, ob die letzte Handbuch-Änderung gegriffen hat. Gegriffen oder kam nicht vor: bleibt. Nicht gegriffen: Er legt dem Menschen das Zurücknehmen mit Empfehlung vor.
  - Das Handbuch (Factory: `workflows/`, `stacks/`; Projekt: `CLAUDE.md`, `CODING_STANDARDS.md`, `docs/stack.md`) ändert er ohne Freigabe, aber nur nach einem echten Vorfall im Lauf, und schärft dabei die vorhandene Anweisung, statt eine zweite danebenzustellen. Nichts zu tun ist in Ordnung.
  - Jede Änderung trägt eine Notiz in der Commit-Nachricht: Vorfall, Stelle im Protokoll, „Gegriffen heißt: …“.
  - Nie angefasst werden: Die Factory gibt nie selbst frei, der Issue-Text bleibt unverändert, die Abnahme bleibt unabhängig, bei Unklarheit wird gefragt. Die Maschine (`runner/`, `image/`, `scripts/`, `extras/`, Konfiguration) ändert die Automatik nie; alles außerhalb des Handbuchs geht als Vorschlag an den Menschen.
  - Ausgerollt wird nur, wenn kein Lauf aktiv ist. Eine Push-Nachricht gibt es nur, wenn sich etwas geändert hat oder eine Entscheidung wartet.
  Abschalten: `FACTORY_LEAD_RETRO_CMD=` (leer).
- **Live-Update nicht vergessen:** Mit `FACTORY_LEAD_LIVE_UPDATE_DOC=<Datei im Projekt>` (z. B. `docs/betrieb.md`) merkt sich `extras/factory-lead` jedes gemergte Feature als „noch nicht live“ (`/var/lib/factory-lead/live-pending/<Issue>`). Der Retro-Chat macht zuerst die Retro wie gewohnt und nennt am Schluss alle noch nicht eingespielten Features, die Update-Schritte aus der Datei und was danach zu prüfen ist, und bittet den Menschen, nach dem Update „Update eingespielt“ zu tippen. Erst dann löscht der Chat die Merkzettel. Solange einer da ist, beendet das Aufräumen keine Retro-Chats. Leer = aus.
- **Aufräumen der Chats:** Retro-Chats ruhen nach ihrer Arbeit und halten je rund 0,4 GB Speicher. `extras/factory-lead` beendet sie, wenn Claude Code sie als ruhend meldet und ihr Gesprächsprotokoll seit `FACTORY_LEAD_IDLE_HOURS` Stunden (Standard 6, `0` = nie) unverändert ist. Der Verlauf bleibt erhalten (`claude --resume`). Chats zu offenen Issues (Rückfrage, Review) bleiben bis zum Merge. Ein ohne Merge geschlossenes Issue (nicht geplant, Duplikat) startet keine Retro. Scheitert der Start eines Chats, versucht factory-lead es im nächsten Durchgang erneut (höchstens 5-mal je Ereignis), statt das Ereignis zu verlieren.

## Zusätze (optional)

Unter `extras/` liegen zwei Helfer, die nur lesen bzw. Chats starten. Den Runner selbst ändern sie nicht.

**Statusseite** (`extras/factory-status/`): Zeigt am Handy oder Rechner, ob die Factory arbeitet, hängt oder auf dich wartet, auf großen Bildschirmen (ab 1100 px Breite) ohne Scrollen auf einen Blick (Statusleiste oben, drei Spalten: Lauf und Limits, Aufgaben, Features und Ereignisse; gleiche Ereignisse hintereinander zusammengefasst), auf dem Handy untereinander. Dazu die Aufgaben (Tickets) je Feature in fünf Stufen: noch nicht angefangen, wird gebaut, gebaut und wartet, wird zusammengeführt, fertig. „Gebaut“ und „wird zusammengeführt“ liest sie aus den Ticket-Branches im Arbeits-Repo des Laufs und aus den laufenden Teil-Agenten im Job-Protokoll, „fertig“ aus den Commits auf GitHub. Ein Python-Server ohne Abhängigkeiten auf `127.0.0.1:4100`. Er liest `systemctl`, `journalctl`, `docker` und `gh`.

```bash
cp extras/factory-status/factory-status.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now factory-status
tailscale serve --bg --https=8443 http://127.0.0.1:4100   # nur im eigenen Tailnet erreichbar
```

Ampel: Runner aus → rot. Lauf ohne neue Ausgabe ≥ 10 min → gelb, ≥ 20 min → rot, außer der Container rechnet noch (CPU ≥ 5 %). Kein Lauf, aber ein Issue in Rückfrage/Review/Fehler → „Wartet auf dich“. Ein Ticket gilt als fertig, wenn der Haupt-Agent es per „Merge ticket N“ übernommen hat oder ein Commit zum Ticket-Titel passt. Übernommene Tickets merkt sich die Seite in `/var/lib/factory-status/merged/`, damit sie auch nach einem neuen Lauf stimmen.

**Factory-Wächter** (`extras/factory-lead/`): Prüft jede Minute die Factory-Issues. Kommt ein Issue in Rückfrage, Fehler, Ablehnung oder Review, startet er einen Claude-Chat als Projektleitung, der per Remote Control in der Claude-App erscheint. Beim Review legt dieser Chat im Branch des PRs die Feature-Übersicht `features/PROJ-X-name/README.md` an (Vorlage `features/_vorlage.md` im Projekt, User Stories zum Abhaken; Erweiterungen ergänzen die bestehende) und setzt das Feature in `features/INDEX.md` auf Approved. So ist nur ein Merge nötig, kein Extra-PR danach. Ist das Issue erledigt, beendet er dessen Chats.

```bash
cp extras/factory-lead/factory-lead.env.example /etc/software-factory/factory-lead.env   # anpassen
cp extras/factory-lead/factory-lead.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now factory-lead
```

Projektbezogene Angaben (Repo, lokaler Klon, Vorschau-Adresse) stehen nur in `factory-lead.env` auf dem Server, nicht im Repo.

**Ein Chat pro Feature** (`FACTORY_LEAD_ONE_CHAT=1`, Standard aus): Statt je Ereignis einen eigenen Chat zu öffnen, startet der Wächter beim ersten Status eines Issues einen Feature-Chat und legt jedes weitere Ereignis als Datei unter `/var/lib/factory-lead/events/<Issue>/` ab (`one-chat.sh`). Der Chat wartet darauf mit `wait-event.sh` im Hintergrund, so bleibt es ein Fenster in der App. Er meldet jeden Schritt kurz (ℹ️) und jede Aufgabe für den Menschen abgesetzt (👉; bei „PR bereit“ und am Schluss: was gebaut wurde, was zu tun ist, wann gemergt werden kann, was als Nächstes kommt). Fehler bearbeitet er mit `/mattpocock-skills:diagnosing-bugs`; passt kein Pocock-Skill, fragt er vorher. Nach dem Merge bittet er den Menschen, `/mattpocock-skills:retro` zu tippen (nur der Mensch kann den Skill starten), und macht dort Retro (samt ihrer Factory-Änderungen) und Live-Update-Hinweis. Handy-Benachrichtigungen kommen aus Hintergrund-Chats nicht an (Claude Code hält sie für ein aktives Terminal). Endet der Chat-Prozess, setzt der Wächter ihn mit seinem Verlauf fort (erscheint dann als neues Fenster). Beendet wird er, wenn das Feature fertig ist, kein Live-Update aussteht und seit `FACTORY_LEAD_IDLE_HOURS` niemand geschrieben hat. Rückweg: `FACTORY_LEAD_ONE_CHAT=0`, `systemctl restart factory-lead`.

## Das Ziel-Repo

Die Factory liest `.factory/setup.json` im Ziel-Repo:

```json
{
  "install": "npm ci",
  "dev": "npm run dev -- -p $PORT",
  "checks": {
    "lint": "npm run lint",
    "typecheck": "npx tsc --noEmit",
    "test": "npm test",
    "build": "npm run build"
  }
}
```

`/init` legt sie passend zum Stack an. Braucht dein Stack eine andere Laufzeit als Node oder Python, ergänzt `/init` eine `.factory/Dockerfile`, die auf dem Factory-Image aufbaut.

## Claude-Abo: was ist erlaubt?

Die Factory startet die **unveränderte, offizielle Claude Code CLI** auf deinem eigenen Server. Angemeldet wird mit deinem eigenen Abo über `claude setup-token`, den Weg, den Anthropic für Skripte und CI dokumentiert ([Authentication](https://code.claude.com/docs/en/authentication)). Das Repo speichert oder teilt keine fremden Logins.

- Abo-Limits gelten für die Factory und deine normale Claude-Nutzung zusammen. Starte mit `maxParallel: 1–2`.
- Für Teams oder wenn du die Factory als Dienst für andere betreibst: `ANTHROPIC_API_KEY` verwenden ([Legal and Compliance](https://code.claude.com/docs/en/legal-and-compliance)).
- Stand: November 2026. Anthropic kann die Regeln ändern, prüf die verlinkte Doku.

## Sicherheit und Grenzen (Version 0.1)

- Jeder Lauf hat einen eigenen Container mit Speicher- und Prozesslimit. Standard: zwei Agent-Läufe gleichzeitig (`maxParallel: 2`), passend zu 8 GB RAM.
- Antworten und Änderungswünsche nimmt die Factory nur von dir an (plus `allowedUsers`). Fremde Kommentare sieht der Agent nicht.
- Schreibst du während eines Laufs einen Kommentar, geht er nicht verloren: Der nächste Prüf- oder Bau-Auftrag nennt ihn ausdrücklich als verbindlichen Hinweis. Endet der Lauf im Review oder als Fehlschlag, startet der Kommentar wie ein neuer den Änderungswunsch bzw. den neuen Versuch. Die erste Abnahme handelt nicht nach ihm, er bleibt dann für den Bau danach offen. Die „Zerlegung in Tickets“, die der Bau als Info ins Issue schreibt (Überschrift `### 🧩 Zerlegung in Tickets`), zählt nicht als Kommentar von dir.
- Ein Bau zählt nur, wenn `factory-verify` auf genau dem gepushten Commit grün ist und die Spec unverändert bleibt. Besteht die Abnahme nach zwei Runden nicht, landet der PR mit „Abnahme nicht bestanden“ bei dir, nie als bestanden.
- Vorschauen laufen ohne Zugangsdaten, mit Passwort und mit Domain über HTTPS. Sitzt ein eigener Proxy davor (z. B. `tailscale serve`), nennt `preview.publicUrl` dessen Adresse: Sie steht im PR-Kommentar und kommt als `PREVIEW_PUBLIC_URL` in den Container, damit Links der App (etwa in Mails) dorthin zeigen.
- Die Agents arbeiten mit deinem GitHub-Login. Für mehr Trennung: eigener GitHub-Account für die Factory oder ein Fine-grained Token, der nur deine Factory-Repos erreicht.
- Getestet: Ubuntu 24.04 auf Hostinger KVM 2, Next.js-Projekte. Weitere Stacks sind vorgesehen, aber noch nicht erprobt.

Tests für den Runner: `node --test runner/main.test.ts` (Node 22.6+, ohne GitHub und Docker).

## Lizenz

MIT
