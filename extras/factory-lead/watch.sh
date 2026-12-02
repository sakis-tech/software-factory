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
mkdir -p "$STATE_DIR/stage" "$STATE_DIR/sessions" "$STATE_DIR/improve-prs"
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
- review (PR bereit): PR, QA-Bericht und Checks prüfen und dem Nutzer hier kurz auf Deutsch zusammenfassen: was gebaut wurde, ob alles grün ist, $(preview_hint), deine Empfehlung. Gemergt wird nur, wenn der Nutzer zustimmt. Mach vorher im Branch dieses PRs (git fetch, checkout des PR-Branches, zuerst origin/main hineinmergen, damit features/INDEX.md und die READMEs aktuell sind und der PR konfliktfrei bleibt) einen Commit "docs(PROJ-X): Feature-Übersicht und Approved" und push ihn, damit alles mit dem einen Merge mitkommt: (a) Feature in features/INDEX.md auf Approved, Spalte Ordner = features/PROJ-X-kurzname/ (Issue #N); (b) features/PROJ-X-kurzname/README.md nach features/_vorlage.md schreiben (falls die Vorlage fehlt: Worum es geht, User Stories aus dem Issue als Liste zum Abhaken, [x] gebaut, [ ] nicht gebaut mit Grund, Entscheidungen, Nicht enthalten, Erweiterungen). Ist das Issue eine Erweiterung eines schon fertigen Features, ergänze dessen bestehende README unter Erweiterungen statt einen neuen Ordner anzulegen. Lege dafür nie einen eigenen Branch oder PR an.
- Nach einem Merge: features/INDEX.md nicht mehr ändern (Status kam mit dem PR). Kein zusätzlicher Branch, kein zusätzlicher PR.
Schreibe am Ende eine kurze Zusammenfassung für den Nutzer in diesen Chat. Braucht es den Nutzer (Freigabe, Entscheidung), schick ihm zusätzlich eine Push-Benachrichtigung aufs Handy (Tool PushNotification, per ToolSearch laden), damit er es unterwegs mitbekommt.
Nach einem Merge: Schlag dem Nutzer das nächste Feature aus der Bau-Reihenfolge in features/INDEX.md vor und bitte ihn, in einem neuen Chat "/mattpocock-skills:grill-with-docs" einzugeben und danach in derselben Sitzung "/mattpocock-skills:to-spec" (Ablauf laut $FACTORY_DIR/docs/pocock-workflow.md). Beide Befehle kann nur er starten. /to-factory und /write-spec werden nicht mehr verwendet.
EOF
}

retro_prompt() { # $1 Issue-Nr, $2 Titel
  local key="${REPO//\//__}__$1"
  cat <<EOF
$RETRO_CMD Retrospektive für das gerade gemergte Feature #$1 "$2" in $REPO. Dieser Chat wurde nach dem Merge automatisch vom Factory-Wächter gestartet.

Die Sitzungen, um die es geht, sind die Factory-Läufe dieses Features (nicht dieser Chat):
- Protokolle je Lauf, inklusive Teil-Agenten: $DATA_DIR/archive/$key/*.jsonl (stream-json von claude -p; Teil-Agenten erkennst du an parent_tool_use_id). Fehlt das Archiv (ältere Features), nimm die übrigen Quellen.
- Zusammenfassungen je Lauf: $DATA_DIR/runs/*__${key}__*.json (Ergebnis, Fehlertext, Dauer, Kosten-Gegenwert)
- Issue #$1 samt Kommentaren und Sub-Issues, der gemergte PR samt Abnahmebericht und Änderungswünschen (gh)
Das Repo ist das Projekt hier im Arbeitsordner. Arbeite nach dem Skill: Vorschläge nach Schwere sortiert dem Nutzer vorlegen, in einfachem Deutsch (er ist kein Programmierer), je Vorschlag ein Satz Nutzen. Nichts umsetzen, bevor der Nutzer zustimmt. Nach Zustimmung umsetzen, committen (chore(retro): …) und auf main pushen; neue Regeln fürs Code-Review kommen nach dem Skill in CODING_STANDARDS.md (anlegen, falls sie fehlt). Schick dem Nutzer eine Push-Benachrichtigung (Tool PushNotification, per ToolSearch laden), dass die Retro auf ihn wartet.
Schlag dem Nutzer danach das nächste Feature aus der Bau-Reihenfolge in features/INDEX.md vor und bitte ihn, in einem neuen Chat "/mattpocock-skills:grill-with-docs" einzugeben und danach in derselben Sitzung "/mattpocock-skills:to-spec". Beide Befehle kann nur er starten.
EOF
}

improve_prompt() { # $1 PR-Nr, $2 Titel
  cat <<EOF
Du bist die Projektleitung von $PROJECT_NAME (siehe CLAUDE.md und dein Gedächtnis). Dieser Chat wurde automatisch vom Factory-Wächter gestartet.

Der Verbesserungs-Lauf der Software Factory hat im Factory-Repo $FACTORY_REPO den Pull Request #$1 "$2" geöffnet: Vorschläge, wie sich die Factory selbst verbessert (nach dem Verbesserungs-Playbook, mit Belegen aus den bisherigen Läufen).
Prüfe den PR (gh pr view $1 -R $FACTORY_REPO, gh pr diff $1 -R $FACTORY_REPO): Sind die Belege stichhaltig? Widerspricht etwas Matt Pococks Skills oder den Regeln im Factory-Playbook? Fass ihn dem Nutzer kurz in einfachem Deutsch zusammen, mit deiner Empfehlung, und schick ihm eine Push-Benachrichtigung (Tool PushNotification, per ToolSearch laden). Gemergt wird nur, wenn der Nutzer zustimmt. Nach dem Merge: in $FACTORY_DIR git pull, dann /usr/local/bin/factory-rollout, aber nur, wenn gerade kein Factory-Lauf aktiv ist (docker ps); sonst dem Nutzer sagen, dass das Ausrollen nach dem laufenden Bau passiert, und es dann nachholen.
EOF
}

start_chat() { # $1 Schlüssel für sessions, $2 Chat-Name, $3 Prompt
  local out id
  out=$(cd "$PROJECT_DIR" && { git pull -q --ff-only >/dev/null 2>&1 || true; } && claude --bg --remote-control "$2" --permission-mode auto "$3" 2>&1)
  id=$(echo "$out" | sed -n 's/.*backgrounded · \([0-9a-f]*\).*/\1/p' | head -1)
  log "chat=${id:-FEHLER} name=\"$2\" $(echo "$out" | tail -1)"
  [ -n "$id" ] && echo "$id" >> "$STATE_DIR/sessions/$1"
}

