# Matt Pococks Workflow in der Factory

Die Factory arbeitet nach dem Entwicklungsworkflow von **Matt Pocock** und nutzt seine Skills aus [mattpocock/skills](https://github.com/mattpocock/skills) (MIT-Lizenz). Das ist der einzige Workflow dieser Factory (Einstellung `workflow: "pocock"`, Standard).

> Das ist eine Integration, Matt Pocock ist daran nicht beteiligt. Seine Skills entwickeln sich schnell weiter. Die Factory nutzt deshalb einen festen, getesteten Stand (siehe `image/Dockerfile`).

## So läuft es

- **Lokal mit dir:** `/mattpocock-skills:grill-with-docs` (der Agent fragt dich aus, bis ihr dasselbe meint) und danach `/mattpocock-skills:to-spec`. Die Spec landet als GitHub Issue und bekommt automatisch das Label `factory`. Das ist dein letzter Schritt.
- **Auf dem Server, ohne dich:**
  1. **Prüfung:** Ist die Spec vollständig, prüfbar und passt sie zum Stack? Bei Unklarheiten fragt die Factory im Issue nach.
  2. **`/mattpocock-skills:to-tickets`:** zerlegt die Spec in Tickets (Sub-Issues mit Abhängigkeiten) und schreibt die Zerlegung zur Info ins Issue.
  3. **`/mattpocock-skills:implement-spec`:** setzt die Tickets mit Teil-Agenten um, testgetrieben, gleicht danach jedes Akzeptanzkriterium mit einem Test ab und macht `/mattpocock-skills:code-review` (Pflicht). Entwurfs-PR im Format von Matts Skill `pr`.
  4. **Abschluss:** Pflicht-Checks (`factory-verify`) auf dem gepushten Stand, dann die **unabhängige Abnahme** durch einen zweiten Agent.
- **Am Ende wieder du:** Pull Request prüfen und mergen. Danach startet die Retro (siehe [extras.md](extras.md), „Retro nach jedem Merge“).

## Das Handbuch

Was die Agenten tun sollen, steht in diesen Dateien (alle im Job-Image unter `/factory/`):

- `workflows/pocock/playbook.md`: feste Regeln für jeden Lauf
- `workflows/pocock/phases/<phase>.md`: das Kapitel der Phase (Prüfung, Bau, Abnahme); ein Lauf bekommt nur sein eigenes
- `workflows/pocock/steps/*.md`: Zusatz-Anweisungen je Bau-Schritt (`/mattpocock-skills:to-tickets`, `/mattpocock-skills:implement-spec`, `/mattpocock-skills:implement`, Abschluss)
- `workflows/pocock/helfer.md`: alle Regeln für Teil-Agenten auf einer Seite; jeder Auftrag an einen Teil-Agenten verweist darauf
- `workflows/pocock/testarten.md`: welcher Test wofür gedacht ist (Testarten-Regel)
- `stacks/<name>.md`: Regeln je Stack (welche gelten, steht in `docs/stack.md` des Projekts)

Im Projekt gehören `CLAUDE.md`, `CODING_STANDARDS.md` (liest `/mattpocock-skills:code-review`) und `docs/stack.md` dazu.

Voraussetzung: Die Factory läuft (siehe [einrichtung.md](einrichtung.md)), und auf deinem Rechner hast du Claude Code und die GitHub CLI (`gh`, ab Version 2.94).

## Projekt einrichten (einmal pro Projekt)

Auf deinem Rechner:

1. **Matts Skills installieren** (einmal pro Rechner, im geklonten Factory-Ordner):

   ```bash
   ./scripts/install-skills.sh
   ```

   Das installiert das Plugin `mattpocock-skills` aus Matts eigenem Verzeichnis, genau auf dem geprüften Stand aus `skills.json` (derselbe Stand wie in der Factory), und entfernt das gleichnamige Plugin aus Anthropics Verzeichnis. Es aktualisiert sich nicht von selbst: Neue Stände kommen über den [Update-Ablauf](skill-update.md). Hast du die Skills zusätzlich anders installiert (z. B. mit `npx skills`), entferne diese Kopie, sonst gibt es jeden Skill doppelt.

2. **Projekt wie gewohnt anlegen bzw. anbinden** (Schritt 6 der [Einrichtung](einrichtung.md)): neues Projekt mit `new-project.sh` und `/init`, bestehendes mit `add-repo.sh` und `/init`. Die Factory braucht weiterhin `docs/stack.md` und `.factory/setup.json`.

3. **Im Projekt `/mattpocock-skills:setup-matt-pocock-skills` ausführen** (bei neuen Projekten ruft `/init` das am Ende selbst auf) und so antworten:
   - **Issue-Tracker:** GitHub
   - **Triage-Labels:** Für `ready-for-agent` den Namen **`factory`** eintragen, die anderen kannst du so lassen. Damit setzt `/mattpocock-skills:to-spec` das Factory-Label automatisch.
   - **Domänen-Doku:** Single-Context

   Das legt `docs/agents/` an und ergänzt deine `CLAUDE.md`. Committe und pushe das.

4. **Optional, aber empfohlen:** eine `CODING_STANDARDS.md` im Projekt. Die liest `/mattpocock-skills:code-review`. Ohne sie prüft das Review nur Matts Grundausstattung an typischen Warnzeichen. Die Retro nach jedem Feature schärft sie.

## Benutzen

Im Projekt in Claude Code:

1. `/mattpocock-skills:grill-with-docs` und beschreib, was du entwickeln willst, mit dem Warum. Beantworte die Fragen, bis ihr euch einig seid. Dabei entstehen `GLOSSARY.md` und bei harten Entscheidungen ADRs unter `docs/adr/`. Commit und push.
2. `/mattpocock-skills:to-spec` in derselben Session (nicht vorher `/clear`, die Spec entsteht aus dem Gespräch). Die Spec landet als GitHub Issue mit dem Label `factory`.

Ab da arbeitet die Factory. Den Stand siehst du auf dem Board und im Issue. Am Ende bekommst du einen Pull Request mit Vorschau und Abnahmebericht. Prüfen, mergen; die Retro startet danach von selbst.

Bugs gehen auch ohne Spec: Issue mit den Labels `bug` und `factory`, beschreiben, was falsch ist und was du stattdessen erwartest. Die Factory repariert es mit `/mattpocock-skills:diagnosing-bugs`, ohne Tickets.

## Gut zu wissen

- **Matts Skills, die nur Menschen starten dürfen** (`/mattpocock-skills:to-tickets`, `/mattpocock-skills:implement-spec`, `/mattpocock-skills:implement`), startet die Factory selbst, jeweils mit eigenem Aufruf und frischem Kontext. Ein Agent kann sie nicht von sich aus aufrufen.
- **Die Zerlegung in Tickets fragt nicht nach.** In Matts eigenem Ablauf segnest du sie im Chat ab. In der Factory entscheidet der Agent und schreibt die Zerlegung nur zur Info ins Issue.
- **Tickets bekommen kein Factory-Label.** Sie werden zusammen mit ihrer Spec in einem Lauf umgesetzt und beim Merge des Pull Requests geschlossen.
- **Limits:** Sub-Agents arbeiten parallel. Das geht schneller, verbraucht aber auch schneller deine Claude-Limits.
