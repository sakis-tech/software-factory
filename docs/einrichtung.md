# Einrichtung

Vom leeren Server bis zum ersten Pull Request, den die Factory für dich entwickelt.

## Was du brauchst

- einen Linux-Server mit Ubuntu 24.04 und Root-Zugang, auf dem Docker laufen kann (eigener Rechner, VM, Container mit Docker-Unterstützung oder gemieteter Server). Speicher- und Serverwerte: Empfohlene Werte folgen nach einer Messung.
- ein Claude-Abo (Pro, Max, Team oder Enterprise) **oder** einen Anthropic-API-Key
- einen GitHub-Account
- auf deinem Rechner: [Claude Code](https://code.claude.com), `git` und die [GitHub CLI](https://cli.github.com) (`gh`)

## 1. Die Factory installieren

Alle Befehle in den Schritten 1 bis 4 führst du **auf dem Server** als root aus.

```bash
git clone https://github.com/sakis-tech/software-factory.git /opt/software-factory
cd /opt/software-factory
./setup.sh
```

Das Skript installiert Docker, die GitHub CLI und Bun, legt die Konfiguration unter `/etc/software-factory/` an, baut das Image für die Agent-Container, bringt Matt Pococks Skills auf den geprüften Stand und richtet den Runner als Systemdienst ein. Claude Code muss auf dem Server installiert sein (`curl -fsSL https://claude.ai/install.sh | bash`); fehlt es, sagt `setup.sh` das am Ende.

Am Ende listet das Skript auf, was noch fehlt. Du kannst `./setup.sh` jederzeit erneut ausführen; schon Installiertes wird übersprungen.

## 2. Claude anmelden

Die Factory startet die **unveränderte, offizielle Claude Code CLI** mit deinem eigenen Login. Das Repo speichert oder teilt keine fremden Logins.

**Variante A: dein Claude-Abo.** Führe **auf deinem Rechner** aus:

```bash
claude setup-token
```

Du meldest dich im Browser an und bekommst einen langen Token, der mit `sk-ant-oat` beginnt. Diesen Weg dokumentiert Anthropic für Skripte und Automatisierung ([Authentication](https://code.claude.com/docs/en/authentication)).

Dann **auf dem Server** speichern, ohne dass der Token im Verlauf landet. Füge den Token ein, drück **Enter** und dann **Strg+D**:

```bash
stty -echo; printf "Token einfügen, dann Enter und Strg+D: "; T=$(cat | tr -d '[:space:]'); stty echo; echo; printf 'CLAUDE_CODE_OAUTH_TOKEN=%s\n' "$T" > /etc/software-factory/secrets.env && chmod 600 /etc/software-factory/secrets.env && unset T && awk -F= '{print length($2) " Zeichen"}' /etc/software-factory/secrets.env
```

Der Befehl zeigt am Ende die Länge des Tokens. Sie sollte deutlich über 100 Zeichen liegen. Ist die Zahl viel kleiner, wiederhol ihn einfach.

Die Factory verbraucht dieselben Nutzungslimits wie deine normale Arbeit mit Claude. Starte deshalb mit `maxParallel` 1 oder 2.

**Variante B: API-Key.** Für Teams oder wenn du die Factory als Dienst für andere betreibst, nimm einen Anthropic-API-Key aus der [Console](https://console.anthropic.com) ([Legal and Compliance](https://code.claude.com/docs/en/legal-and-compliance)). Abgerechnet wird dann nach Verbrauch:

```bash
stty -echo; printf "API-Key einfügen, dann Enter und Strg+D: "; K=$(cat | tr -d '[:space:]'); stty echo; echo; printf 'ANTHROPIC_API_KEY=%s\n' "$K" > /etc/software-factory/secrets.env && chmod 600 /etc/software-factory/secrets.env && unset K && echo "gespeichert"
```

Anthropic kann die Regeln ändern; prüf die verlinkte Doku, bevor du startest.

## 3. GitHub anmelden

```bash
gh auth login -s project
```

Wähle **GitHub.com**, **HTTPS** und die Anmeldung über den Browser. `-s project` gibt der Factory zusätzlich das Recht, dein Kanban-Board (GitHub Projects) zu bearbeiten.

## 4. Die Factory starten

```bash
systemctl restart software-factory
journalctl -u software-factory -f
```

In den Logs solltest du `runner:started` sehen. Mit `Strg+C` beendest du die Anzeige, die Factory läuft weiter. Bis du in Schritt 6 ein Projekt anbindest, meldet sie jede Minute einen `repo:error` für das Platzhalter-Repo. Das ist normal.

### Vorschau erreichbar machen

Für jeden fertigen Pull Request startet die Factory eine Vorschau der App, mit Passwort geschützt (Nutzer `factory`, Passwort: `jq -r .preview.password /etc/software-factory/config.json`). Drei Wege:

- **Mit Domain (HTTPS):** A-Eintrag z. B. `vorschau.deine-domain.de` → IP des Servers, dann `preview.domain` setzen und `systemctl restart software-factory`. Caddy holt das Zertifikat von Let's Encrypt; Port 80 und 443 müssen erreichbar sein.
- **Über einen eigenen Proxy oder Tunnel** (z. B. `tailscale serve` von 443 auf Port 4001): dessen Adresse in `preview.publicUrl` eintragen.
- **Ohne beides:** einfaches HTTP über `http://<preview.host>:4001`. Das Passwort wird dann unverschlüsselt übertragen; zeig darüber keine echten Kundendaten.

Die Vorschau bekommt keine Zugangsdaten: Der Code der App kann weder GitHub noch Claude erreichen. Läuft die App nicht auf Port 3000, setzt das Projekt `previewPort` in `.factory/setup.json` ([einstellungen.md](einstellungen.md)).

## 5. Deinen Rechner vorbereiten

Ab hier arbeitest du **auf deinem Rechner**. Die Specs schreibst du lokal mit Claude Code; die Factory bekommt nur das fertige Ergebnis.

```bash
git clone https://github.com/sakis-tech/software-factory.git
cd software-factory
./scripts/install-local-skills.sh
./scripts/install-skills.sh
```

`install-local-skills.sh` installiert den Skill `/init`, `install-skills.sh` Matt Pococks Skills als Plugin `mattpocock-skills` auf dem geprüften Stand aus `skills.json` (derselbe wie auf dem Server). Neue Stände kommen nur über den [Update-Ablauf](skill-update.md). Danach in Claude Code (laufende Sitzung neu starten):

- `/init`: richtet ein Projekt ein (Interview mit `/mattpocock-skills:grilling`, Produktbeschreibung, Stack, Design, Glossar und Grundsatzentscheidungen mit `/mattpocock-skills:domain-modeling`, Feature-Liste)
- `/mattpocock-skills:grill-with-docs`: klärt ein Feature mit dir im Interview
- `/mattpocock-skills:to-spec`: legt daraus die Spec als GitHub Issue mit dem Label `factory` an

`/init` ist eine Verknüpfung auf diesen Ordner. **Verschieb oder lösch den Ordner danach nicht**; sonst `./scripts/install-local-skills.sh` am neuen Ort noch einmal ausführen.

## 6. Ein Projekt anbinden

Die Factory arbeitet nur in Repos, die du ihr ausdrücklich gibst. Dabei legt sie die Status-Labels an, trägt das Repo in ihre Konfiguration ein und erstellt beim ersten Mal das Kanban-Board „Software Factory“.

**Neues Projekt:** im Ordner, in dem das Projekt liegen soll:

```bash
export FACTORY_SERVER=root@DEINE-SERVER-IP
~/software-factory/scripts/new-project.sh mein-projekt      # --public für ein öffentliches Repo
```

Das Skript legt auf GitHub ein leeres Repo an, legt das Startpaket aus `template/` hinein (committet und pusht es) und bindet das Repo per SSH an deine Factory an. Dann im Projektordner: Briefing in `docs/briefing.md` ablegen, Claude Code starten, `/init` ausführen, einmal `/mattpocock-skills:setup-matt-pocock-skills` ([pocock-workflow.md](pocock-workflow.md)), Ergebnis prüfen und pushen.

**Bestehendes Repo:** auf dem Server `cd /opt/software-factory && ./scripts/add-repo.sh dein-name/dein-repo`, danach im Projekt `/init`.

Projekt-eigene Schritte der Projektleitung (*PR fertig*, *Nach dem Merge*) trägst du im Abschnitt „Schritte der Projektleitung“ der `CLAUDE.md` des Projekts ein.

## 7. Die erste Aufgabe übergeben

1. In Claude Code: `/mattpocock-skills:grill-with-docs`. Claude klärt das Feature im Interview mit dir. Commit und push.
2. In derselben Sitzung `/mattpocock-skills:to-spec`. Das legt die Spec als Issue mit dem Label `factory` an. **Die Spec ist der Vertrag:** Die Factory entwickelt genau das, was drinsteht, und ändert sie nie.

Innerhalb einer Minute übernimmt die Factory. Den Fortschritt siehst du auf dem Board:

| Status | Was passiert | Was du tust |
|---|---|---|
| **Neu** | Issue wurde angelegt | – |
| **In Prüfung** | Ein Agent prüft, ob die Spec testbar und widerspruchsfrei ist, und schreibt Testszenarien | – |
| **Rückfrage** | Etwas ist unklar | Im Issue antworten |
| **Abgelehnt** | So nicht umsetzbar | Spec überarbeiten, im Issue kommentieren |
| **Freigegeben** | Wartet auf einen freien Platz | – |
| **In Arbeit** | Ein zweiter Agent entwickelt: Tickets, Umsetzung, Tests | – |
| **Abnahme** | Ein dritter, unabhängiger Agent prüft die Szenarien, die der Entwickler nie gesehen hat. Findet er Fehler, geht es zurück in die Arbeit | – |
| **Review** | Pull Request mit Belegen und Vorschau ist fertig | Prüfen und mergen |
| **Fertig** | Gemergt | – |
| **Fehlgeschlagen** | Technisch hängen geblieben | Im Issue kommentieren, dann versucht die Factory es erneut |

**Bugs** brauchen keine Spec: Issue mit dem Label `factory` anlegen und beschreiben, was falsch ist und was du stattdessen erwartest.

Im Pull Request findest du, was umgesetzt wurde, jedes Akzeptanzkriterium mit Ergebnis, die Annahmen der Factory, die Ergebnisse der Prüfungen, Screenshots, den Abnahmebericht und als Kommentar den Vorschau-Link. Gefällt dir etwas nicht, schreib es ins Issue; die Factory arbeitet am selben Pull Request weiter. **Gemergt wird immer von dir, nie von der Factory.**

## 8. Absichern

- **Firewall:** nur SSH und die Vorschau-Ports öffnen (`ufw allow OpenSSH`, `ufw allow 80,443/tcp` nur mit HTTPS-Vorschau, `ufw allow 4001:4003/tcp`, `ufw enable`). Mit einem Proxy oder Tunnel brauchst du die Vorschau-Ports nach außen nicht.
- **SSH-Key statt Passwort** und danach die Passwort-Anmeldung abschalten.
- **Zugangsdaten:** Token und Vorschau-Passwort liegen nur in `/etc/software-factory/` (nur für root lesbar). Teil diese Dateien nie und häng sie nie an ein Issue.
- **Wer darf mitreden:** Antworten und Änderungswünsche nimmt die Factory nur von dir an (und von `allowedUsers`). Aufgaben einstellen kann jeder, der im Repo Labels setzen darf. Bind zuerst private Repos an.

## 9. Wenn etwas hakt

| Problem | Lösung |
|---|---|
| Nichts passiert nach `/mattpocock-skills:to-spec` | `journalctl -u software-factory -f` ansehen. Hat das Issue das Label `factory`? Ist das Repo mit `add-repo.sh` angebunden? |
| `config:error … Weder CLAUDE_CODE_OAUTH_TOKEN noch ANTHROPIC_API_KEY` | Schritt 2 wiederholen, dann `systemctl restart software-factory` |
| Beim Token-Einfügen landet ein Teil als Befehl in der Shell | `history -c` ausführen, dann Schritt 2 mit Strg+D wiederholen |
| `board:error` in den Logs | `gh auth refresh -s project`, dann `systemctl restart software-factory` |
| Status **Fehlgeschlagen** | Der Fehler steht als Kommentar im Issue. Ursache beheben, dann im Issue kommentieren |
| Vorschau lädt nicht | Nach jedem neuen Stand braucht sie 1–2 Minuten. Ist schon eine Vorschau aktiv (`preview.max`), bekommt der PR keine weitere. `preview:bad-port` im Log: `previewPort` in `.factory/setup.json` prüfen. Mit Domain: Zeigt sie auf den Server, sind Port 80 und 443 offen? |
| Claude-Limit erreicht | Die Factory pausiert und macht von selbst weiter ([Funktionsweise](funktionsweise.md#limit-pause)) |
| Neue Version der Factory holen | `factory-rollout` (nur, wenn kein Bau läuft) |

## Was die Factory nie tut

- Sie ändert nie deine Spec.
- Sie mergt nie selbst.
- Sie rät nicht bei Unklarheiten, sondern fragt im Issue nach.
- Sie meldet nie „bestanden“, wenn die Checks nicht grün sind oder ein Testszenario durchfällt.
- Sie arbeitet nur in Repos, die du mit `add-repo.sh` angebunden hast.
