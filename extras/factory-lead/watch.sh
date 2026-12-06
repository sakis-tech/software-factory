#!/usr/bin/env bash
# Factory-Leitung: beobachtet jede Minute die Factory-Issues und startet bei Bedarf
# einen Projektleiter-Chat (Claude mit Remote Control, sichtbar in der Claude-App).
# Einstellungen: /etc/software-factory/factory-lead.env (Vorlage: factory-lead.env.example)
set -u
: "${FACTORY_LEAD_REPO:?FACTORY_LEAD_REPO fehlt (z. B. owner/repo)}"
: "${FACTORY_LEAD_PROJECT_DIR:?FACTORY_LEAD_PROJECT_DIR fehlt (lokaler Klon des Projekts)}"
REPO="$FACTORY_LEAD_REPO"
PROJECT_DIR="$FACTORY_LEAD_PROJECT_DIR"
PROJECT_NAME="${FACTORY_LEAD_PROJECT_NAME:-$REPO}"
PREVIEW_URL="${FACTORY_LEAD_PREVIEW_URL:-}"
STATE_DIR="${FACTORY_LEAD_STATE_DIR:-/var/lib/factory-lead}"
INTERVAL="${FACTORY_LEAD_INTERVAL:-60}"
FACTORY_DIR="${FACTORY_DIR:-/opt/software-factory}"
# Factory-Repo (Fork), in dem der Verbesserungs-Lauf seine Vorschläge als PR öffnet. Leer = nicht beobachten.
FACTORY_REPO="${FACTORY_LEAD_FACTORY_REPO:-}"
# /retro nach jedem Merge (Pococks Skill, Name des Plugin-Befehls). Leer = aus.
RETRO_CMD="${FACTORY_LEAD_RETRO_CMD-/mattpocock-skills:retro}"
DATA_DIR="${FACTORY_DATA_DIR:-/var/lib/software-factory}"
# Retro- und Verbesserungs-Chats beenden, wenn sie so viele Stunden ruhen (Plan 3.4/1.2: jeder hält ~0,4 GB Speicher).
# Der Gesprächsverlauf bleibt erhalten (claude --resume). 0 = nie beenden.
IDLE_HOURS="${FACTORY_LEAD_IDLE_HOURS:-6}"
# Live-Update nach dem Merge: Datei im Projekt, die beschreibt, wie ein Update eingespielt wird (z. B. docs/betrieb.md).
# Gesetzt: Der Retro-Chat erinnert ans Einspielen und bleibt offen, bis der Mensch "Update eingespielt" schreibt.
# Leer = aus.
LIVE_UPDATE_DOC="${FACTORY_LEAD_LIVE_UPDATE_DOC:-}"
LIVE_DIR="$STATE_DIR/live-pending"
# Ein Chat pro Feature: 1 = ein Chat begleitet jedes Feature von der Spec bis nach dem Merge (one-chat.sh),
# 0 = je Ereignis ein eigener Chat (bisheriger Ablauf). Rückweg: auf 0 setzen, systemctl restart factory-lead.
ONE_CHAT="${FACTORY_LEAD_ONE_CHAT:-0}"
mkdir -p "$STATE_DIR/stage" "$STATE_DIR/sessions" "$STATE_DIR/improve-prs" "$LIVE_DIR"
log() { echo "$(date -Is) $*"; }

preview_hint() {
  if [ -n "$PREVIEW_URL" ]; then echo "Vorschau-Link: $PREVIEW_URL (nicht localhost:4001)"
  else echo "Vorschau-Link aus dem Issue bzw. PR"; fi
}

