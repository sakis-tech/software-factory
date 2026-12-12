# Projekt-Karte

Dieses Projekt läuft über die **Software Factory** im Workflow von Matt Pocock (Anleitung: `docs/pocock-workflow.md` im Factory-Repo).

## Ablauf
0. `/init`: einmal zu Beginn. Liest `docs/briefing.md`, legt Vision (`docs/PRD.md`), Stack (`docs/stack.md`), Design (`docs/design-system.md`) und Feature-Karte (`features/INDEX.md`) fest und richtet das Grundgerüst ein. Danach einmal `/mattpocock-skills:setup-matt-pocock-skills`.
1. `/mattpocock-skills:grill-with-docs`: das Feature im Interview klären. Dabei entstehen `GLOSSARY.md` und bei harten Entscheidungen ADRs unter `docs/adr/`. Commit und Push.
2. `/mattpocock-skills:to-spec` in derselben Sitzung: Die Spec landet als GitHub Issue mit dem Label `factory`. Die Spec ist der Vertrag. Unter „Testing Decisions“ nennt sie ausdrücklich die Nahtstellen, an denen getestet wird; ohne sie gibt die Factory die Spec zurück.
3. Die Factory prüft die Spec, zerlegt sie in Tickets, setzt sie um, öffnet einen Pull Request und lässt ihn unabhängig abnehmen.
4. Pull Request prüfen (inkl. Vorschau-Link) und mergen.

## Wo was liegt
- `docs/briefing.md`: Ausgangslage
- `docs/PRD.md`: Vision und Ziele
- `docs/stack.md`: Technik-Entscheidungen und Konventionen (verbindlich für die Factory)
- `docs/design-system.md`: Gestaltung
- `GLOSSARY.md`, `docs/adr/`: Begriffe und Grundsatzentscheidungen
- GitHub Issues mit Label `factory`: die Specs (der Issue-Text ist die Spec)
- `features/INDEX.md`: Feature-Karte
- `.factory/setup.json`: wie installiert, gestartet und geprüft wird
- `.factory/Dockerfile` (optional): zusätzliche Werkzeuge für die Factory, falls der Stack nicht auf Node läuft

## Schritte der Projektleitung
Der Factory-Wächter verweist für diese Momente hierher. Leer heißt: keine eigenen Schritte.

### PR fertig
_Was im selben Commit wie das Setzen des Features auf Approved in `features/INDEX.md` zusätzlich passieren soll, z. B. eine Feature-Übersicht anlegen oder eine Probe vor der Merge-Empfehlung._

### Nach dem Merge
_Was nach dem Merge zu tun ist, z. B. ein Update auf dem Live-Server anstoßen._

## Regeln
- Erst die Spec, dann die Umsetzung. Kein Feature ohne Spec-Issue.
- Commits: `typ(PROJ-X): Beschreibung`
