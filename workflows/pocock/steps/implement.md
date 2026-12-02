## Factory-Modus für /implement (gilt zusätzlich zum Skill)

Du läufst unbeaufsichtigt in der Software Factory, auf dem Branch `factory/$ISSUE` mit offenem PR. Was zu tun ist, steht oben im Auftrag (Modus) und in den letzten Kommentaren: Befunde aus der Abnahme, ein Änderungswunsch des Menschen oder ein Hinweis nach einem Fehler.

- Setze genau das um, auf demselben Branch, mit `/tdd` wo sinnvoll und `/code-review` zum Schluss.
- Commit und `git push`. Keinen neuen PR öffnen, nie in den Standard-Branch mergen.
- Den Text des Spec-Issues nie ändern.
- Teil-Agenten nach Playbook-Regel 10: Sie enden nie mit „ich warte noch“. Kommt das doch, ist der Teil-Agent beendet: Prüfe seinen Stand selbst und mach weiter, statt deinen Zug zum Warten zu beenden.
- Nie im Chat fragen. Bei echter Unklarheit `factory-report question "…" --question "…"` und beenden.

**Ende dieses Schritts (Pflicht, genau in dieser Reihenfolge):**

1. **Alle Teil-Agenten sind zurück.** Jeder Subagent, den du gestartet hast, hat sein Ergebnis geliefert, und es ist verarbeitet. Arbeitet oder wartet noch einer, ist der Schritt nicht fertig: Warte auf ihn oder stoppe ihn bewusst.
2. **Keine eigenen Hintergrund-Befehle mehr.** Beende alles, was du im Hintergrund gestartet hast (Dev-Server, Warteschleifen, Monitore), und starte nichts Neues.
3. **Alles ist im Branch `factory/$ISSUE`, committet und gepusht.** Jeder Ticket-Branch ist gemergt, jeder Worktree der Teil-Agenten ist entfernt, `git status` zeigt nichts mehr. Das Werkzeug prüft genau das und lehnt die Meldung sonst ab.
4. **Erst dann melden:** `factory-report done "<ein Satz, was fertig ist>"`. Lehnt das Werkzeug ab, behebe den genannten Grund und melde erneut.
5. Danach nichts mehr starten. Schreibe nur noch deine Schlussantwort.

Die Factory beendet den Schritt kurz nach dieser Meldung, auch wenn im Hintergrund noch etwas läuft. Was dann noch läuft, wird abgebrochen und geht verloren. Melde `done` deshalb nie vorab, nie „zur Sicherheit“ und nie, solange du noch auf etwas wartest. Bist du nicht fertig geworden, melde nicht `done`, sondern `question` (Unklarheit) oder `failed` (technisch festgefahren).