prompt_for() { # $1 Issue-Nr, $2 Titel, $3 Status
  cat <<EOF
Du bist die Projektleitung von $PROJECT_NAME (siehe CLAUDE.md und dein Gedächtnis). Dieser Chat wurde automatisch vom Factory-Wächter gestartet.

Ereignis: Issue #$1 "$2" in $REPO hat jetzt den Factory-Status "$3".

Lies das Issue samt Kommentaren (gh issue view $1 --comments) und handle als Projektleiter:
- question (Rückfrage): Beantworte sie selbst per Issue-Kommentar, wenn Spec, PRD, Stack, Glossar oder ADRs die Antwort hergeben. Nur bei echten Produktentscheidungen den Nutzer hier im Chat fragen (einfaches Deutsch) und danach antworten.
- failed (abgebrochen): Ursache suchen (Kommentar, /var/lib/software-factory/runs/, /var/lib/software-factory/jobs/, journalctl -u software-factory), beheben, wenn es im Rahmen der Factory geht, und per Issue-Kommentar einen neuen Versuch starten. Eingriffe außerhalb des Projekts und der Factory vorher mit dem Nutzer klären.
- rejected (abgelehnt): Begründung lesen, Spec mit dem Nutzer überarbeiten.
- review (PR bereit): PR, Abnahmebericht und Checks prüfen und dem Nutzer hier kurz auf Deutsch zusammenfassen: was gebaut wurde, ob alles grün ist, $(preview_hint), deine Empfehlung. Gemergt wird nur, wenn der Nutzer zustimmt. Mach vorher im Branch dieses PRs (git fetch, checkout des PR-Branches, zuerst origin/main hineinmergen, damit features/INDEX.md und die READMEs aktuell sind und der PR konfliktfrei bleibt) einen Commit "docs(PROJ-X): Feature-Übersicht und Approved" und push ihn, damit alles mit dem einen Merge mitkommt: (a) Feature in features/INDEX.md auf Approved, Spalte Ordner = features/PROJ-X-kurzname/ (Issue #N); (b) features/PROJ-X-kurzname/README.md nach features/_vorlage.md schreiben (falls die Vorlage fehlt: Worum es geht, User Stories aus dem Issue als Liste zum Abhaken, [x] gebaut, [ ] nicht gebaut mit Grund, Entscheidungen, Nicht enthalten, Erweiterungen). Ist das Issue eine Erweiterung eines schon fertigen Features, ergänze dessen bestehende README unter Erweiterungen statt einen neuen Ordner anzulegen. Lege dafür nie einen eigenen Branch oder PR an.
- Nach einem Merge: features/INDEX.md nicht mehr ändern (Status kam mit dem PR). Kein zusätzlicher Branch, kein zusätzlicher PR.
Schreibe am Ende eine kurze Zusammenfassung für den Nutzer in diesen Chat. Braucht es den Nutzer (Freigabe, Entscheidung), schick ihm zusätzlich eine Push-Benachrichtigung aufs Handy (Tool PushNotification, per ToolSearch laden), damit er es unterwegs mitbekommt.
Nach einem Merge: Schlag dem Nutzer das nächste Feature aus der Bau-Reihenfolge in features/INDEX.md vor und bitte ihn, in einem neuen Chat "/mattpocock-skills:grill-with-docs" einzugeben und danach in derselben Sitzung "/mattpocock-skills:to-spec" (Ablauf laut $FACTORY_DIR/docs/pocock-workflow.md). Beide Befehle kann nur er starten. /to-factory und /write-spec werden nicht mehr verwendet.
EOF
}

live_update_block() { # Hinweis aufs Live-Update für den Retro-Chat; leer, wenn aus oder nichts offen
  [ -n "$LIVE_UPDATE_DOC" ] || return 0
  local open; open=$(cd "$LIVE_DIR" && for n in *; do [ -f "$n" ] && echo "#$n $(cat "$n")"; done)
  [ -n "$open" ] || return 0
  cat <<EOF
ZUM SCHLUSS, nach der Retro: Live-Update. Diese gemergten Features sind noch nicht auf dem Live-Server:
$open
Mach zuerst die Retro wie gewohnt. Sag dem Nutzer danach, als letzten Teil deiner Schluss-Zusammenfassung, in einfachem Deutsch, was er tun soll: die Schritte aus $LIVE_UPDATE_DOC (Abschnitt Update), dazu, was er nach dem Update auf der Live-Seite prüfen soll (aus den Issues oben, je Feature ein bis zwei Punkte). Ein Update spielt immer den neuesten Stand ein, also alle oben genannten Features auf einmal. Schließ mit dem Satz: Wenn das Update eingespielt und geprüft ist, tippe hier „Update eingespielt“.
Schreibt der Nutzer „Update eingespielt“ (oder sinngemäß), lösche alle Dateien in $LIVE_DIR (rm -f $LIVE_DIR/*) und bestätige ihm kurz, dass der Chat danach automatisch archiviert wird. Meldet er dabei einen Fehler, lösch nichts, sondern hilf ihm erst.
Solange die Dateien da sind, wird dieser Chat nicht automatisch beendet. Nimm die Bitte, nach dem Update „Update eingespielt“ zu tippen, auch in die Push-Benachrichtigung auf (die gibt es dann immer). Schreibt der Nutzer schon vorher „Update eingespielt“, gilt dasselbe.

EOF
}

retro_prompt() { # $1 Issue-Nr, $2 Titel
  cat <<EOF
$RETRO_CMD Retrospektive für das gerade gemergte Feature #$1 "$2" in $REPO. Dieser Chat wurde nach dem Merge automatisch vom Factory-Wächter gestartet.

$(retro_rules "$1")
Schreib am Ende eine kurze Zusammenfassung in diesen Chat. Schlag dem Nutzer danach das nächste Feature aus der Bau-Reihenfolge in features/INDEX.md vor und bitte ihn, in einem neuen Chat "/mattpocock-skills:grill-with-docs" einzugeben und danach in derselben Sitzung "/mattpocock-skills:to-spec". Beide Befehle kann nur er starten.

$(live_update_block)
EOF
}

retro_rules() { # $1 Issue-Nr: Quellen und Zusatzregeln der Retro (eine Quelle für beide Abläufe)
  local key="${REPO//\//__}__$1"
  cat <<EOF
Die Sitzungen, um die es geht, sind die Factory-Läufe dieses Features (nicht dieser Chat):
- Protokolle je Lauf, inklusive Teil-Agenten: $DATA_DIR/archive/$key/*.jsonl (stream-json von claude -p; Teil-Agenten erkennst du an parent_tool_use_id). Fehlt das Archiv (ältere Features), nimm die übrigen Quellen.
- Zusammenfassungen je Lauf: $DATA_DIR/runs/*__${key}__*.json (Ergebnis, Fehlertext, Dauer, Kosten-Gegenwert)
- Zahlen: /usr/local/bin/factory-measure (Mess-Werkzeug, liest nur Protokolle; --help zeigt die Aufrufe)
- Issue #$1 samt Kommentaren und Sub-Issues, der gemergte PR samt Abnahmebericht und Änderungswünschen (gh)
Das Projekt ist der Arbeitsordner hier, die Factory liegt unter $FACTORY_DIR.

Für diese Retro gelten zusätzlich zum Skill diese Regeln. Sie gehen dem Skill vor.
Handbuch heißt: die Anweisungstexte für die Agenten. In der Factory alles unter workflows/, stacks/ und playbooks/, im Projekt CLAUDE.md, CODING_STANDARDS.md und docs/stack.md samt den Dateien, auf die es verweist.
1. Zuerst die letzte Änderung beurteilen. Such in beiden Repos den letzten Retro-Commit mit der Zeile "Gegriffen heißt:" (git log --grep "Gegriffen heißt") und prüfe ihn mit Zahlen aus factory-measure an den Läufen seither, nicht nach Eindruck. Gegriffen: bleibt. Kam nicht vor: bleibt. Nicht gegriffen: nicht selbst zurücknehmen, sondern dem Nutzer mit Empfehlung vorlegen; er sagt Ja oder Nein.
2. Das Handbuch änderst du ohne Freigabe, aber nur nach einem echten Vorfall in den Läufen dieses Features. Einer reicht. Schärfe die Anweisung, die schon dazu da ist, statt eine zweite danebenzustellen. Nichts zu tun ist ein gültiges Ergebnis.
3. Schreibweise im Handbuch: nur, was der Agent tun soll, wo nötig mit kurzem "weil". Keine Vorfall-Geschichten, keine Issue-Nummern, keine Zahlen aus Läufen. Jede Regel steht an genau einer Stelle.
4. Die Notiz steht in der Commit-Nachricht, nicht im Handbuch: Vorfall, Stelle im Protokoll (Datei und Uhrzeit), eine Zeile "Gegriffen heißt: …" (woran die nächste Retro mit Zahlen erkennt, dass es wirkt). Commits in der Factory "Retro #$1: …" (Fork ist öffentlich: keine Projektnamen, Adressen oder Geheimnisse), im Projekt "chore(retro): …".
5. Nie abschwächen und nie anfassen: Die Factory gibt nie selbst frei. Der Issue-Text (die Spec) wird nie geändert. Die Abnahme bleibt unabhängig. Bei Unklarheit wird gefragt. Neue Aufträge an die Factory (Spec-Issues) legst du nicht an. Die Maschine (runner/, image/, scripts/, extras/ der Factory, /etc/software-factory) änderst du nie.
6. Alles andere (Code, Tests, Lint-Regeln, Test-Einstellungen des Projekts, Maschine) legst du dem Nutzer als Vorschlag vor: nach Schwere sortiert, in einfachem Deutsch (er ist kein Programmierer), je Vorschlag ein Satz Nutzen und deine Empfehlung. Umsetzen erst nach seinem Ja.
7. Ausrollen: Projekt-Änderungen auf main pushen. Factory-Änderungen in $FACTORY_DIR auf main committen und pushen, dann /usr/local/bin/factory-rollout, aber nur, wenn kein Factory-Lauf aktiv ist (docker ps --filter label=software-factory=1 ist leer). Läuft einer, warte darauf (Monitor mit until-Schleife, Zeitgrenze 12 Stunden) und rolle danach aus.
8. Push-Benachrichtigung aufs Handy (Tool PushNotification, per ToolSearch laden) nur, wenn du das Handbuch geändert hast (zur Info: je Änderung ein Satz) oder etwas auf den Nutzer wartet (Zurücknehmen oder Vorschlag, mit Empfehlung, Ja oder Nein). Gab es nichts zu tun, keine Benachrichtigung.
EOF
}

improve_prompt() { # $1 PR-Nr, $2 Titel
  cat <<EOF
Du bist die Projektleitung von $PROJECT_NAME (siehe CLAUDE.md und dein Gedächtnis). Dieser Chat wurde automatisch vom Factory-Wächter gestartet.

Der Verbesserungs-Lauf der Software Factory hat im Factory-Repo $FACTORY_REPO den Pull Request #$1 "$2" geöffnet: Änderungen am Handbuch der Factory nach dem Verbesserungs-Playbook ($FACTORY_DIR/playbooks/improve.md).
Prüfe den PR (gh pr view $1 -R $FACTORY_REPO, gh pr diff $1 -R $FACTORY_REPO): Hält er sich an das Playbook (echter Vorfall belegt, vorhandene Anweisung geschärft statt eine zweite danebengestellt, Notiz mit "Gegriffen heißt: …" im Commit, keine Vorfall-Geschichten im Handbuch, nichts an runner/, image/, scripts/ oder extras/)? Werden Grenzen aufgeweicht (Freigabe, Issue-Text, unabhängige Abnahme, Rückfrage)? Widerspricht etwas Matt Pococks Skills? Fass ihn dem Nutzer kurz in einfachem Deutsch zusammen, mit deiner Empfehlung, und schick ihm eine Push-Benachrichtigung (Tool PushNotification, per ToolSearch laden). Gemergt wird nur, wenn der Nutzer zustimmt. Nach dem Merge: /usr/local/bin/factory-rollout, aber nur, wenn kein Factory-Lauf aktiv ist (docker ps --filter label=software-factory=1 ist leer); sonst dem Nutzer sagen, dass das Ausrollen nach dem laufenden Bau passiert, und es dann nachholen.
EOF
}

start_chat() { # $1 Schlüssel für sessions, $2 Chat-Name, $3 Prompt
  local out id
  out=$(cd "$PROJECT_DIR" && { git pull -q --ff-only >/dev/null 2>&1 || true; } && claude --bg --remote-control "$2" --permission-mode auto "$3" 2>&1)
  id=$(echo "$out" | sed -n 's/.*backgrounded · \([0-9a-f]*\).*/\1/p' | head -1)
  log "chat=${id:-FEHLER} name=\"$2\" $(echo "$out" | tail -1)"
  [ -n "$id" ] || return 1
  echo "$id" >> "$STATE_DIR/sessions/$1"
}

act() { # $1 Nr, $2 Titel, $3 Status
  local name="#$1 $3: ${2:0:40}"
  local out id
  out=$(cd "$PROJECT_DIR" && claude --bg --remote-control "$name" --permission-mode auto "$(prompt_for "$1" "$2" "$3")" 2>&1)
  id=$(echo "$out" | sed -n 's/.*backgrounded · \([0-9a-f]*\).*/\1/p' | head -1)
  log "issue=$1 status=$3 chat=${id:-FEHLER} $(echo "$out" | tail -1)"
  [ -n "$id" ] || return 1
  echo "$id" >> "$STATE_DIR/sessions/$1"
}

# Plan 3.4: Scheitert der Start eines Chats, geht das Ereignis nicht verloren. Der alte Stand wird zurückgeschrieben,
# dann versucht es der nächste Durchgang erneut, höchstens 5-mal je Ereignis.
retry_later() { # $1 Stand-Datei, $2 alter Stand, $3 Ereignis (für Zähler und Log)
  local n_file="$STATE_DIR/retries/$(echo "$3" | tr -c 'a-zA-Z0-9-' '_')" n
  mkdir -p "$STATE_DIR/retries"
  n=$(( $(cat "$n_file" 2>/dev/null || echo 0) + 1 ))
  echo "$n" > "$n_file"
  if [ "$n" -le 5 ]; then
    if [ -n "$2" ]; then echo "$2" > "$1"; else rm -f "$1"; fi
    log "$3: Chat-Start fehlgeschlagen, neuer Versuch im nächsten Durchgang ($n/5)"
  else
    log "$3: Chat-Start 5-mal fehlgeschlagen, aufgegeben"
  fi
}

# Plan 3.4: Retro- und Verbesserungs-Chats ruhen nach ihrer Arbeit und halten Speicher. Beendet wird ein Chat nur,
# wenn Claude Code ihn als ruhend meldet (status idle) und sein Gesprächsprotokoll seit IDLE_HOURS unverändert ist.
# Chats zu offenen Issues (Rückfrage, Review) bleiben, bis das Issue fertig ist (archive).
reap_idle() {
  [ "$IDLE_HOURS" -gt 0 ] 2>/dev/null || return 0
  local agents f id entry status sid cwd jsonl age
  agents=$(claude agents --json 2>/dev/null) || return 0
  for f in "$STATE_DIR"/sessions/retro-* "$STATE_DIR"/sessions/improve; do
    [ -f "$f" ] || continue
    while read -r id; do
      [ -n "$id" ] || continue
      entry=$(echo "$agents" | jq -c --arg id "$id" '[.[] | select(.id == $id)] | first // empty')
      if [ -z "$entry" ]; then sed -i "/^$id\$/d" "$f"; continue; fi  # läuft schon nicht mehr
      status=$(echo "$entry" | jq -r '.status // ""')
      [ "$status" = "busy" ] && continue
      # Live-Update noch nicht bestätigt: Retro-Chat bleibt offen (siehe LIVE_UPDATE_DOC)
      if [ -n "$LIVE_UPDATE_DOC" ] && [ -n "$(ls -A "$LIVE_DIR" 2>/dev/null)" ] && [[ "$(basename "$f")" == retro-* ]]; then continue; fi
      sid=$(echo "$entry" | jq -r '.sessionId // ""'); cwd=$(echo "$entry" | jq -r '.cwd // ""')
      jsonl="${HOME:-/root}/.claude/projects/$(echo "$cwd" | sed 's#[/.]#-#g')/$sid.jsonl"
      [ -f "$jsonl" ] || continue
      age=$(( ($(date +%s) - $(stat -c %Y "$jsonl")) / 3600 ))
      [ "$age" -ge "$IDLE_HOURS" ] || continue
      claude stop "$id" >/dev/null 2>&1; claude rm "$id" >/dev/null 2>&1
      log "chat=$id ($(basename "$f")) beendet: ruht seit ${age} Std. (Verlauf bleibt: claude --resume)"
      sed -i "/^$id\$/d" "$f"
    done < "$f"
    [ -s "$f" ] || rm -f "$f"
  done
}

archive() { # $1 Nr: Chats eines fertigen Issues beenden (Gesprächsverlauf bleibt erhalten)
  local f="$STATE_DIR/sessions/$1" id
  [ -f "$f" ] || return 0
  while read -r id; do claude stop "$id" >/dev/null 2>&1; claude rm "$id" >/dev/null 2>&1; log "issue=$1 chat=$id archiviert"; done < "$f"
  rm -f "$f"
}

# shellcheck source=one-chat.sh
[ "$ONE_CHAT" = 1 ] && . "$(dirname "$0")/one-chat.sh"

first=1
while true; do
  json=$(gh issue list -R "$REPO" --label factory --state all --limit 50 --json number,title,state,stateReason,labels 2>/dev/null) || { sleep "$INTERVAL"; continue; }
  # Achtung: Tab zählt für read als Leerraum, leere Felder fallen weg und verschieben den Rest. Deshalb liefert jq
  # für jedes Feld einen Wert (stateReason "-", wenn leer); stage steht am Ende und darf leer sein.
  while IFS=$'\t' read -r nr state reason title stage; do
    [ -n "$nr" ] || continue
    [ "$state" = "CLOSED" ] && stage="done"
    # Plan 3.4: Ohne Merge geschlossen (nicht geplant, Duplikat) ist kein fertiges Feature: keine Retro.
    [ "$state" = "CLOSED" ] && [ "$reason" != "COMPLETED" ] && stage="closed"
    stage=${stage:-new}
    f="$STATE_DIR/stage/$nr"; old=$(cat "$f" 2>/dev/null || echo "")
    [ "$stage" = "$old" ] && continue
    echo "$stage" > "$f"
    log "issue=$nr $old -> $stage"
    if [ "$first" = 1 ] && [ -z "$old" ]; then continue; fi  # Beim allerersten Start nur merken
    if [ "$ONE_CHAT" = 1 ]; then
      if [ "$stage" = "done" ]; then
        archive "$nr"  # Chats aus dem bisherigen Ablauf, falls noch welche offen sind
        [ -n "$LIVE_UPDATE_DOC" ] && printf '%s\n' "$title" > "$LIVE_DIR/$nr"
        echo "$nr" > "$STATE_DIR/last-done"
      fi
      if [ "$stage" = "closed" ]; then
        archive "$nr"
        [ -f "$STATE_DIR/sessions/feature-$nr" ] || continue  # nie begleitet: kein Chat nur für "geschlossen"
      fi
      stage_event "$nr" "$title" "$old" "$stage" | feature_event "$nr" "$title"
      continue
    fi
    case "$stage" in
      question|failed|rejected|review) act "$nr" "$title" "$stage" || retry_later "$f" "$old" "issue=$nr $stage" ;;
      closed) archive "$nr" ;;
      # paused (Limit-Pause) bewusst still: der Runner macht von selbst weiter, ein Chat würde selbst am Limit scheitern
      done)
        archive "$nr"
        [ -n "$LIVE_UPDATE_DOC" ] && printf '%s\n' "$title" > "$LIVE_DIR/$nr"
        if [ -n "$RETRO_CMD" ]; then
          start_chat "retro-$nr" "#$nr retro: ${title:0:40}" "$(retro_prompt "$nr" "$title")" || retry_later "$f" "$old" "issue=$nr retro"
        fi ;;
    esac
  done < <(echo "$json" | jq -r '.[] | [.number, .state, (.stateReason // "-" | if . == "" then "-" else . end), .title, ([.labels[].name | select(startswith("factory:")) | sub("factory:";"")] | first // "")] | @tsv')
  # Vorschläge des Verbesserungs-Laufs im Factory-Repo: je neuem PR einmal einen Chat
  if [ -n "$FACTORY_REPO" ]; then
    prs=$(gh pr list -R "$FACTORY_REPO" --state open --search "Verbesserung in:title" --json number,title 2>/dev/null) || prs=""
    while IFS=$'\t' read -r pnr ptitle; do
      [ -n "$pnr" ] || continue
      f="$STATE_DIR/improve-prs/$pnr"
      [ -e "$f" ] && continue
      touch "$f"
      if [ "$first" = 1 ]; then log "improve-pr=$pnr schon offen beim Start, nur gemerkt"; continue; fi
      ld=$(cat "$STATE_DIR/last-done" 2>/dev/null || true)
      if [ "$ONE_CHAT" = 1 ] && [ -n "$ld" ] && [ -f "$STATE_DIR/sessions/feature-$ld" ]; then
        improve_event "$pnr" "$ptitle" | feature_event "$ld" "$(cat "$EVENTS_DIR/$ld/.title" 2>/dev/null || echo "Feature #$ld")"
        continue
      fi
      start_chat "improve" "Factory-Verbesserung PR #$pnr" "$(improve_prompt "$pnr" "$ptitle")" || retry_later "$f" "" "improve-pr=$pnr"
    done < <(echo "${prs:-[]}" | jq -r '.[] | select(.title|startswith("Verbesserung")) | [.number, .title] | @tsv')
  fi
  [ "$ONE_CHAT" = 1 ] && ensure_features
  # Ruhende Retro-/Verbesserungs-Chats alle 10 Durchgänge prüfen
  tick=$(( ${tick:-0} + 1 )); [ $(( tick % 10 )) -eq 1 ] && { reap_idle; [ "$ONE_CHAT" = 1 ] && reap_features; }
  first=0
  sleep "$INTERVAL"
done
