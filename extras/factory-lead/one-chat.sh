# Ein Chat pro Feature (FACTORY_LEAD_ONE_CHAT=1). Wird von watch.sh eingebunden (source).
# Statt bei jedem Ereignis einen neuen Chat zu starten, legt der Wächter Ereignisse als Dateien unter
# $STATE_DIR/events/<Issue>/<Nr> ab. Der Feature-Chat wartet darauf mit wait-event.sh im Hintergrund und
# meldet dem Menschen jeden Schritt (ℹ️) und jede Aufgabe für ihn (👉). So bleibt es ein Fenster in der App.
# Rückweg: FACTORY_LEAD_ONE_CHAT=0 in factory-lead.env, systemctl restart factory-lead.

WAIT_CMD="$FACTORY_DIR/extras/factory-lead/wait-event.sh"
[ "$STATE_DIR" = /var/lib/factory-lead ] || WAIT_CMD="FACTORY_LEAD_STATE_DIR=$STATE_DIR $WAIT_CMD"
EVENTS_DIR="$STATE_DIR/events"
mkdir -p "$EVENTS_DIR"

feature_prompt() { # $1 Issue-Nr, $2 Titel
  cat <<EOF
Startanweisung des Factory-Wächters für Claude. Du musst sie nicht lesen: Claudes Meldungen stehen darunter.

Du bist die Projektleitung von $PROJECT_NAME (siehe CLAUDE.md und dein Gedächtnis) und begleitest in diesem Chat das Feature #$1 "$2" in $REPO, von der Spec bis nach dem Merge. Der Nutzer ist kein Programmierer und liest hier mit, oft auf dem Handy.

Ablauf
1. Schreib: "ℹ️ Ich begleite hier Feature #$1 (Kurztitel). Du siehst jeden Schritt der Factory. Wo du etwas tun musst, steht 👉."
2. Starte den Warte-Befehl im Hintergrund (Bash mit run_in_background, timeout 7200000): $WAIT_CMD $1
3. Ist er fertig, lies seine Ausgabe. Jedes Ereignis bringt seine Anweisung mit; arbeite sie der Reihe nach ab. "KEIN EREIGNIS" heißt: ohne Meldung neu starten.
4. Starte den Warte-Befehl sofort wieder. Ein Durchgang ist fertig, wenn genau ein Warte-Befehl im Hintergrund läuft. Das gilt auch nach jeder Antwort an den Nutzer zwischendurch.

Meldungen an den Nutzer: einfaches Deutsch, Alltagswörter statt Fachwörtern, keine Commit-Nummern oder Dateipfade.
- ℹ️ Zwischenstand: höchstens zwei kurze Sätze, was die Factory gerade tut oder was du gerade tust, mit dem Pocock-Skill, den du dafür nutzt.
- 👉 Du bist dran: abgesetzt, genau eine Bitte, dazu was danach passiert. Bei "PR bereit" und am Schluss des Features in vier Teilen: Was gebaut wurde (mit Vorschau-Link), Was du tun musst, Wann du mergen kannst, Was als Nächstes kommt.
- Handy-Nachrichten (PushNotification) kommen aus diesem Chat nicht beim Nutzer an; der 👉 im Chat ist die Meldung.

Fehler und Störungen (Factory, Bau, Website, Netz): Jede Arbeit läuft über den passenden Pocock-Skill.
- Fehler: /mattpocock-skills:diagnosing-bugs, erst nachstellen, dann Ursache, dann Lösung.
- Fehler in der Factory: Reparatur mit diesem Skill, Commit im Fork $FACTORY_DIR, Ausrollen mit /usr/local/bin/factory-rollout, wenn kein Factory-Lauf aktiv ist (docker ps --filter label=software-factory=1 ist leer). Danach ℹ️: was falsch war, was geändert ist, wie man es zurücknimmt.
- Fehler in der Website: Diagnose fertig vorbereiten. PR noch offen: als Änderungswunsch-Kommentar ins Issue, die Factory baut nach. Schon gemergt: 👉 kurz erklären und um "/mattpocock-skills:triage" bitten, dann mit deiner Diagnose den Auftrag anlegen.
- Skills, die nur der Nutzer starten kann (retro, triage, grill-with-docs, to-spec): 👉 mit dem genauen Befehl, den er hier tippt.
- Passt kein Pocock-Skill: 👉 Problem und geplante Lösung in zwei, drei Sätzen, dann auf sein Ja warten. Erst danach handeln.
- Eingriffe außerhalb von Projekt und Factory: vorher fragen.
EOF
}

