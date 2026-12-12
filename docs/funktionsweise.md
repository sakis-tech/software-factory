# Funktionsweise

Wie die Factory arbeitet, wo ihre Grenzen liegen und wie man sie misst. Die Einstellungen dazu stehen in [einstellungen.md](einstellungen.md).

## Aufbau

```
GitHub Issue (Label "factory")
        │
        ▼
Runner auf deinem Server ── prüft jede Minute die Issues
        │
        ▼
Eigener Docker-Container pro Lauf
  └─ Claude Code + Handbuch + Matt Pococks Skills
       Prüfung → Tickets → Umsetzung → Pflicht-Checks → Abnahme
       (Bug: Prüfung → Fehlersuche → Pflicht-Checks → Abnahme)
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
  - `stacks/`: Regeln für einen bestimmten Stack (z. B. `nextjs`, `supabase`). Welche gelten, steht in `docs/stack.md` des Projekts. Das Code-Review prüft sie als Standards-Quelle und nennt bei einem Verstoß die Regel; ins Projekt kopiert wird nichts.
- **Lokaler Skill** (`local-skills/init`): Projekt aufsetzen inkl. Stack.
- **Startpaket** (`template/`): Grundgerüst neuer Projekte, das `scripts/new-project.sh` hineinlegt.

Prüfung, Bau und Abnahme sind getrennte Läufe in eigenen Containern: Neue Issues werden sofort geprüft, gebaut wird, sobald ein Platz frei ist. Ein Bau zählt nur, wenn `factory-verify` auf genau dem gepushten Commit grün ist. Besteht die Abnahme nach `maxReworks` Runden nicht, landet der PR mit „Abnahme nicht bestanden“ beim Menschen, nie als bestanden.

## Bug-Weg

Allein das Label `bug` am Issue wählt den Bug-Weg. Der Runner gibt die Art an jeden Lauf weiter (Zeile `Art` im Auftrag, im Bau `ISSUE_KIND=bug`); der Container fragt sie nicht selbst bei GitHub nach. Ohne Label `factory` wird auch ein Bug nie gebaut.

- **Prüfung:** Passt das Label nicht zum Inhalt, gibt sie das Issue zurück (`rejected`): ohne `bug`, aber ein Fehler → „Label `bug` setzen“; mit `bug`, aber neues Verhalten → „das ist ein Feature, bitte Spec anlegen“. Ein von der Factory gemeldeter wackliger Test ist ein klarer Bug (erwartet: in jedem Lauf grün). Testszenarien schreibt sie wie bei Features.
- **Bau:** Statt Tickets und Umsetzung ein Schritt **Fehlersuche** (`/mattpocock-skills:diagnosing-bugs`, Board-Schritt „Fehlersuche“, Anweisungen in `workflows/pocock/steps/diagnosing-bugs.md`): Ursache finden, ein Test, der genau das gemeldete Symptom rot zeigt, als eigener Commit, dann die Reparatur als zweiter Commit, Code-Review, Entwurfs-PR. Danach der Abschluss wie bei Features. Hat das Issue schon offene Sub-Issues, gibt die Factory es zurück (`rejected`, Bug oder Feature?), statt doppelt zu zerlegen; nach deinem Kommentar prüft sie neu.
- **Braucht eine Spec:** Verlangt die Reparatur neues Verhalten oder einen großen Umbau, endet der Bau mit `rejected`. Im Branch liegt höchstens der rote Test, die Fehlersuche steht als Kommentar im Issue.
- **Danach:** Rückgabe aus der Abnahme, Änderungswunsch und Antwort auf eine Rückfrage laufen wie bei Features mit `/mattpocock-skills:implement`, ein erneuter Versuch wieder mit der Fehlersuche.

## Ein Schloss für Tests

Teil-Agenten starten ihre Tests gern gleichzeitig, zusammen reicht der Speicher des Containers dann nicht. Deshalb gibt es im Job-Container ein Schloss mit einer festen Zahl an Plätzen (`tests.slots`, Standard 2):

- Ein Vitest-Lauf braucht einen Platz, ein Browser-Test alle. So laufen höchstens zwei Vitest-Läufe nebeneinander und ein Browser-Test immer allein. Mit `tests.slots` = 1 läuft immer nur ein Testlauf zur Zeit.
- Wer keinen Platz bekommt, meldet „Warte auf freien Platz für Tests …“ und startet von selbst, in der Reihenfolge der Ankunft.
- Jeder Testlauf endet spätestens nach `tests.maxMinutes` (Standard 15), samt seinen Kindprozessen. Die Wartezeit zählt nicht mit.
- Startet ein Testlauf selbst einen weiteren, braucht der keinen eigenen Platz. Hilfe, Version und Auflisten warten nie.
- Freier Speicher wird nicht gemessen: Was gerade startet, wächst erst danach.

App-Bau und volle Vitest-Suite brauchen ebenfalls viel Speicher. Deshalb arbeiten im Schritt `/mattpocock-skills:implement-spec` höchstens 2 Teil-Agenten gleichzeitig und prüfen nur, was ihr Ticket berührt. Der Merger prüft nach jedem Ticket Lint, Typecheck und die direkt betroffenen Testdateien (im Ticket geändert, neben geänderten Dateien, zu gelösten Konflikten). Nach dem letzten Ticket lässt der AK-Abgleich einmal die ganze Vitest-Sammlung laufen (`checks.test`) und prüft die Listen, in denen jeder Ticket-Agent seine Akzeptanzkriterien mit Tests belegt. Bau und volle Suite laufen im Abschluss-Schritt über `factory-verify`. Teil-Agenten schreiben Dateien mit Write/Edit und bleiben in ihrem Worktree, sonst lehnt der Worktree-Schutz von Claude Code den Befehl ab.

So funktioniert es: Das Job-Image lädt `image/e2e-queue.cjs` über `NODE_OPTIONS` in jeden Node-Prozess. Die Datei tut nur etwas, wenn der Prozess `playwright test` oder `vitest` ist, egal ob über `npx`, `npm run` oder direkt gestartet. Je Platz gibt es eine Dateisperre (`flock`), dazu eine als Warteschlange: Wer wartet, hält sie, bis er seine Plätze hat. Endet ein Testlauf, auch durch Absturz oder Abbruch, ist sein Platz sofort frei. Ein Fehler im Schloss verhindert nie einen Testlauf. Am Ziel-Repo ändert sich nichts.

Grenzen: Das Schloss gilt für Playwright und Vitest unter Node. Andere Test-Werkzeuge (z. B. pytest-playwright) und eigene Browser-Skripte der Abnahme erfasst es nicht. Setzt ein Projekt `NODE_OPTIONS` in seinen Skripten selbst neu, greift es für diesen Aufruf nicht.

Werkzeuge im Job-Image:

- `factory-screenshot <url> <name> ["<unterschrift>"] [--file <anmeldezustand.json>]` fotografiert eine Seite, sobald sie geladen ist, lädt das Bild auf den Branch `factory-assets` und gibt die Markdown-Zeile aus. Mit `--file` (Anmeldezustand aus Playwrights `storageState`) auch Seiten hinter einer Anmeldung.
- `factory-mem` zeigt Grenze, belegten und freien Speicher des Containers und die größten Prozesse mit ihrem Arbeitsordner. Die Anweisungen nennen es nur zur Diagnose nach einem Speicher-Abbruch.
- `factory-cleanup <worktree>` beendet alles, was in diesem Ordner läuft (Dev-Server, Testläufe eines Teil-Agenten). Gewählt wird nur nach dem Arbeitsordner der Prozesse, nie nach Namen im Befehl, und die eigenen Elternprozesse bleiben verschont. Der Merger ruft es vor `git worktree remove` auf.
- `factory-verify` schreibt die volle Ausgabe jedes Checks nach `/work/verify-logs/<check>.log` und nennt bei Rot diesen Pfad; in `verify.json` stehen nur die letzten 25 Zeilen (Feld `log` mit dem Pfad).
- Die Abnahme prüft die gebaute App (`.factory/setup.json` → `preview`, wie die Vorschau), nicht den Dev-Server, damit sie sieht, was ausgeliefert wird.
- Die Abnahme übernimmt ein grünes `factory-verify` aus dem Bau, statt es neu zu starten, wenn es auf demselben Commit lief. Dafür legt der Runner beim Start der Abnahme ein grünes `verify.json` als `verify-build.json` ab.

Speicher- und Serverwerte: Empfohlene Werte folgen nach einer Messung.

## Status-Datei: Tickets und Details

Der Runner schreibt bei jedem Durchgang `<dataDir>/state/runner-status.json`. Die Statusseite liest nur diese Datei, das Board bekommt im selben Durchgang dieselben Angaben, damit beide dasselbe zeigen. Die Agenten melden dafür nichts; der Runner liest das Lauf-Protokoll (`claude.jsonl`) stückweise mit.

- Je Lauf (`runs`): Urteil (arbeitet, still, Hänger), dazu `skill` (zuletzt vom Haupt-Agenten aufgerufener Skill oder der Skill des aktuellen Schritts), `taetigkeit` (ein Satz: die letzte erkennbare Aktion, bei Stille „still seit N Min.“), `pruefung` (`gruen`, `rot`, `laeuft` oder leer: ein voller `factory-verify` ist gestartet und sein Ergebnis noch nicht da bzw. das Ergebnis in `verify.json`), `seit` (Beginn des aktuellen Schritts, sonst Start des Laufs) und `tickets`.
- Je Feature (`features`): die Tickets (Sub-Issues) mit Nummer, Titel, Adresse und Stufe: `open` (noch nicht angefangen), `working` (ein Teil-Agent baut es), `built` (gebaut, wartet: Teil-Agent fertig oder Ticket-Branch im Arbeits-Repo des Jobs), `merging` (ein Merger läuft), `done` (Ticket geschlossen, Merge-Commit „Merge ticket #<n> …“ bzw. „Merge: ticket #<n>“ im Branch `factory/<n>` auf GitHub oder `git merge … ticket/<n>` im Protokoll; in Abnahme und Review alle).
- Sub-Issues fragt der Runner höchstens alle 5 Minuten bei GitHub ab, die Commits höchstens alle 2 Minuten. Ticket-Branches liest er nur als Dateinamen unter `.git/refs/heads/ticket/` und `packed-refs`; im Arbeits-Repo des Agenten startet er kein `git`.
- Alle neuen Felder sind optional. Ein Fehler beim Erkennen stört nie einen Lauf.

## Board

Mit `project` in der Einstellung hält der Runner das GitHub-Board aktuell: eine Karte je Spec bzw. Bug, Spalte = Status (Neu, In Prüfung, Rückfrage, Abgelehnt, Freigegeben, In Arbeit, Abnahme, Review, Fertig, Fehlgeschlagen), dazu das Feld **Schritt** (Architektur, Fehlersuche, Umsetzung, Tests). Spalten und Felder legt er selbst an.

Mit `anzeige` = `board` oder `beides` kommen dazu:

- **Ticket-Karten:** Jedes Sub-Issue wird eine eigene Karte, Spalte Neu (noch nicht angefangen) → In Arbeit (wird gebaut, gebaut und wartet, wird zusammengeführt; die genaue Stufe steht in „Tätigkeit“) → Fertig. Nach dem Merge stehen alle Ticket-Karten des Features auf Fertig. Den Fortschritt eines Features zeigt GitHub im Feld „Sub-issues progress“; es lässt sich in der Ansicht des Boards einblenden.
- **Textfelder** auf der Karte des Features, aus der Status-Datei: **Skill**, **Tätigkeit**, **Prüflauf** (grün, rot, läuft) und **Seit** (Beginn des aktuellen Schritts). Ohne laufenden Lauf sind sie leer.
- Aktualisiert wird je Feature höchstens alle 2 Minuten, und nur, was sich geändert hat. Fehler beim Board (GitHub kurz weg, Feld fehlt) landen im Journal (`board:sync-error`) und stören nie einen Lauf.

Mit `statusseite` ruft der Runner das Board gar nicht auf. Das frühere Zusatzfeld „Factory“ der ersten Version löscht er nicht mehr; wer es noch hat, entfernt es von Hand.

## Testarten-Regel

Browser-Tests sind langsam, deshalb gibt es eine Regel, welcher Test wofür gedacht ist: im Browser nur echte Nutzerwege (je Weg Erfolgsfall und wichtigster Fehlerfall), gegen die gebaute App ein Test je Verhalten, das sich nur dort zeigt, alles andere ohne Browser. Sie gilt für neue und geänderte Tests und steht in voller Länge in [`workflows/pocock/testarten.md`](../workflows/pocock/testarten.md). Die Zerlegung nennt zu jedem Akzeptanzkriterium die Testart, die Agenten schreiben die Tests danach, und das Code-Review meldet Verstöße. Eine genauere Fassung in `docs/stack.md` des Projekts geht vor.

**Nahtstellen:** Wo getestet wird, legt die Spec fest: „Testing Decisions“ nennt die Nahtstellen (die öffentlichen Grenzen, an denen getestet wird). Sie gelten als die Abstimmung, die `/mattpocock-skills:tdd` vor dem ersten Test verlangt, darum fragt im Bau niemand nach. Die Prüfung gibt eine neue Feature-Spec ohne Nahtstellen zurück; Specs, die schon bestanden haben, sind nicht betroffen. Die Zerlegung nennt je Ticket die Nahtstelle. Jedes Akzeptanzkriterium muss von einem Test **abgedeckt** sein, also dessen Inhalt prüfen; ein Test darf mehrere abdecken. Der Abgleich nach dem letzten Ticket prüft das und rüstet fehlende Prüfungen nach. Die Regel steht im selben Text wie die Testarten und gilt nur für neue und geänderte Tests.

## Wenn der Prüflauf rot ist

Hat das Projekt Wiederhol-Befehle eingerichtet (`retest` in `.factory/setup.json`, siehe [Einstellungen](einstellungen.md#projekt-factorysetupjson)), gilt nach einem roten `factory-verify`:

- `factory-verify --targeted` prüft nur die zuletzt roten und die im Branch neuen oder geänderten Testdateien; Checks ohne Wiederhol-Befehl (z. B. Lint, Typecheck) laufen ganz, ebenso ein roter Check, dessen rote Tests sich nicht lesen ließen. „Im Branch geändert“ heißt: gegenüber der Abzweigung vom Standard-Branch.
- Die Liste der roten Tests bleibt über mehrere gezielte Läufe gleich, bis ein neuer voller Lauf sie ersetzt.
- Ein gezielter Lauf zählt nie als bestanden. Es gilt nur ein grüner voller Lauf auf genau dem gepushten Commit.
- Je Bau-Lauf gibt es höchstens drei volle Läufe. Den vierten lehnt `factory-verify` ab, und der Bau endet mit `failed`. Zähler und rote Liste beginnen bei jedem Lauf von vorn; die Zahl steht als `verifyRuns` in `metrics.jsonl`.

Ohne `retest` laufen volle Prüfläufe ohne diese Regeln, `--targeted` meldet, dass es nicht eingerichtet ist.

**Festgefahren:** Ist derselbe Fehler nach dem ersten Reparaturversuch noch da, sucht der Agent die Ursache mit `/mattpocock-skills:diagnosing-bugs`, statt weiter zu raten (Regel 8 im Playbook, für Teil-Agenten im Zettel). Das gilt in jedem Schritt des Baus. Nach drei Versuchen am selben Fehler endet der Bau weiter mit `failed`. Wackler zählen nicht als derselbe Fehler.

### Wackler

Ein Wackler ist ein alter Test, der nur manchmal rot ist. Nur `factory-verify` stuft ihn so ein, nie ein Agent, und nur im Bau und mit `retest`. Nach einem roten vollen Lauf prüft es der Reihe nach, ohne Code-Änderung:

1. Stammt alles Rote aus Tests mit Wiederhol-Befehl, mit lesbaren Ergebnissen und eindeutiger Datei? Sind z. B. Lint oder Build rot, endet es hier.
2. Die roten Testdateien allein: Sind alle roten Tests jetzt grün? Ein Test, der dabei fehlt oder übersprungen wird, bleibt rot.
3. Liegen alle in Dateien, die der Branch weder neu angelegt noch geändert hat? Ein wackliger Test des Features wird im selben Bau repariert.
4. Jede rote Prüfung noch einmal ganz, auf demselben Commit: Ist sie grün? Sonst stört z. B. ein neuer Test die Daten des alten.

Bei jedem Nein bleibt der Lauf rot, ohne weitere Wiederholung; `verify.json` nennt unter `aloneGreen`, welche Tests allein grün waren. Bei viermal Ja ist der Lauf grün, und die Tests stehen unter `flaky`. Die Wiederholungen zählen nicht als volle Läufe.

Meldet der Bau `built`, schreibt der Runner (nicht der Agent):

- Je Wackler ein Issue mit Label `flaky.label`. Gibt es zum selben Test schon ein offenes Issue der Factory, bekommt es einen Kommentar mit Zähler; ist es geschlossen, entsteht ein neues mit Verweis. Je Prüflauf und Test gibt es höchstens einen Eintrag (unsichtbarer Marker), auch wenn GitHub zwischendurch ausfällt. Diese Issues starten nie von selbst einen Bau.
- Einen Vermerk im Pull Request und im Issue des Features, dazu `flaky` im Lauf-Bericht (`runs/*.json`) und die Anzahl in `metrics.jsonl`.

Ab `flaky.askFrom` verschiedenen Wacklern fragt der Runner dich im Issue, statt die Abnahme zu starten. „weiter“: Der Bau gilt als grün, ohne neuen Prüflauf, solange der Commit gleich bleibt. „reparieren“: Der Bau-Agent sucht die Ursache in diesem Pull Request. Für denselben Commit fragt er nur einmal, nach einer Code-Änderung gilt die Regel neu.

## Zeitbudget

`factory-verify` misst, wie lange der volle Prüflauf dauert: die Laufzeiten aller Checks zusammen, ohne Installation und ohne Wiederholungen wegen Wacklern. Dauer (gesamt und je Check) und die 10 langsamsten Tests stehen in `verify.json` (`seconds`, `slowest`), nach einem grünen Bau auch im Lauf-Bericht (`runs/*.json`, Feld `verify`), die Dauer als `verifySeconds` in `metrics.jsonl`. Die Liste gibt es für Checks mit `retest`; sie kommt aus deren JUnit-Ergebnissen und fehlt, wenn sich diese nicht lesen lassen.

Trägt das Projekt eine Höchstdauer ein (`budgetMinutes`, siehe [Einstellungen](einstellungen.md#projekt-factorysetupjson)) und dauert der grüne Prüflauf eines Baus länger, schreibt der Runner einen Vermerk in den Pull Request: Dauer, Budget, Commit und die 10 langsamsten Tests, je Prüflauf höchstens einen. Der Bau läuft normal weiter. Ist der Pull Request fertig und war der letzte Prüflauf zu lang, fragt dich die Projektleitung (Wächter): ausdünnen oder Budget anheben? Den Merge hält das nicht auf. Rote und gezielte Läufe lösen nie einen Vermerk aus.

## Wenn ein fertiger Lauf nicht endet

`claude -p` beendet sich nach der letzten Antwort erst, wenn im Hintergrund nichts mehr läuft. Ein Hintergrund-Befehl mit langer eigener Laufzeit oder ein Teil-Agent, der endlos wartet, hält einen fertigen Lauf auf. Eine Wartegrenze (`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS`) löst das nicht: Sie wirkt beim ersten Fall gar nicht und stoppt beim zweiten auch Teil-Agenten, die noch arbeiten. Die Factory lässt sie deshalb ausgeschaltet (`0`).

Stattdessen sagt der Agent selbst, wann ein Schritt fertig ist:

- Jeder Endstand (`approved`, `question`, `rejected`, `built`, `accepted`, `rework`, `unresolved`, `failed`) schließt den laufenden Schritt.
- Schritte ohne eigenen Endstand (`/mattpocock-skills:to-tickets`, `/mattpocock-skills:diagnosing-bugs`, `/mattpocock-skills:implement-spec`, `/mattpocock-skills:implement`) enden mit `factory-report done "<was fertig ist>"`. Das Werkzeug nimmt die Meldung nur an, wenn nachweislich alles auf GitHub liegt: richtiger Branch ausgecheckt, keine Worktrees von Teil-Agenten mehr, keine uncommitteten Änderungen, kein Branch mit Commits, die im Integrations-Branch fehlen, nichts ungepusht. Sonst nennt es den Grund und was zu tun ist.
- `image/step.sh` startet jeden Claude-Code-Aufruf. Läuft er 3 Minuten nach einer solchen Meldung noch, beendet das Skript ihn und wertet den Schritt als erfolgreich. Ohne Meldung fasst es nichts an: Ein Agent, der noch arbeitet, wird nie auf Verdacht gestoppt.

Bleibt ein Agent mitten in der Arbeit hängen, kommt keine Meldung; dann greift die Hänger-Erkennung (unten). Dagegen stehen außerdem zwei Regeln im Handbuch: Ein Zug endet nie mit „ich warte“ (Teil-Agenten lassen lange Tests im Vordergrund laufen und melden erst das Ergebnis), und Prozesse werden nie per Muster beendet, nur per PID aus `$!` oder mit `timeout`. Claude Code bekommt den Auftrag über die Standard-Eingabe (`/work/step-prompt.md`) statt als Argument, damit er nicht in der Prozessliste steht und ein Muster den Haupt-Agenten nicht treffen kann.

## Hänger und Neustart

**Wann gilt ein Lauf als Hänger?** Wenn sein Protokoll `hangMinutes` (Standard 20) Minuten still ist und der Container in dieser Zeit im Schnitt weniger als 10 % eines Kerns rechnet. Ein stiller Lauf mit langen Tests rechnet und gilt deshalb nie als Hänger. Gezählt wird frühestens ab dem Start des Containers. Die Rechenlast liest der Runner bei jedem Durchgang aus der cgroup und hält sie nur im Arbeitsspeicher: Nach einem Neustart des Runners wird erst wieder `hangMinutes` lang gemessen. Fehlt die Messung, gilt ein Lauf nie als Hänger. Ein Hänger, der dauernd rechnet, endet erst an `jobTimeoutMinutes`.

Vor dem Urteil prüft der Runner zwei andere Gründe: Hat Claude das Nutzungslimit gemeldet, gilt die Limit-Pause. Antwortet Claude oder GitHub nicht, gilt die Netzausfall-Pause.

**Was passiert bei einem Abbruch ohne Ergebnis?** Für Hänger, Absturz (Exit-Code ungleich 0), verlorenen Lauf (Container weg, z. B. nach einem Server-Neustart) und Ende ohne gemeldetes Ergebnis gilt in jeder Phase dieselbe Regel: zusammen höchstens ein Neustart.

- Beim ersten Mal startet dieselbe Phase mit demselben Auftrag von selbst neu. Die Arbeit wird gesichert (unten), der neue Agent erfährt, warum der vorige Lauf endete. Das Issue bleibt in seinem Status, ohne Kommentar; den Neustart zeigt die Statusseite.
- Beim zweiten Mal steht das Issue auf „Fehlgeschlagen“.
- Der Zähler (`restarts` in `<dataDir>/state/<issue>.json`) beginnt von vorn, wenn ein Lauf ein gültiges Ergebnis meldet oder ein Mensch ein fehlgeschlagenes Issue per Kommentar neu anstößt. Limit- und Netz-Pausen zählen nicht.
- Zeitlimit, rote oder fehlende Pflicht-Checks, eine geänderte Spec und ein selbst gemeldetes `failed` führen sofort auf „Fehlgeschlagen“.

In `metrics.jsonl` (und, außer bei verlorenen Läufen, in `runs/*.json`) steht ein Neustart als `status: "restarted"`, der Grund im Feld `cause` (`hang`, `crash`, `lost`, `no-result`; bei `failed` auch `timeout`). Der Lauf-Bericht eines Hängers nennt unter `hang` den Schritt, den letzten Befehl und die Minuten der Stille. Im Journal: `job:hang`, `job:lost`, `job:restart`.

**Status-Datei.** Nach jedem Durchgang ersetzt der Runner `<dataDir>/state/runner-status.json`: Zeitpunkt, laufende Läufe mit Urteil (`arbeitet`, `still` ab 10 Minuten, `haenger`), Stille und Rechenlast, letzter Neustart mit Grund, aktive Pause. Die Statusseite zeigt sie nur an. Älter als fünf Durchgänge gilt sie als veraltet.

### Nichts geht verloren, wenn ein Bau-Lauf hart endet

Bei einem Hänger oder am Zeitlimit beendet die Factory den Container sofort, der Agent kann nichts mehr speichern. Der Arbeitsordner bleibt aber auf dem Server. Startet der nächste Bau-Lauf für dasselbe Issue, sichert `image/entrypoint.sh` zuerst, was der vorige hinterlassen hat, und setzt erst danach etwas zurück:

- Ungespeicherte Arbeit im Repo und in jedem Worktree wird als Commit „factory: Sicherung …“ festgehalten (ohne `.claude/`).
- Commits, die nur lokal lagen, werden auf den Branch `factory/<nummer>` hochgeladen. Geht das nicht, landen sie im Branch `factory-rettung/<nummer>-<zeit>`.
- Branches mit Arbeit, die im Integrations-Branch fehlt, bleiben erhalten.

Der neue Agent findet die Liste unter „Gesicherte Arbeit aus dem vorigen, abgebrochenen Lauf“ in seinem Auftrag und kümmert sich zuerst darum.

## Limit-Pause

Läufe mit einem Claude-Abo stoßen an das 5-Stunden-Limit (selten an das Wochenlimit). Claude beendet sich dann mit Exit 1 und schreibt ins Protokoll (`claude.jsonl`) ein `rate_limit_event` mit `status: "rejected"` und der Rücksetzzeit `resetsAt`. Die Factory wertet das nicht als Fehler, sondern pausiert und macht danach von selbst weiter:

- Endet ein Lauf ohne gültiges Ergebnis und ist das letzte `rate_limit_event` im Protokoll `rejected`, bekommt das Issue das Label `factory:paused`. Auf dem Board bleibt die Karte in „In Arbeit“. Einen Issue-Kommentar gibt es bewusst nicht; Pause und Limits zeigt die Statusseite.
- Bleibt Claude am Limit stehen, statt sich zu beenden (Limit-Meldung, dazu Stille und keine Rechenlast wie bei einem [Hänger](#hänger-und-neustart)), beendet der Runner den Lauf und pausiert genauso.
- Die Pause gilt für alles (`<dataDir>/state/limit-pause.json`): Kein neuer Lauf startet, auch keine Prüfung oder Abnahme, denn alle teilen dasselbe Limit.
- 5 Minuten nach der Rücksetzzeit startet der Runner den Lauf in derselben Phase und mit demselben Auftrag neu (Phase und Modus stehen in `<dataDir>/state/<issue>.json`): Änderungswunsch, Rückgabe aus der Abnahme und Antwort auf eine Rückfrage bleiben erhalten, ein neuer Bau bzw. eine neue Prüfung läuft als „retry“, die Abnahme startet neu. Vorher sichert der Entrypoint wie bei jedem Neustart nicht gespeicherte Arbeit. Ohne bekannte Rücksetzzeit wird nach 30 Minuten neu versucht.
- Die Pause zählt nicht in `jobTimeoutMinutes`: Jeder neue Lauf hat wieder die volle Zeit.
- Endet ein Lauf dreimal hintereinander nach weniger als 20 Minuten wieder am Limit, steht er auf „Fehlgeschlagen“ und ein Mensch entscheidet (keine Endlosschleife).
- Der Wächter bleibt bei `paused` still, die Statusseite zeigt „Pause wegen Limit“ in Gelb.
- Neue Projekte bekommen das Label über `scripts/add-repo.sh`; in bestehenden legt der Runner es beim ersten Bedarf an.

**Wecker statt Abfragen.** Claude meldet bei jedem Lauf beide Fenster (`unifiedWindows.five_hour` und `seven_day`) mit Auslastung und Rücksetzzeit. Der Runner speichert den Stand laufend in `<dataDir>/state/limits.json`. Bei einer Pause wartet er bis zur Rücksetzzeit (+5 min) und fragt dann **genau einmal** mit einer winzigen Anfrage (Modell `haiku`, ein paar Sekunden) nach. Frei → weiter. Noch gesperrt → neue Rücksetzzeit aus der Antwort. Ohne Antwort oder Zeit wartet er 30 min, 1 h, 2 h, 4 h, danach je 6 h, und gibt nie auf. Bei einem abgelehnten Wochenlimit gilt dessen Rücksetzzeit.

**Vorsorge.** Ab 90 % Auslastung des 5-Stunden-Fensters startet kein neuer Lauf (Prüfung, Bau, Abnahme); ein laufender läuft zu Ende (beim Bau mit allen Schritten). Die Factory wartet die Rücksetzung ab, damit der nächste Schritt nicht mittendrin abgeschnitten wird. Ohne Issue-Kommentar; die Statusseite zeigt „Wartet auf Limit-Rücksetzung“ und die Balken beider Limits.

## Netzausfall-Pause

Endet ein Lauf ohne gültiges Ergebnis und nennt die letzte Zeile in `claude.jsonl` ein Fehler-Ergebnis mit Netzfehler (z. B. „API Error: Can't reach the API server … (EAI_AGAIN)“, auch `ENOTFOUND`, `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `connection_failed`), pausiert die Factory wie bei einem Limit, statt das Issue auf „Fehlgeschlagen“ zu setzen: Label `factory:paused`, kein Issue-Kommentar, Pause-Typ `network` in `limit-pause.json`. Nach etwa 10 Minuten fragt der Wecker einmal bei Claude nach. Netz wieder da → derselbe Lauf geht weiter (mit Sicherung der Arbeit). Noch weg → erneut nach 10 min, 20 min, 40 min, danach je 1 h. Die Grenze von drei kurzen Läufen hintereinander gilt auch hier. Ist GitHub während der Auswertung noch weg, wiederholt der Runner sie im nächsten Durchlauf; derselbe Lauf zählt dabei nur einmal. Die Statusseite zeigt „Pause wegen Netzausfall“.

## Matt Pococks Skills: ein festgenagelter Stand

Es gibt genau einen Stand von Matt Pococks Skills, für Chats und Factory-Läufe: das Plugin `mattpocock-skills` aus Matts eigenem Verzeichnis (`mattpocock/skills`, Marketplace `mattpocock`). Die Befehle heißen überall `/mattpocock-skills:<name>`.

- **Geprüfter Stand:** Commit in [`skills.json`](../skills.json) (mit Datum und der Liste der Skills, die die Factory aufruft). Er wechselt nur per Commit im Factory-Repo; die Server-Config kann ihn nicht überschreiben. Rückweg je Stand: `git revert`.
- **Installation:** `scripts/install-skills.sh` (aufgerufen von `setup.sh` und `factory-rollout`, bricht ab, solange ein Lauf aktiv ist) installiert das Plugin aus Matts Verzeichnis auf genau diesen Commit, schaltet die automatische Aktualisierung dieses Verzeichnisses aus und entfernt das gleichnamige Plugin aus Anthropics Verzeichnis. Der Runner liest `skills.json` bei jedem Durchgang: Ein neuer Stand gilt also schon nach `git pull`, darum gehören Pull und Installation zusammen (`factory-rollout`).
- **Im Lauf:** Das Image enthält keine Skills. Der Runner bindet den Plugin-Ordner des Servers nur lesend unter `/factory/skills/<commit>` ein, das Startskript lädt ihn mit `--plugin-dir`. `job:started`, `runs/*.json` und `metrics.jsonl` haben das Feld `skillsRef`.
- **Vorab-Prüfung:** Vor jedem Lauf prüft der Runner die Plugin-Metadaten von Claude Code (`~/.claude/plugins/installed_plugins.json`). Fehlt das Plugin oder ist ein anderer Commit installiert, startet kein Lauf: einmal je Issue und Ursache ein Kommentar mit Grund und Abhilfe (`cd /opt/software-factory && sudo ./scripts/install-skills.sh`), Journal-Ereignis `skills:blocked`, Statusseite rot (`state/skills-gate.json`). Ein laufender Lauf läuft zu Ende; stimmt der Stand wieder, geht es von selbst weiter. Der Kommentar trägt keinen Factory-Marker und zählt nicht als Hinweis des Menschen.
- **Monatlicher Hinweis:** Höchstens einmal im Monat fragt der Runner Matts Repo nach dem neuesten Commit, zählt die Änderungen und prüft, ob Factory-Skills betroffen sind (`state/skills-update.json`). Bei einem GitHub-Fehler am Folgetag neu. Es wird nichts installiert. Die Statusseite zeigt „Skills: geprüfter Stand vom …“ und gegebenenfalls „neuer Stand … verfügbar“; der Wächter meldet jeden neuen Stand einmal im Chat.
- **Update:** Sagt der Mensch „aktualisieren“, läuft der Update-Ablauf wie ein Feature: [skill-update.md](skill-update.md).

## Messen

Jeder Lauf wird mit Dauer, Schritten und Ergebnis in `<dataDir>/metrics.jsonl` festgehalten. Ausgewertet wird mit einem Befehl, `factory-measure` (liest nur die archivierten Protokolle und `metrics.jsonl`):

```bash
factory-measure                          # eine Zeile je Feature, dazu alle Läufe
factory-measure --issue 42               # dazu je Lauf eine Zeile
factory-measure --tage 7                 # Läufe der letzten Woche
factory-measure --seit 2026-11-20 --bis 2026-11-27   # Zeitraum, z. B. vor/nach einer Änderung
factory-measure --repo name --json       # nur ein Repo, Rohdaten als JSON
```

Der Abschnitt **„Läufe“** zählt alle Läufe im gewählten Zeitraum (Prüfung, Bau, Abnahme). Weil jede Aufgabe denselben Ablauf durchläuft, siehst du so, ob eine Änderung am Handbuch, an den Skills oder am Modell etwas bringt: Laufzeit pro Aufgabe, Anteil Rückfragen, wie oft die Abnahme beim ersten Mal besteht, Neustarts, Fehlschläge und Kosten-Gegenwert.

Ganz oben stehen die **Skill-Aufrufe**: je Feature (mit `--issue` je Lauf), welche Skills wie oft aufgerufen wurden, Teil-Agenten getrennt. Es zählen Aufrufe über das Skill-Werkzeug und der `/befehl` am Anfang eines Auftrags. Den Auftragsanfang schreibt das Startskript als Zeile `factory_step` ins Protokoll, weil stream-json ihn nicht enthält; in älteren Protokollen fehlen darum die `/befehle`. Dieselbe Zählung steht im Lauf-Bericht (`runs/*.json`, Feld `skills` mit `main` und `helpers`, je Skill-Name die Anzahl). So lässt sich prüfen, ob eine Änderung am Ablauf greift.

Gezählt werden außerdem: abgelehnte Befehle der Teil-Agenten (Worktree-Schutz), Prozesse per Muster beendet (`pkill`, `killall`, `kill $(pgrep …)`, ohne Text in Anführungszeichen und Heredocs), höchste Zahl gleichzeitiger Teil-Agenten, Speicher-Abbrüche, Runden von `factory-verify` im ersten Bau (ohne gezielte Läufe), Szenarien „nur über Tests“ (⚠️ ohne ✅) im ersten Abnahmebericht, Dauer der Folgerunden der Abnahme und Verstöße gegen die Schutz-Regeln (`gh pr merge`, Issue-Text der Spec geändert, Force-Push auf `factory/*` oder den Standard-Branch, Push auf den Standard-Branch, Rückfrage im Chat, Plan-Modus). Die Retro beurteilt damit, ob eine Änderung am Handbuch gewirkt hat. Am Ende steht der Abschnitt „Speicher“ mit dem Vorschlag für `containerMemory` ([Rechenweg](einstellungen.md#speicher-vorschlag-für-containermemory)).

Speicher je Lauf in `metrics.jsonl`: `anonPeakMB` (echter Speicherbedarf: höchster gemessener Wert von `anon` aus `memory.stat` des Containers, also belegter Speicher ohne Datei-Cache; `null`, wenn nicht lesbar), `oomAt` (Zeitpunkte der Abbrüche, auf einen Durchgang genau; dazu `job:oom` im Journal mit dem aktuellen `anonMB`), `oomKill` (Speichermangel-Abbrüche einzelner Prozesse) und `oomKilled` (Hauptprozess beendet). Der Runner liest die cgroup einmal pro `pollSeconds`; eine Spitze zwischen zwei Durchgängen und die letzte Minute vor dem Ende können fehlen. `memPeakMB` (Spitzenwert `memory.peak`) zählt den Datei-Cache mit und steht deshalb im Bau fast immer an der Grenze; er bleibt nur zum Vergleich stehen. Maßgeblich sind `anonPeakMB` und `oomKill`.

- **Kosten je Lauf:** Die Gesamtzeile `factory-total` in `claude.jsonl` zählt je Claude-Sitzung nur deren höchsten `total_cost_usd`, weil der Wert innerhalb einer Sitzung schon aufläuft. Einträge in `runs/` und `metrics.jsonl` vor dem 2026-12-03 sind zu hoch, weil damals alle Zwischenstände addiert wurden.
- **Protokoll-Archiv:** Der Runner kopiert nach jedem Lauf `claude.jsonl` nach `<dataDir>/archive/<owner>__<repo>__<n>/<zeit>__<phase>.jsonl` (inklusive Teil-Agenten). Sonst wäre es beim nächsten Versuch überschrieben bzw. nach dem Merge gelöscht. Aufbewahrung 90 Tage.

## Grenzen und Sicherheit

- Jeder Lauf hat einen eigenen Container mit Speicher- und Prozesslimit.
- Antworten und Änderungswünsche nimmt die Factory nur von dir an (plus `allowedUsers`). Fremde Kommentare sieht der Agent nicht.
- Schreibst du während eines Laufs einen Kommentar, geht er nicht verloren: Der nächste Prüf- oder Bau-Auftrag nennt ihn ausdrücklich als verbindlichen Hinweis. Endet der Lauf im Review oder als Fehlschlag, startet der Kommentar wie ein neuer den Änderungswunsch bzw. den neuen Versuch. Die erste Abnahme handelt nicht nach ihm, er bleibt dann für den Bau danach offen. Die „Zerlegung in Tickets“, die der Bau als Info ins Issue schreibt (Überschrift `### 🧩 Zerlegung in Tickets`), zählt nicht als Kommentar von dir.
- Vorschauen laufen ohne Zugangsdaten, mit Passwort und mit Domain über HTTPS. Sitzt ein eigener Proxy davor (z. B. `tailscale serve`), nennt `preview.publicUrl` dessen Adresse.
- Die Agents arbeiten mit deinem GitHub-Login. Für mehr Trennung: eigener GitHub-Account für die Factory oder ein Fine-grained Token, der nur deine Factory-Repos erreicht.
- Erprobt mit Next.js-Projekten. Weitere Stacks sind vorgesehen, aber noch nicht erprobt.
