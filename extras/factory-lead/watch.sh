#!/usr/bin/env bash
# Factory-Leitung: beobachtet jede Minute die Factory-Issues. Ein Chat je Feature (Claude mit Remote Control,
# sichtbar in der Claude-App) begleitet es von der Spec bis nach dem Merge (one-chat.sh).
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
# /retro nach jedem Merge (Pococks Skill, Name des Plugin-Befehls). Leer = aus.
RETRO_CMD="${FACTORY_LEAD_RETRO_CMD-/mattpocock-skills:retro}"
DATA_DIR="${FACTORY_DATA_DIR:-/var/lib/software-factory}"
# Ruhende Chats beenden, wenn sie so viele Stunden still sind (jeder hält Speicher, rund 0,4 GB).
# Der Gesprächsverlauf bleibt erhalten (claude --resume). 0 = nie beenden.
IDLE_HOURS="${FACTORY_LEAD_IDLE_HOURS:-6}"
# Live-Update nach dem Merge: Datei im Projekt, die beschreibt, wie ein Update eingespielt wird (z. B. docs/betrieb.md).
# Gesetzt: Der Feature-Chat erinnert nach der Retro ans Einspielen und bleibt offen, bis der Mensch "Update eingespielt" schreibt.
# Leer = aus.
LIVE_UPDATE_DOC="${FACTORY_LEAD_LIVE_UPDATE_DOC:-}"
LIVE_DIR="$STATE_DIR/live-pending"
mkdir -p "$STATE_DIR/stage" "$STATE_DIR/sessions" "$LIVE_DIR"
log() { echo "$(date -Is) $*"; }

preview_hint() {
  if [ -n "$PREVIEW_URL" ]; then echo "Vorschau-Link: $PREVIEW_URL (nicht localhost:4001)"
  else echo "Vorschau-Link aus dem Issue bzw. PR"; fi
}

budget_step() { # $1 Issue-Nr: Frage zum Zeitbudget, wenn ein PR bereit ist
  echo "Zeitbudget: Lies im neuesten Bau-Bericht mit dem Feld verify ($DATA_DIR/runs/*__${REPO//\//__}__$1__build.json) den Wert verify.overBudget. Ist er true, war der letzte Prüflauf zu lang, und im Pull Request steht dazu ein Vermerk der Factory mit demselben Commit (verify.sha): Frag den Nutzer zusätzlich „ausdünnen oder Budget anheben?“, mit Dauer, Budget, den langsamsten Tests in einem Satz und deiner Empfehlung. Die Antwort setzt du nach dem Merge um: anheben = budgetMinutes in .factory/setup.json, ausdünnen = eigenes Issue. Die Frage hält den Merge nicht auf. Sonst frag nicht, auch wenn im Pull Request ein älterer Vermerk steht."
}