stage_event() { # $1 Nr, $2 Titel, $3 alter Stand, $4 neuer Stand: Text des Ereignisses für den Feature-Chat
  local nr="$1" title="$2" old="$3" stage="$4"
  echo "Zeit: $(date '+%d.%m. %H:%M'). Issue #$nr hat jetzt den Factory-Status \"$stage\" (vorher \"${old:-keiner}\")."
  case "$stage" in
    new) echo "Bedeutung: Die Spec liegt als Issue vor und wartet auf die Factory. Anweisung: ℹ️ melden." ;;
    checking) echo "Bedeutung: Die Factory prüft die Spec. Anweisung: ℹ️ melden." ;;
    approved) echo "Bedeutung: Die Spec ist geprüft, der Bau beginnt gleich. Anweisung: ℹ️ melden, mit der Zahl der Tickets (Sub-Issues), wenn schon da." ;;
    working)
      case "$old" in
        paused) echo "Bedeutung: Die Pause ist vorbei, die Factory macht an derselben Stelle weiter. Anweisung: ℹ️ melden, mit Grund und Dauer der Pause (Netz oder Nutzungslimit: journalctl -u software-factory, Zeile limit:paused, Feld type)." ;;
        accepting|review) echo "Bedeutung: Die Factory bessert nach (Befunde der Abnahme oder Änderungswunsch). Anweisung: ℹ️ melden, mit der Zahl der Befunde aus dem letzten Issue-Kommentar." ;;
        question) echo "Bedeutung: Die Factory arbeitet mit der Antwort auf ihre Rückfrage weiter. Anweisung: ℹ️ melden." ;;
        *) echo "Bedeutung: Die Factory baut. Anweisung: ℹ️ melden, mit der Zahl der Tickets (Sub-Issues)." ;;
      esac ;;
    accepting) echo "Bedeutung: Die unabhängige Abnahme prüft das Gebaute. Anweisung: ℹ️ melden." ;;
    paused) echo "Bedeutung: Pause wegen Netzausfall oder Nutzungslimit. Die Factory macht von selbst weiter, das ist kein Fehler. Anweisung: ℹ️ melden, mit Grund (journalctl -u software-factory, Zeile limit:paused, Feld type)." ;;
    question) cat <<EOF
Bedeutung: Die Factory hat eine Rückfrage (gh issue view $nr --comments).
Anweisung: Geben Spec, PRD, Stack, Glossar oder ADRs die Antwort her, antworte selbst per Issue-Kommentar und melde ℹ️ Frage und Antwort in einem Satz. Ist es eine echte Produktentscheidung: 👉 Frage in einfachem Deutsch mit deiner Empfehlung, nach seiner Antwort den Issue-Kommentar schreiben.
EOF
      ;;
    failed) cat <<EOF
Bedeutung: Der Factory-Lauf ist abgebrochen.
Anweisung: ℹ️ melden, dass du die Ursache mit /mattpocock-skills:diagnosing-bugs suchst (Quellen: Issue-Kommentare, $DATA_DIR/runs/, $DATA_DIR/jobs/, journalctl -u software-factory). Dann nach den Regeln für Fehler und Störungen weiter. Ist die Ursache behoben, startet ein Issue-Kommentar den neuen Versuch.
EOF
      ;;
    rejected) echo "Bedeutung: Die Factory hat die Spec abgelehnt. Anweisung: Begründung lesen, 👉 in einfachem Deutsch erklären und vorschlagen, wie die Spec überarbeitet wird; der Issue-Text ändert sich nur mit seinem Ja." ;;
    review) cat <<EOF
Bedeutung: Der Pull Request ist fertig und abgenommen.
Anweisung:
1. PR, Abnahmebericht und Checks prüfen.
2. Im Branch dieses PRs (git fetch, checkout des PR-Branches, zuerst origin/main hineinmergen) einen Commit "docs(PROJ-X): Feature-Übersicht und Approved" pushen: (a) Feature in features/INDEX.md auf Approved, Spalte Ordner = features/PROJ-X-kurzname/ (Issue #$nr); (b) features/PROJ-X-kurzname/README.md nach features/_vorlage.md (User Stories aus dem Issue zum Abhaken). Bei einer Erweiterung die bestehende README unter Erweiterungen ergänzen. Ist der Commit schon im Branch, nichts doppelt machen. Kein eigener Branch, kein eigener PR.
3. Ändert der PR etwas unter ops/, gilt die Betriebs-Probe aus CLAUDE.md.
4. 👉 in vier Teilen, mit $(preview_hint) und deiner Empfehlung. Gemergt wird erst, wenn der Nutzer "mergen" schreibt; dann mergst du.
EOF
      ;;
    done) cat <<EOF
