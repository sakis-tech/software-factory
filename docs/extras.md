# Extras: Statusseite und Wächter

Unter `extras/` liegen zwei optionale Helfer, die nur lesen bzw. Chats starten. Den Runner selbst ändern sie nicht.

## Statusseite (`extras/factory-status/`)

Zeigt am Handy oder Rechner, ob die Factory arbeitet, hängt oder auf dich wartet. Auf großen Bildschirmen (ab 1100 px Breite) alles ohne Scrollen auf einen Blick (Statusleiste oben, drei Spalten: Lauf und Limits, Aufgaben, Features und Ereignisse; gleiche Ereignisse hintereinander zusammengefasst), auf dem Handy untereinander. Dazu die Aufgaben (Tickets) je Feature in fünf Stufen (noch nicht angefangen, wird gebaut, gebaut und wartet, wird zusammengeführt, fertig) und zum laufenden Lauf Skill, Tätigkeit, Prüflauf und seit wann der aktuelle Schritt läuft. Das alles erkennt der Runner selbst und schreibt es in seine Status-Datei (`<dataDir>/state/runner-status.json`, [Regeln](funktionsweise.md#status-datei-tickets-und-details)); die Seite liest nur diese Datei, das Board zeigt dieselben Angaben (Einstellung `anzeige`). Fehlen die Felder (älterer Runner), bleiben die Angaben leer.

Ein Python-Server ohne Abhängigkeiten auf `127.0.0.1:4100`. Er liest `systemctl`, `journalctl`, `docker` und `gh`. Mit `anzeige` = `statusseite` oder `beides` richtet `setup.sh` ihn selbst ein; von Hand geht es so. Nach einer neuen Version: `systemctl restart factory-status`. Von außen erreichst du ihn über einen Proxy deiner Wahl, z. B. `tailscale serve`:

```bash
cp extras/factory-status/factory-status.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now factory-status
tailscale serve --bg --https=8443 http://127.0.0.1:4100   # Beispiel: nur im eigenen Tailnet erreichbar
```

Ampel: Runner aus → rot. Ob ein Lauf arbeitet, still ist oder hängt, entscheidet der Runner ([Hänger und Neustart](funktionsweise.md#hänger-und-neustart)); die Seite zeigt nur sein Urteil: still ohne Rechenlast → gelb, Hänger → rot, dazu „Hänger erkannt, neu gestartet“ mit Uhrzeit. Fehlt die Status-Datei des Runners oder ist sie veraltet → gelb, „Stand unbekannt“. Kein Lauf, aber ein Issue in Rückfrage/Review/Fehler → „Wartet auf dich“. Ohne Verbindung zum Server zeigt die Seite „Keine Verbindung“.

## Factory-Wächter (`extras/factory-lead/`)

Prüft jede Minute die Factory-Issues. Je Feature begleitet ein Claude-Chat als Projektleitung das Issue von der Spec bis nach dem Merge; er erscheint per Remote Control in der Claude-App (Ablauf unten unter „Ein Chat pro Feature“).

```bash
cp extras/factory-lead/factory-lead.env.example /etc/software-factory/factory-lead.env   # anpassen
cp extras/factory-lead/factory-lead.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now factory-lead
```

Projektbezogene Angaben (Repo, lokaler Klon, Vorschau-Adresse) stehen nur in `factory-lead.env` auf dem Server, nicht im Repo. Alle Variablen: [einstellungen.md](einstellungen.md#wächter-etcsoftware-factoryfactory-leadenv).

**PR fertig.** Beim Review prüft der Chat PR, Abnahmebericht und Checks. Dann macht er im Branch des PRs (vorher `origin/main` hineinmergen, kein eigener Branch oder PR) einen Commit „docs(PROJ-X): Feature-Übersicht und Approved“: Feature in `features/INDEX.md` auf Approved, im selben Commit die Schritte, die die `CLAUDE.md` des Projekts für *PR fertig* nennt. So ist nur ein Merge nötig. Danach die Meldung mit Vorschau-Hinweis und Empfehlung; gemergt wird erst, wenn der Mensch zustimmt.

**Nach dem Merge.** Der Chat erledigt die Schritte, die die `CLAUDE.md` des Projekts für *Nach dem Merge* nennt, und schlägt das nächste Feature aus `features/INDEX.md` vor. Projekt-eigene Schritte stehen also nie im Wächter, sondern im Abschnitt „Schritte der Projektleitung“ der Projekt-`CLAUDE.md`; fehlt er, gibt es keine.

**Retro nach jedem Merge** (`/mattpocock-skills:retro`). Die Retro ist der einzige Weg, wie die Factory nach einem Feature verbessert wird. Sie wertet die archivierten Läufe, Issue und PR aus und arbeitet nach festen Regeln (Regeln in `extras/factory-lead/watch.sh`, `retro_rules`; der Mensch tippt den Befehl im Feature-Chat):

- Als Erstes liest sie, welche Skills die Läufe aufgerufen haben (oben in `factory-measure --issue <n>`).
- Dann prüft sie an der Zahl aus „Gegriffen heißt“, ob die letzte Handbuch-Änderung gegriffen hat (`factory-measure`, Skill-Liste). Gegriffen oder kam nicht vor: bleibt. Nicht gegriffen: Sie nimmt sie selbst zurück; das ist dann ihre eine Änderung.
- **Höchstens eine Änderung je Retro**, nur nach einem echten Vorfall im Lauf. Nichts zu tun ist in Ordnung.
- **Automatische Prüfung vor Text:** Kann eine Lint-Regel, ein Test oder ein Check im Projekt den Vorfall künftig abfangen, ist das die Änderung, und sie macht sie selbst. Sonst schärft sie die vorhandene Anweisung im Handbuch (Factory: `workflows/`, `stacks/`; Projekt: `CLAUDE.md`, `CODING_STANDARDS.md`, `docs/stack.md`), statt eine zweite danebenzustellen. `factory-verify` gilt als Schutzgitter des Projekts; ein Befund „kein Pre-Commit-Hook / keine CI“ entfällt.
- Jede Änderung trägt eine Notiz in der Commit-Nachricht: Vorfall, Stelle im Protokoll, „Gegriffen heißt: …“ mit einer Zahl aus `factory-measure` oder der Skill-Liste. Jede Änderung im Factory-Repo bekommt außerdem eine Zeile in `CHANGELOG.md`. Der Mensch bekommt je Änderung einen Satz zur Info.
- **Gefragt wird nur bei Kosten, Zeit oder Maschine**, als Ja oder Nein mit Empfehlung und dem, was bei Nein passiert.
- Nie angefasst werden: Die Factory gibt nie selbst frei, der Issue-Text bleibt unverändert, die Abnahme bleibt unabhängig, bei Unklarheit wird gefragt. Die Maschine (`runner/`, `image/`, `scripts/`, `extras/`, Konfiguration) ändert die Automatik nie.
- Speicher: Sie liest den Abschnitt „Speicher“ von `factory-measure`. Bei einem Vorschlag fragt sie den Menschen und setzt `containerMemory` erst nach seinem Ja, nach einer Sicherung der Einstellung. Bei „Maschine zu klein“ nennt sie die zwei Hebel und ändert nichts.
- Ausgerollt wird nur, wenn kein Lauf aktiv ist.

Abschalten: `FACTORY_LEAD_RETRO_CMD=` (leer).

**Live-Update.** Mit `FACTORY_LEAD_LIVE_UPDATE_DOC=<Datei im Projekt>` merkt sich der Wächter jedes gemergte Feature als „noch nicht live“ (`/var/lib/factory-lead/live-pending/<Issue>`). Der Chat macht zuerst die Retro und nennt am Schluss alle noch nicht eingespielten Features, die Schritte der Update-Anleitung aus dieser Datei und was danach zu prüfen ist, und bittet den Menschen, nach dem Update „Update eingespielt“ zu tippen. Erst dann löscht er die Merkzettel. Solange einer da ist, beendet das Aufräumen den Chat nicht. Leer = aus; ein Projekt ohne Live-Server merkt davon nichts.

**Aufräumen der Chats.** Ruhende Chats halten Speicher. Ein Hinweis-Chat (z. B. neuer Skill-Stand) wird beendet, wenn Claude Code ihn als ruhend meldet und sein Gesprächsprotokoll seit `FACTORY_LEAD_IDLE_HOURS` Stunden unverändert ist; für Feature-Chats gilt die Regel unten. Der Verlauf bleibt erhalten (`claude --resume`). Ein ohne Merge geschlossenes Issue (nicht geplant, Duplikat) startet keine Retro. Scheitert der Start eines Chats, versucht der Wächter es im nächsten Durchgang erneut (höchstens 5-mal), statt das Ereignis zu verlieren.

**Ein Chat pro Feature.** Der Wächter startet beim ersten Status eines Issues einen Feature-Chat und legt jedes weitere Ereignis als Datei unter `/var/lib/factory-lead/events/<Issue>/` ab (`one-chat.sh`). Der Chat wartet darauf mit `wait-event.sh` im Hintergrund, so bleibt es ein Fenster in der App. Er meldet jeden Schritt kurz (ℹ️) und jede Aufgabe für den Menschen abgesetzt (👉; bei „PR bereit“ und am Schluss: was gebaut wurde, was zu tun ist, wann gemergt werden kann, was als Nächstes kommt). Fehler bearbeitet er mit `/mattpocock-skills:diagnosing-bugs`; passt kein Pocock-Skill, fragt er vorher. Nach dem Merge bittet er den Menschen, `/mattpocock-skills:retro` zu tippen (nur der Mensch kann den Skill starten), und macht dort Retro, die Schritte *Nach dem Merge* und den Live-Update-Hinweis. Handy-Benachrichtigungen kommen aus Hintergrund-Chats nicht an. Endet der Chat-Prozess, setzt der Wächter ihn mit seinem Verlauf fort (erscheint dann als neues Fenster). Beendet wird er, wenn das Feature fertig ist, kein Live-Update aussteht und seit `FACTORY_LEAD_IDLE_HOURS` niemand geschrieben hat. Ein Neustart des Wächters (`systemctl restart factory-lead`) lässt laufende Feature-Chats weiterlaufen. Ein alter Eintrag `FACTORY_LEAD_ONE_CHAT` in `factory-lead.env` wird nicht mehr gelesen.