live_update_block() { # Hinweis aufs Live-Update für den Feature-Chat nach der Retro; leer, wenn aus oder nichts offen
  [ -n "$LIVE_UPDATE_DOC" ] || return 0
  local open; open=$(cd "$LIVE_DIR" && for n in *; do [ -f "$n" ] && echo "#$n $(cat "$n")"; done)
  [ -n "$open" ] || return 0
  cat <<EOF
ZUM SCHLUSS, nach der Retro: Live-Update. Diese gemergten Features sind noch nicht auf dem Live-Server:
$open
Mach zuerst die Retro wie gewohnt. Sag dem Nutzer danach, als letzten Teil deiner Schluss-Zusammenfassung, in einfachem Deutsch, was er tun soll: die Schritte der Update-Anleitung in $LIVE_UPDATE_DOC, dazu, was er nach dem Update auf der Live-Seite prüfen soll (aus den Issues oben, je Feature ein bis zwei Punkte). Ein Update spielt immer den neuesten Stand ein, also alle oben genannten Features auf einmal. Schließ mit dem Satz: Wenn das Update eingespielt und geprüft ist, tippe hier „Update eingespielt“.
Schreibt der Nutzer „Update eingespielt“ (oder sinngemäß), lösche alle Dateien in $LIVE_DIR (rm -f $LIVE_DIR/*) und bestätige ihm kurz, dass der Chat danach automatisch archiviert wird. Meldet er dabei einen Fehler, lösch nichts, sondern hilf ihm erst.
Solange die Dateien da sind, wird dieser Chat nicht automatisch beendet. Nimm die Bitte, nach dem Update „Update eingespielt“ zu tippen, auch in die Push-Benachrichtigung auf (die gibt es dann immer). Schreibt der Nutzer schon vorher „Update eingespielt“, gilt dasselbe.

EOF
}

retro_rules() { # $1 Issue-Nr: Quellen und Zusatzregeln der Retro
  local key="${REPO//\//__}__$1"
  cat <<EOF
Die Sitzungen, um die es geht, sind die Factory-Läufe dieses Features (nicht dieser Chat):
- Zuerst, bevor du Vorfälle suchst: welche Skills die Läufe aufgerufen haben und wie oft (Teil-Agenten getrennt). Das steht oben in /usr/local/bin/factory-measure --issue $1 und im Feld skills der Zusammenfassungen je Lauf.
- Protokolle je Lauf, inklusive Teil-Agenten: $DATA_DIR/archive/$key/*.jsonl (stream-json von claude -p; Teil-Agenten erkennst du an parent_tool_use_id). Fehlt das Archiv (ältere Features), nimm die übrigen Quellen.
- Zusammenfassungen je Lauf: $DATA_DIR/runs/*__${key}__*.json (Ergebnis, Fehlertext, Dauer, Kosten-Gegenwert)
- Zahlen: /usr/local/bin/factory-measure (Mess-Werkzeug, liest nur Protokolle; --help zeigt die Aufrufe)
- Issue #$1 samt Kommentaren und Sub-Issues, der gemergte PR samt Abnahmebericht und Änderungswünschen (gh)
Das Projekt ist der Arbeitsordner hier, die Factory liegt unter $FACTORY_DIR.

Für diese Retro gelten zusätzlich zum Skill diese Regeln. Sie gehen dem Skill vor.
Handbuch heißt: die Anweisungstexte für die Agenten. In der Factory alles unter workflows/ und stacks/, im Projekt CLAUDE.md, CODING_STANDARDS.md und docs/stack.md samt den Dateien, auf die es verweist.
1. Zuerst die letzte Änderung beurteilen. Such in beiden Repos den letzten Retro-Commit mit der Zeile "Gegriffen heißt:" (git log --grep "Gegriffen heißt") und prüfe die Zahl, die dort genannt ist, an den Läufen seither (factory-measure, Skill-Liste), nicht nach Eindruck. Gegriffen: bleibt. Kam nicht vor: bleibt. Nicht gegriffen: Du nimmst sie selbst zurück (git revert; in der Factory mit CHANGELOG-Zeile). Das Zurücknehmen ist dann die eine Änderung dieser Retro.
2. Höchstens eine Änderung je Retro, und nur nach einem echten Vorfall in den Läufen dieses Features (einer reicht). Gibt es mehrere, nimmst du den mit der größten Wirkung und nennst die übrigen nur in der Zusammenfassung. Weil: Mit einer Änderung bleibt messbar, was was bewirkt. Nichts zu tun ist ein gültiges Ergebnis.
3. Automatische Prüfung vor Text. Prüfe zuerst, ob eine Lint-Regel, ein Test oder ein Check im Projekt den Vorfall künftig selbst abfängt; dann ist das die Änderung, du machst sie selbst. Nur wenn das nicht geht, schärfst du die Anweisung im Handbuch, die schon dazu da ist, statt eine zweite danebenzustellen. factory-verify ist das Schutzgitter des Projekts (es läuft vor jedem Pull Request auf dem gepushten Stand): Melde keinen Befund wie "kein Pre-Commit-Hook" oder "keine CI".
4. Schreibweise im Handbuch: nur, was der Agent tun soll, wo nötig mit kurzem "weil". Keine Vorfall-Geschichten, keine Issue-Nummern, keine Zahlen aus Läufen. Jede Regel steht an genau einer Stelle.
5. Die Notiz steht in der Commit-Nachricht, nicht im Handbuch: Vorfall, Stelle im Protokoll (Datei und Uhrzeit), eine Zeile "Gegriffen heißt: …" mit einer Zahl aus factory-measure oder der Skill-Liste, an der die nächste Retro erkennt, dass es wirkt (z. B. "abgelehnte Befehle Helfer unter 5" oder "diagnosing-bugs mindestens 1 im Bau"). Commits in der Factory "Retro #$1: …" (das Repo ist öffentlich: keine Projektnamen, Adressen oder Geheimnisse), im Projekt "chore(retro): …". Jede Änderung in der Factory bekommt im selben Commit eine Zeile oben in $FACTORY_DIR/CHANGELOG.md: Datum und ein Satz, ohne Issue-Nummern (Regeln in $FACTORY_DIR/CLAUDE.md).
6. Nie abschwächen und nie anfassen: Die Factory gibt nie selbst frei. Der Issue-Text (die Spec) wird nie geändert. Die Abnahme bleibt unabhängig. Bei Unklarheit wird gefragt. Neue Aufträge an die Factory (Spec-Issues) legst du nicht an. Die Maschine (runner/, image/, scripts/, extras/ der Factory, /etc/software-factory) änderst du nie.
7. Fragen nur bei Kosten, Zeit oder Maschine. Würde die Änderung mehr kosten, Läufe spürbar verlängern (z. B. mehr Browser-Tests, ein höheres Zeitbudget) oder die Maschine betreffen, machst du sie nicht selbst, sondern fragst den Nutzer: Ja oder Nein, mit deiner Empfehlung und dem, was bei Nein passiert. Alles andere entscheidest du selbst. Zu jeder Änderung bekommt er nur einen Satz zur Info, in einfachem Deutsch (er ist kein Programmierer).
8. Ausrollen: Projekt-Änderungen auf main pushen. Factory-Änderungen in $FACTORY_DIR auf main committen und pushen, dann /usr/local/bin/factory-rollout, aber nur, wenn kein Factory-Lauf aktiv ist (docker ps --filter label=software-factory=1 ist leer). Läuft einer, warte darauf (Monitor mit until-Schleife, Zeitgrenze 12 Stunden) und rolle danach aus.
9. Speicher: Lies den Abschnitt "Speicher" am Ende von /usr/local/bin/factory-measure. Steht dort ein Vorschlag, frag den Nutzer "Speicher-Grenze von X auf Y ändern?" mit deiner Empfehlung. Nach seinem Ja: /etc/software-factory/config.json als Kopie mit dem alten Wert im Namen sichern (config.json.vor-<alter Wert>), dann containerMemory setzen (Ausnahme zu Regel 6, nur dieser Wert, nur nach Ja; der Runner liest die Datei selbst neu). Steht dort "Maschine zu klein", nenn ihm die Fehlmenge und die zwei Hebel (der Maschine mehr RAM geben oder den Speicher der Vorschau senken) und ändere nichts. "Passt" und "zu wenig Messdaten" erwähnst du nur in der Zusammenfassung.
10. Push-Benachrichtigung aufs Handy (Tool PushNotification, per ToolSearch laden) nur, wenn du etwas geändert hast (der eine Satz zur Info) oder eine Frage auf den Nutzer wartet (Ja oder Nein, mit Empfehlung). Gab es nichts zu tun, keine Benachrichtigung.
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

# Hinweis-Chats (neuer Skill-Stand) ruhen nach ihrer Arbeit und halten Speicher. Beendet wird ein Chat nur,
# wenn Claude Code ihn als ruhend meldet (status idle) und sein Gesprächsprotokoll seit IDLE_HOURS unverändert ist.
# Feature-Chats räumt reap_features auf (one-chat.sh).
reap_idle() {
  [ "$IDLE_HOURS" -gt 0 ] 2>/dev/null || return 0
  local agents f id entry status sid cwd jsonl age
  agents=$(claude agents --json 2>/dev/null) || return 0
  for f in "$STATE_DIR"/sessions/retro-*; do
    [ -f "$f" ] || continue
    while read -r id; do
      [ -n "$id" ] || continue
      entry=$(echo "$agents" | jq -c --arg id "$id" '[.[] | select(.id == $id)] | first // empty')
      if [ -z "$entry" ]; then sed -i "/^$id\$/d" "$f"; continue; fi  # läuft schon nicht mehr
      status=$(echo "$entry" | jq -r '.status // ""')
      [ "$status" = "busy" ] && continue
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

archive() { # $1 Nr: Chats eines Issues aus der Zeit vor dem Ein-Chat-Weg beenden (Gesprächsverlauf bleibt erhalten)
  local f="$STATE_DIR/sessions/$1" id
  [ -f "$f" ] || return 0
  while read -r id; do claude stop "$id" >/dev/null 2>&1; claude rm "$id" >/dev/null 2>&1; log "issue=$1 chat=$id archiviert"; done < "$f"
  rm -f "$f"
}

# Neuer Stand von Matt Pococks Skills: Der Runner prüft höchstens einmal im Monat und legt einen Hinweis ab
# ($DATA_DIR/state/skills-update.json, Feld notice). Der Wächter meldet jeden Stand genau einmal im Chat.
skills_notice() {
  local f="$DATA_DIR/state/skills-update.json" sha seen n_file n info
  sha=$(jq -r '.notice.sha // empty' "$f" 2>/dev/null) || return 0
  [ -n "$sha" ] || return 0
  seen=$(cat "$STATE_DIR/skills-notice" 2>/dev/null || echo "")
  [ "$sha" = "$seen" ] && return 0
  n_file="$STATE_DIR/retries/skills-$sha"; mkdir -p "$STATE_DIR/retries"
  n=$(( $(cat "$n_file" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$n_file"
  if [ "$n" -gt 5 ]; then [ "$n" = 6 ] && log "Skills: Chat-Start für neuen Stand ${sha:0:7} 5-mal fehlgeschlagen, aufgegeben (Statusseite zeigt ihn weiter)"; return 0; fi
  info=$(jq -r '.notice | "Stand vom \((.date // "?")[0:10]) (\(.sha[0:7])), \(.ahead) Änderungen seit dem geprüften Stand, Factory-Skills betroffen: \(if .affected then "ja (" + (.affectedSkills | join(", ")) + ")" else "nein" end)"' "$f")
  if start_chat "retro-skills-${sha:0:7}" "Skills: neuer Stand ${sha:0:7}" "$(cat <<EOF2
Du bist die Projektleitung (siehe CLAUDE.md und dein Gedächtnis). Dieser Chat wurde automatisch vom Factory-Wächter gestartet.

Ereignis: Für Matt Pococks Skills gibt es einen neuen Stand: $info.
Die Factory hat nichts installiert. Gebaut wird weiter mit dem geprüften Stand.

Sag dem Nutzer das in zwei, drei Sätzen in einfachem Deutsch: neuer Stand, wie viele Änderungen, ob Skills betroffen sind, die die Factory selbst aufruft (dann wird das Update größer). Sag ihm: Wenn er hier „aktualisieren“ schreibt, startet der Update-Ablauf nach $FACTORY_DIR/docs/skill-update.md. Schreibt er es, folge genau dieser Anleitung. Sonst tu nichts weiter.
Schick ihm dazu eine Push-Benachrichtigung aufs Handy (Tool PushNotification, per ToolSearch laden).
EOF2
)"; then
    echo "$sha" > "$STATE_DIR/skills-notice"; rm -f "$n_file"
  fi
}

# shellcheck source=one-chat.sh
. "$(dirname "$0")/one-chat.sh"

first=1
while true; do
  json=$(gh issue list -R "$REPO" --label factory --state all --limit 50 --json number,title,state,stateReason,labels 2>/dev/null) || { sleep "$INTERVAL"; continue; }
  # Achtung: Tab zählt für read als Leerraum, leere Felder fallen weg und verschieben den Rest. Deshalb liefert jq
  # für jedes Feld einen Wert (stateReason "-", wenn leer); stage steht am Ende und darf leer sein.
  while IFS=$'\t' read -r nr state reason title stage; do
    [ -n "$nr" ] || continue
    [ "$state" = "CLOSED" ] && stage="done"
    # Ohne Merge geschlossen (nicht geplant, Duplikat) ist kein fertiges Feature: keine Retro.
    [ "$state" = "CLOSED" ] && [ "$reason" != "COMPLETED" ] && stage="closed"
    stage=${stage:-new}
    f="$STATE_DIR/stage/$nr"; old=$(cat "$f" 2>/dev/null || echo "")
    [ "$stage" = "$old" ] && continue
    echo "$stage" > "$f"
    log "issue=$nr $old -> $stage"
    if [ "$first" = 1 ] && [ -z "$old" ]; then continue; fi  # Beim allerersten Start nur merken
    if [ "$stage" = "done" ]; then
      archive "$nr"  # Chats aus der Zeit vor dem Ein-Chat-Weg, falls noch welche offen sind
      [ -n "$LIVE_UPDATE_DOC" ] && printf '%s\n' "$title" > "$LIVE_DIR/$nr"
    fi
    if [ "$stage" = "closed" ]; then
      archive "$nr"
      [ -f "$STATE_DIR/sessions/feature-$nr" ] || continue  # nie begleitet: kein Chat nur für "geschlossen"
    fi
    # paused (Limit-Pause) bekommt der Feature-Chat als ℹ️: der Runner macht von selbst weiter
    stage_event "$nr" "$title" "$old" "$stage" | feature_event "$nr" "$title"
  done < <(echo "$json" | jq -r '.[] | [.number, .state, (.stateReason // "-" | if . == "" then "-" else . end), .title, ([.labels[].name | select(startswith("factory:")) | sub("factory:";"")] | first // "")] | @tsv')
  skills_notice
  ensure_features
  # Ruhende Chats alle 10 Durchgänge prüfen
  tick=$(( ${tick:-0} + 1 )); [ $(( tick % 10 )) -eq 1 ] && { reap_idle; reap_features; }
  first=0
  sleep "$INTERVAL"
done