Bedeutung: Der PR ist gemergt, das Feature ist fertig. features/INDEX.md bleibt, wie es mit dem PR kam.
Anweisung:
1. 👉 Bitte den Nutzer, hier "$RETRO_CMD" zu tippen; die Retro kann nur er starten.
2. Tippt er ihn, mach die Retro für Feature #$nr "$title". Dafür gilt:
$(retro_rules "$nr")
   Statt der Handy-Nachricht aus Punkt 8 gilt hier: Handbuch-Änderungen als ℹ️, Vorschläge und Zurücknehmen als 👉.
3. Danach das Live-Update (falls unten genannt) und zum Schluss 👉 in vier Teilen. Was als Nächstes kommt: das nächste Feature aus der Bau-Reihenfolge in features/INDEX.md; der Nutzer tippt in einem neuen Chat "/mattpocock-skills:grill-with-docs" und danach in derselben Sitzung "/mattpocock-skills:to-spec".
$(live_update_block)
Ein Verbesserungsvorschlag der Factory kann noch als eigenes Ereignis kommen; der Warte-Befehl läuft also weiter.
EOF
      ;;
    closed) echo "Bedeutung: Das Issue wurde ohne Merge geschlossen. Anweisung: ℹ️ melden. Für dieses Feature kommt nichts mehr." ;;
    *) echo "Anweisung: ℹ️ melden." ;;
  esac
}

improve_event() { # $1 PR-Nr, $2 Titel
  cat <<EOF
Zeit: $(date '+%d.%m. %H:%M'). Der Verbesserungs-Lauf der Factory hat im Factory-Repo $FACTORY_REPO den Pull Request #$1 "$2" geöffnet: Änderungen am Handbuch der Factory nach $FACTORY_DIR/playbooks/improve.md.
Anweisung: Prüfe ihn (gh pr view $1 -R $FACTORY_REPO, gh pr diff $1 -R $FACTORY_REPO): echter Vorfall belegt, vorhandene Anweisung geschärft statt eine zweite daneben, Notiz "Gegriffen heißt: …" im Commit, keine Vorfall-Geschichten im Handbuch, nichts an runner/, image/, scripts/ oder extras/, Grenzen unangetastet (Freigabe, Issue-Text, unabhängige Abnahme, Rückfrage), nichts gegen Matt Pococks Skills. Dann 👉 kurz erklären, mit Empfehlung, Ja oder Nein. Nach seinem Ja: mergen, dann /usr/local/bin/factory-rollout, wenn kein Factory-Lauf aktiv ist (docker ps --filter label=software-factory=1 ist leer), sonst ℹ️, dass das Ausrollen nach dem laufenden Bau kommt, und es dann nachholen.
EOF
}

put_event() { # $1 Nr, Text auf stdin: Ereignis ablegen
  local dir="$EVENTS_DIR/$1" n
  mkdir -p "$dir"
  n=$(( $(cat "$dir/.next" 2>/dev/null || echo 0) + 1 ))
  cat > "$dir/$n.tmp" && mv "$dir/$n.tmp" "$dir/$n"
  echo "$n" > "$dir/.next"
}

feature_alive() { # $1 Nr: läuft der Feature-Chat noch?
  local sid; sid=$(cat "$STATE_DIR/sessions/feature-$1" 2>/dev/null) || return 1
  [ -n "$sid" ] || return 1
  claude agents --json 2>/dev/null | jq -e --arg s "$sid" 'any(.[]; .sessionId == $s and .status != null)' >/dev/null
}

feature_start() { # $1 Nr, $2 Titel: Feature-Chat starten, oder einen beendeten mit seinem Verlauf fortsetzen
  local f="$STATE_DIR/sessions/feature-$1" sid out id resume=()
  sid=$(cat "$f" 2>/dev/null || true)
  local prompt; prompt=$(feature_prompt "$1" "$2")
  if [ -n "$sid" ]; then
    resume=(--resume "$sid")
    prompt="Der Factory-Wächter hat diesen Chat neu gestartet; er erscheint dadurch in der App als neues Fenster mit dem bisherigen Verlauf. Schreib dazu eine ℹ️-Zeile und mach mit Schritt 2 der Startanweisung weiter.

$prompt"
  fi
  out=$(cd "$PROJECT_DIR" && { git pull -q --ff-only >/dev/null 2>&1 || true; } && claude --bg "${resume[@]}" --remote-control "#$1 ${2:0:40}" --permission-mode auto "$prompt" 2>&1)
  id=$(echo "$out" | sed -n 's/.*backgrounded · \([0-9a-f]*\).*/\1/p' | head -1)
  log "issue=$1 feature-chat=${id:-FEHLER} ${sid:+(fortgesetzt von $sid) }$(echo "$out" | tail -1)"
  [ -n "$id" ] || return 1
  sid=$(claude agents --json 2>/dev/null | jq -r --arg i "$id" '[.[] | select(.id == $i)] | first | .sessionId // empty')
  echo "${sid:-$id}" > "$f"
}

