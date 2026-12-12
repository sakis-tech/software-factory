# Software Factory

Eine Software Factory mit Claude Code, die rund um die Uhr auf deinem eigenen Server läuft. Sie arbeitet nach Matt Pococks Workflow ([docs/pocock-workflow.md](docs/pocock-workflow.md)).

**Du entscheidest, was gebaut wird. Die Factory baut es.**

1. Du klärst lokal mit Claude Code ein Feature im Interview (`/mattpocock-skills:grill-with-docs`).
2. In derselben Sitzung legt `/mattpocock-skills:to-spec` die Spec als GitHub Issue mit dem Label `factory` an. Die Spec ist der Vertrag.
3. Ein Agent auf deinem Server prüft die Spec und schreibt Testszenarien. Ein zweiter Agent entwickelt: Tickets, Umsetzung mit Teil-Agenten, Code-Review, Pflicht-Checks, Pull Request mit Belegen. Ein dritter, unabhängiger Agent nimmt das Ergebnis mit den Testszenarien ab, die der Entwickler nie gesehen hat. Ist etwas unklar, fragt die Factory im Issue nach. Alte Tests, die nur manchmal rot sind, halten den Bau nicht auf, sondern werden als eigenes Issue gemeldet. Auf Wunsch meldet die Factory auch, wenn der Prüflauf länger dauert als das Zeitbudget des Projekts.
4. Du prüfst den Pull Request samt Vorschau und mergst. **Gemergt wird immer von dir.**

Bugs gehen auch ohne Spec: Issue mit den Labels `bug` und `factory` anlegen und beschreiben, was falsch ist und was du erwartest. Die Factory sucht dann zuerst die Ursache, schreibt einen Test, der den Fehler rot zeigt, und repariert ihn ohne Tickets.

