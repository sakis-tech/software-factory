# Changelog

Neueste Einträge oben. Je Änderung eine Zeile: Datum und ein Satz.

- 2026-12-12: Neue Einstellung `anzeige` (Board, Statusseite oder beides): Mit Board werden Tickets eigene Karten, die Karte des Features zeigt Skill, Tätigkeit, Prüflauf und Seit, `setup.sh` fragt danach und richtet die Statusseite mit ein, und das alte Feld „Factory“ wird nicht mehr gelöscht.
- 2026-12-12: Der Runner erkennt Ticket-Stufen, Skill, Tätigkeit, Prüflauf und Beginn des Schritts selbst aus dem Lauf-Protokoll und schreibt sie in seine Status-Datei; die Statusseite liest sie nur noch dort ab.
- 2026-12-12: Der Wächter kennt nur noch den Weg „ein Chat je Feature“; der Schalter dafür entfällt, ein alter Eintrag wird ignoriert.
- 2026-12-12: Die Abnahme startet die App im gebauten Stand wie die Vorschau statt den Dev-Server und braucht dafür keinen zusätzlichen Durchgang mehr.
- 2026-12-12: Altlasten entfernt (alte Labels, Rückweg für ein altes `gh`, Text für andere Abläufe, Prüfung auf geänderte Spec-Dateien), neue Standardwerte 1 Bau gleichzeitig und 360 Minuten, `factory-stats` geht in `factory-measure` auf, und die README nennt im Abschnitt „Bewusst weggelassen“, was mit Absicht fehlt.
- 2026-12-12: Die Anweisungen nennen jeden Hinweis nur noch an einer Stelle, `factory-screenshot` wartet auf das Laden der Seite und fotografiert mit `--file` auch Seiten hinter einer Anmeldung, und `factory-mem` steht nur noch für die Diagnose nach einem Speicher-Abbruch.
- 2026-12-12: Ein Bug mit offenen Sub-Issues geht zurück an den Menschen, statt nachzufragen, und die Standards-Quellen des Code-Reviews stehen an einer Stelle im Bau-Kapitel.
- 2026-12-12: Das Code-Review prüft auch die Regeln der Stack-Packs, die das Projekt nennt, und verweist bei einem Verstoß auf die Regel.
- 2026-12-12: `/init` führt das Interview mit den Skills `grilling` und `domain-modeling` und legt dabei Glossar und erste Grundsatzentscheidungen an.
- 2026-12-12: Die Retro ändert höchstens eine Sache, zieht eine automatische Prüfung einem Text vor, hält zu jeder Änderung eine messbare Zahl fest, nimmt Wirkungsloses selbst zurück und fragt nur noch bei Kosten, Zeit oder Maschine.
- 2026-12-12: Ist derselbe Fehler nach dem ersten Reparaturversuch noch da, suchen die Agenten die Ursache mit `diagnosing-bugs`, statt weiter zu raten; nach drei Versuchen bleibt es bei „Fehlgeschlagen“.
- 2026-12-12: Die Spec nennt unter „Testing Decisions“ die Nahtstellen, an denen getestet wird; jedes Akzeptanzkriterium muss von einem Test abgedeckt sein, ein Test darf mehrere abdecken.
- 2026-12-12: Ein Issue mit dem Label `bug` wird ohne Tickets repariert: erst die Ursache und ein roter Test, dann die Reparatur; braucht sie neues Verhalten, endet der Bau mit „braucht eine Spec“.
- 2026-12-12: Lauf-Bericht und `factory-measure` zeigen, welche Skills ein Lauf wie oft aufgerufen hat, Haupt- und Teil-Agenten getrennt; die Retro liest das zuerst.
- 2026-12-10: Die Factory misst die Dauer des vollen Prüflaufs und die 10 langsamsten Tests; ist ein Zeitbudget eingetragen (`budgetMinutes`) und überschritten, steht das im Pull Request, und die Projektleitung fragt nach.
- 2026-12-10: Eine Testarten-Regel legt fest, welcher Test wofür gedacht ist: Browser-Tests nur für echte Nutzerwege und für Verhalten, das sich nur an der gebauten App zeigt, alles andere ohne Browser.
- 2026-12-10: Der Abgleich nach dem letzten Ticket vergleicht jedes Akzeptanzkriterium zuerst mit der Spec; weicht ein Ticket davon ab, gilt die Spec.
- 2026-12-10: `factory-verify` erkennt alte Tests, die nur manchmal rot sind: Sie halten den Bau nicht mehr auf, werden als Issue gemeldet und im Pull Request vermerkt, und ab zwei in einem Bau fragt die Factory nach.
- 2026-12-10: Nach einem roten Prüflauf prüft `factory-verify --targeted` nur die roten und im Branch geänderten Tests, wenn das Projekt dafür Wiederhol-Befehle einrichtet (`retest`); dort sind höchstens drei volle Läufe je Bau erlaubt.
- 2026-12-10: Beim Zusammenführen prüft der Merger nur Lint, Typecheck und direkt betroffene Testdateien; die ganze Vitest-Sammlung läuft einmal nach dem letzten Ticket, und jedes Ticket belegt seine Akzeptanzkriterien selbst mit Tests.
- 2026-12-10: Teil-Agenten wählen ihre Vitest-Dateien gezielt aus, statt mit `vitest related` fast die ganze Test-Sammlung zu starten.
- 2026-12-09: Die Factory erkennt hängende Läufe nach 20 Minuten ohne Ausgabe und Rechenlast, startet nach jedem Abbruch ohne Ergebnis höchstens einmal selbst neu, und die Statusseite zeigt ihr Urteil.
- 2026-12-09: Tests warten nicht mehr auf freien Speicher, sondern teilen sich ein Schloss mit zwei Plätzen (Vitest braucht einen, ein Browser-Test alle), und jeder Testlauf endet spätestens nach 15 Minuten.
- 2026-12-09: Die Factory schlägt den Speicher der Agent-Container vor, bei der Installation aus dem RAM der Maschine und nach echten Bauten aus den gemessenen Speicherspitzen, und sagt, wenn die Maschine zu klein ist; eingestellt wird nur nach Bestätigung.
- 2026-12-09: Teil-Agenten prüfen auch die Browser-Tests der Seiten, die ihre Änderung nur indirekt anzeigen (eingesammelte Beiträge, gemeinsame Bauteile, Texte).
- 2026-12-09: Beim Nachbessern gilt ein Befund der Abnahme erst als behoben, wenn ein Test das erwartete Verhalten in der Zusammensetzung nachstellt, in der die App live läuft.
- 2026-12-08: Die Factory ist projekt-neutral: Projekt-Schritte stehen in der `CLAUDE.md` des Projekts, der Vorschau-Port kommt aus `previewPort`, neue Projekte bekommen das Startpaket aus `template/`, die Doku ist nach Themen aufgeteilt, und ein Test hält das Repo frei von Projekt-Eigenem.