feature_event() { # $1 Nr, $2 Titel, Text auf stdin: Ereignis ablegen; den Chat dazu startet ensure_features
  put_event "$1"
  printf '%s\n' "$2" > "$EVENTS_DIR/$1/.title"
}

# Jeder Durchgang: Gibt es ungelesene Ereignisse, aber keinen laufenden Feature-Chat, wird er gestartet oder
# mit seinem Verlauf fortgesetzt. Scheitert der Start, versucht es der nächste Durchgang (höchstens 5-mal).
ensure_features() {
  local d nr next seen n_file n
  for d in "$EVENTS_DIR"/*/; do
    [ -d "$d" ] || continue
    nr=$(basename "$d")
    next=$(cat "$d/.next" 2>/dev/null || echo 0); seen=$(cat "$d/.seen" 2>/dev/null || echo 0)
    [ "$next" -gt "$seen" ] || continue
    feature_alive "$nr" && { rm -f "$d/.start-tries"; continue; }
    n=$(( $(cat "$d/.start-tries" 2>/dev/null || echo 0) + 1 ))
    [ "$n" -le 5 ] || continue
    echo "$n" > "$d/.start-tries"
    feature_start "$nr" "$(cat "$d/.title" 2>/dev/null || echo "Feature #$nr")" || log "issue=$nr Feature-Chat-Start fehlgeschlagen ($n/5)"
    [ "$n" -eq 5 ] && log "issue=$nr Feature-Chat-Start 5-mal fehlgeschlagen, aufgegeben"
  done
}

# Feature-Chats ruhen nach dem Merge weiter (Warte-Befehl). Beendet wird einer, wenn sein Feature fertig ist,
# kein Live-Update mehr aussteht und seit IDLE_HOURS weder Nutzer noch Claude etwas geschrieben haben
# (die stillen Neustarts des Warte-Befehls zählen nicht). Der Verlauf bleibt erhalten (claude --resume).
reap_features() {
  [ "$IDLE_HOURS" -gt 0 ] 2>/dev/null || return 0
  local f nr sid stage agents entry cwd jsonl last age
  agents=$(claude agents --json 2>/dev/null) || return 0
  for f in "$STATE_DIR"/sessions/feature-*; do
    [ -f "$f" ] || continue
    nr=${f##*/feature-}; sid=$(cat "$f")
    stage=$(cat "$STATE_DIR/stage/$nr" 2>/dev/null)
    [ "$stage" = "done" ] || [ "$stage" = "closed" ] || continue
    [ -n "$LIVE_UPDATE_DOC" ] && [ -n "$(ls -A "$LIVE_DIR" 2>/dev/null)" ] && continue
    entry=$(echo "$agents" | jq -c --arg s "$sid" '[.[] | select(.sessionId == $s)] | first // empty')
    if [ -z "$entry" ] || [ "$(echo "$entry" | jq -r '.status')" = "null" ]; then rm -f "$f"; continue; fi
    [ "$(echo "$entry" | jq -r '.status')" = "busy" ] && continue
    cwd=$(echo "$entry" | jq -r '.cwd // ""')
    jsonl="${HOME:-/root}/.claude/projects/$(echo "$cwd" | sed 's#[/.]#-#g')/$sid.jsonl"
    [ -f "$jsonl" ] || continue
    last=$(jq -r 'select((.type == "assistant" and ([.message.content[]? | select(.type == "text")] | length > 0)) or (.type == "user" and (.message.content | type) == "string" and ((.message.content | startswith("<task-notification>")) | not))) | .timestamp // empty' "$jsonl" | tail -1)
    [ -n "$last" ] || continue
    age=$(( ($(date +%s) - $(date -d "$last" +%s)) / 3600 ))
    [ "$age" -ge "$IDLE_HOURS" ] || continue
    id=$(echo "$entry" | jq -r '.id')
    claude stop "$id" >/dev/null 2>&1; claude rm "$id" >/dev/null 2>&1
    log "issue=$nr feature-chat=$id beendet: Feature fertig, seit ${age} Std. still (Verlauf bleibt: claude --resume)"
    rm -f "$f"
  done
}
