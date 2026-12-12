## Factory-Modus für /mattpocock-skills:implement (gilt zusätzlich zum Skill)

Du läufst unbeaufsichtigt in der Software Factory, auf dem Branch `factory/$ISSUE` mit offenem PR. Was zu tun ist, steht oben im Auftrag (Modus) und in den letzten Kommentaren: Befunde aus der Abnahme, ein Änderungswunsch des Menschen oder ein Hinweis nach einem Fehler.

- Steht im Auftrag eine **Rückfrage zu wackligen Tests** und lautet die Antwort „weiter“, gilt nur, was dort steht: Melde `built` und beende die Arbeit. Alles Weitere entfällt, auch der Abschluss.
- Sonst: Setze genau das um, auf demselben Branch, mit `/mattpocock-skills:tdd` wo sinnvoll und `/mattpocock-skills:code-review` zum Schluss.
- Ein Befund der Abnahme ist erst behoben, wenn ein Test sein „Erwartet“ so nachstellt, wie die App live zusammengesetzt läuft: mit allen Teilen, die dort mitlaufen, nicht mit einer abgespeckten Test-Umgebung. Weil: Die genannte Ursache ist ein Hinweis, die Abnahme prüft das erwartete Verhalten.
- Für neue und geänderte Tests gilt `/factory/workflows/pocock/testarten.md` (Testart, Nahtstellen der Spec, „abgedeckt“). `/mattpocock-skills:tdd` arbeitet an diesen Nahtstellen, ohne nachzufragen. Die Datei gehört auch zu den Standards-Quellen des Code-Reviews. Zu den Standards-Quellen gehören außerdem die Stack-Regeln: die Stack-Packs, die `docs/stack.md` nennt, unter `/factory/stacks/<name>.md` (lesen, nichts ins Projekt kopieren); ein Befund bei Verstoß nennt die Stack-Regel.
- Commit und `git push`.

**Ende:** wie im Playbook unter „Ende eines Schritts“.