**Status auf dem Board:** Neu → In Prüfung → Rückfrage / Abgelehnt → Freigegeben → In Arbeit → Abnahme → Review → Fertig, bei technischen Fehlern Fehlgeschlagen. Mit der Einstellung `anzeige` wählst du Board, Statusseite oder beides; mit Board bekommen die Tickets eigene Karten, und die Karte des Features zeigt Skill, Tätigkeit, Prüflauf und seit wann der Schritt läuft ([Board](docs/funktionsweise.md#board)).

## Bestandteile

- **Runner** (`runner/`): Dienst auf dem Server. Holt Issues, startet je Lauf einen Docker-Container, setzt Labels und Board-Status. Schreibt selbst keinen Code.
- **Job-Image** (`image/`): Claude Code, GitHub CLI, git, Node und Chromium.
- **Handbuch** (`workflows/pocock/`, `stacks/`): die Anweisungstexte für die Agenten.
- **Lokaler Skill** (`local-skills/init`) und **Startpaket** (`template/`) für neue Projekte.
- **Extras** (`extras/`): Statusseite und Wächter, optional.

## Voraussetzungen

- Ein Linux-Server mit Ubuntu 24.04 und Docker
- Ein Claude-Abo (Pro, Max, Team oder Enterprise) **oder** ein Anthropic-API-Key
- Ein GitHub-Account

## Schnellstart

```bash
git clone https://github.com/sakis-tech/software-factory.git /opt/software-factory
cd /opt/software-factory
./setup.sh
```

Danach Claude- und GitHub-Login, Factory starten, Projekt anbinden. Schritt für Schritt: [docs/einrichtung.md](docs/einrichtung.md).

**Speicher:** `setup.sh` schlägt aus dem RAM der Maschine vor, wie viel Speicher die Agent-Container bekommen, und sagt, wenn die Maschine zu klein ist. Nach echten Bauten prüft `factory-measure`, ob der Wert passt ([Rechenweg](docs/einstellungen.md#speicher-vorschlag-für-containermemory)). Empfehlung für jedes Projekt: Browser-Tests gegen die gebaute App laufen lassen statt gegen den Dev-Server, das braucht deutlich weniger Speicher.

## Doku

| Thema | Datei |
|---|---|
| Einrichtung vom leeren Server bis zum ersten PR | [docs/einrichtung.md](docs/einrichtung.md) |
| Alle Einstellungen (`config.json`, `.factory/setup.json`, `factory-lead.env`) | [docs/einstellungen.md](docs/einstellungen.md) |
| Funktionsweise: Tests, Hänger, Pausen, Skills, Messen, Grenzen | [docs/funktionsweise.md](docs/funktionsweise.md) |
| Extras: Statusseite und Wächter | [docs/extras.md](docs/extras.md) |
| Ablauf nach Matt Pocock | [docs/pocock-workflow.md](docs/pocock-workflow.md) |
| Neuen Stand von Matt Pococks Skills übernehmen | [docs/skill-update.md](docs/skill-update.md) |
| Was sich geändert hat | [CHANGELOG.md](CHANGELOG.md) |

## Projekt-eigene Schritte

Die Factory enthält nur, was für jedes Projekt gilt. Was ein Projekt zusätzlich braucht, steht im Projekt: Befehle in `.factory/setup.json`, Schritte der Projektleitung (*PR fertig*, *Nach dem Merge*) in dessen `CLAUDE.md`. Server-eigene Angaben stehen in `/etc/software-factory/`.

## Bewusst weggelassen

Diese Bausteine gab es oder waren geplant; sie fehlen mit Absicht. Bitte nicht ohne neuen Grund wieder einbauen.

- **Verbesserungs-Lauf** (ein eigener Lauf, der das Handbuch selbst ändert): Die Retro nach jedem Merge ändert höchstens eine Sache und misst sie; ein zweiter Weg würde sich mit ihr überschneiden.
- **Speicher-Messung vor Tests** (auf freien Speicher warten): Was gerade startet, wächst erst danach; feste Plätze im Test-Schloss und eine feste Speichergrenze je Container sind berechenbar.
- **Prüffrei-Nachtrag** (Dateien, deren Änderung keinen Prüflauf braucht): In vielen Bauten lief kein voller Prüflauf nur wegen Doku; der Nutzen trägt die zusätzliche Regel nicht.
- **Ausdünnen auf Vorrat** (Browser-Tests vorsorglich streichen): spart wenige Sekunden je Lauf; ausgedünnt wird erst, wenn das Zeitbudget reißt, gezielt bei den langsamsten Tests.
- **Alte Labels umstellen** (Status-Labels aus der ersten Version): Kein Issue trägt sie noch, und das Status-Modell ist seitdem gleich.
- **Rückweg für ein altes `gh`** (ohne Feld `parent`): Das Image und `setup.sh` bringen eine passende Version mit; mit einem zu alten `gh` soll die Factory scheitern statt Sub-Issues still zu übersehen.
- **Prüfung auf geänderte Spec-Dateien** im Repo: Die Spec ist das Issue; den Issue-Text ändert die Factory nie.
- **Wächter-Chat je Ereignis** (ein neuer Chat bei jeder Rückfrage, jedem Fehler und nach dem Merge): Ein Chat je Feature begleitet es von der Spec bis zur Retro in einem Fenster; zwei Wege nebeneinander hätten doppelte Regeln gebraucht.
- **Altes Board-Feld „Factory“ löschen:** Das Feld stammt aus der ersten Version; wer es noch hat, entfernt es einmal von Hand, statt dass der Runner bei jedem Start danach sucht.
- **`factory-stats`**: Was es zeigte, zeigt `factory-measure` im Abschnitt „Läufe“; zwei Mess-Befehle zeigten fast dasselbe.

## Entwickeln

Tests für den Runner: `node --test runner/main.test.ts` (Node 22.6+, ohne GitHub und Docker). Dazu gehört ein Neutralitäts-Test, der das Repo frei von Projekt-Eigenem hält. Regeln für Änderungen: [CLAUDE.md](CLAUDE.md).

Neue Version auf den Server holen: `factory-rollout` (nur, wenn kein Bau läuft). Rückweg: Commit zurücknehmen, dann `factory-rollout`.

## Lizenz

MIT, siehe [LICENSE](LICENSE).