act() { # $1 Nr, $2 Titel, $3 Status
  local name="#$1 $3: ${2:0:40}"
  local out id
  out=$(cd "$PROJECT_DIR" && claude --bg --remote-control "$name" --permission-mode auto "$(prompt_for "$1" "$2" "$3")" 2>&1)
  id=$(echo "$out" | sed -n 's/.*backgrounded · \([0-9a-f]*\).*/\1/p' | head -1)
  log "issue=$1 status=$3 chat=${id:-FEHLER} $(echo "$out" | tail -1)"
  [ -n "$id" ] && echo "$id" >> "$STATE_DIR/sessions/$1"
}

archive() { # $1 Nr: Chats eines fertigen Issues beenden (Gesprächsverlauf bleibt erhalten)
  local f="$STATE_DIR/sessions/$1" id
  [ -f "$f" ] || return 0
  while read -r id; do claude stop "$id" >/dev/null 2>&1; claude rm "$id" >/dev/null 2>&1; log "issue=$1 chat=$id archiviert"; done < "$f"
  rm -f "$f"
}

first=1
while true; do
  json=$(gh issue list -R "$REPO" --label factory --state all --limit 50 --json number,title,state,labels 2>/dev/null) || { sleep "$INTERVAL"; continue; }
  while IFS=$'\t' read -r nr state title stage; do
    [ -n "$nr" ] || continue
    [ "$state" = "CLOSED" ] && stage="done"
    stage=${stage:-new}
    f="$STATE_DIR/stage/$nr"; old=$(cat "$f" 2>/dev/null || echo "")
    [ "$stage" = "$old" ] && continue
    echo "$stage" > "$f"
    log "issue=$nr $old -> $stage"
    if [ "$first" = 1 ] && [ -z "$old" ]; then continue; fi  # Beim allerersten Start nur merken
    case "$stage" in
      question|failed|rejected|review) act "$nr" "$title" "$stage" ;;
      # paused (Limit-Pause) bewusst still: der Runner macht von selbst weiter, ein Chat würde selbst am Limit scheitern
      done)
        archive "$nr"
        if [ -n "$RETRO_CMD" ]; then start_chat "retro-$nr" "#$nr retro: ${title:0:40}" "$(retro_prompt "$nr" "$title")"; fi ;;
    esac
  done < <(echo "$json" | jq -r '.[] | [.number, .state, .title, ([.labels[].name | select(startswith("factory:")) | sub("factory:";"")] | first // "")] | @tsv')
  # Vorschläge des Verbesserungs-Laufs im Factory-Repo: je neuem PR einmal einen Chat
  if [ -n "$FACTORY_REPO" ]; then
    prs=$(gh pr list -R "$FACTORY_REPO" --state open --search "Verbesserung in:title" --json number,title 2>/dev/null) || prs=""
    while IFS=$'\t' read -r pnr ptitle; do
      [ -n "$pnr" ] || continue
      f="$STATE_DIR/improve-prs/$pnr"
      [ -e "$f" ] && continue
      touch "$f"
      if [ "$first" = 1 ]; then log "improve-pr=$pnr schon offen beim Start, nur gemerkt"; continue; fi
      start_chat "improve" "Factory-Verbesserung PR #$pnr" "$(improve_prompt "$pnr" "$ptitle")"
    done < <(echo "${prs:-[]}" | jq -r '.[] | select(.title|startswith("Verbesserung")) | [.number, .title] | @tsv')
  fi
  first=0
  sleep "$INTERVAL"
done
