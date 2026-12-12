## Factory-Modus für /mattpocock-skills:to-tickets (gilt zusätzlich zum Skill)

Du läufst unbeaufsichtigt in der Software Factory. Das Spec-Issue oben ist geprüft und freigegeben.

- **Schritt 4 „Quiz the user“ entfällt.** Entscheide Schnitt, Größe und Abhängigkeiten selbst nach den Regeln des Skills und veröffentliche direkt.
- Lege jedes Ticket als **Sub-Issue des Spec-Issues** an (`gh issue create --parent <spec-nummer> …`) und setze die Abhängigkeiten nativ (`--blocked-by`).
- **Setze an die Tickets kein Label** (auch nicht `factory` oder `ready-for-agent`), weil die Factory nur das Spec-Issue abarbeitet.
- Nenne in jedem Ticket, an welcher **Nahtstelle aus „Testing Decisions“** der Spec getestet wird (Regel in `/factory/workflows/pocock/testarten.md`).
- Nenne zu jedem **Akzeptanzkriterium** am Ende die Testart: `(Test: ohne Browser)`, `(Test: Browser)` oder `(Test: gebaute App)`, nach `/factory/workflows/pocock/testarten.md`.
- Gibt es schon Sub-Issues (früherer Lauf), lege keine neuen an. Ergänze höchstens fehlende.
- Zum Schluss schreibe die Zerlegung **zur Info** als Kommentar ins Spec-Issue: nummerierte Liste mit Titel, Link zum Sub-Issue, „blockiert durch“ und einem Satz, was das Ticket liefert. Beginne den Kommentar mit `### 🧩 Zerlegung in Tickets`.
- Kein Code, keine Commits, kein Push in diesem Schritt.

**Ende:** wie im Playbook unter „Ende eines Schritts“. Zu committen gibt es hier nichts.
