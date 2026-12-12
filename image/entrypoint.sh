#!/usr/bin/env bash
# Startet einen Factory-Job: Repo holen, Branch auschecken, Claude Code mit Playbook laufen lassen.
# Erwartet: REPO, ISSUE, BRANCH, MODEL, WORKFLOW, GH_TOKEN, CLAUDE_CODE_OAUTH_TOKEN (oder ANTHROPIC_API_KEY)
# und /work/prompt.md (vom Runner geschrieben). FACTORY_SKILLS_DIR: Plugin-Ordner von Matt Pococks Skills (nur lesend
# eingebunden, Stand in FACTORY_SKILLS_REF).
set -euo pipefail

log() { echo "[factory] $*"; }

: "${REPO:?}" "${ISSUE:?}" "${BRANCH:?}"
MODEL="${MODEL:-opus}"
export PHASE="${PHASE:-build}"   # check = prüfen, build = entwickeln, accept = unabhängige Abnahme
WORKFLOW="${WORKFLOW:-pocock}"

# Ohne Matt Pococks Skills kein Lauf (der Runner prüft das vorher; das hier fängt nur einen falschen Aufruf ab)
[ -f "${FACTORY_SKILLS_DIR:-/fehlt}/.claude-plugin/plugin.json" ] || { log "Skills fehlen: FACTORY_SKILLS_DIR zeigt auf keinen Plugin-Ordner (${FACTORY_SKILLS_DIR:-leer})"; exit 1; }
log "Skills: mattpocock-skills, Stand ${FACTORY_SKILLS_REF:-unbekannt}"

gh auth setup-git >/dev/null
GH_LOGIN=$(gh api user --jq .login)
GH_ID=$(gh api user --jq .id)
git config --global user.name "$GH_LOGIN (Software Factory)"
git config --global user.email "${GH_ID}+${GH_LOGIN}@users.noreply.github.com"
git config --global init.defaultBranch main

cd /work
FRESH_CLONE=0
if [ ! -d repo/.git ]; then
  FRESH_CLONE=1
  log "Klone $REPO"
  gh repo clone "$REPO" repo -- --quiet
fi
cd repo
git fetch --quiet origin
DEFAULT_BRANCH=$(gh repo view "$REPO" --json defaultBranchRef --jq .defaultBranchRef.name)

# Sicherung vor dem Zurücksetzen: Ein früherer Bau-Lauf kann hart beendet worden sein (Zeitlimit, Absturz).
# Was er lokal hinterlassen hat, wird erst gesichert und auf GitHub hochgeladen, damit nichts verloren geht
# und der neue Lauf dort weitermacht. Die Hinweise dazu landen im Auftrag (/work/prompt.md).
rescue_previous_work() {
  local notes="" wt wb ts ahead rescue others
  ts=$(date -u +%Y%m%d-%H%M%S)
  git worktree prune >/dev/null 2>&1 || true
  # 1. Ungespeicherte Arbeit in jedem Arbeitsordner (Haupt-Ordner und Worktrees der Teil-Agenten) als Commit sichern
  while read -r wt; do
    [ -d "$wt" ] || continue
    # .claude/ bleibt außen vor: Dort liegen die Worktrees der Teil-Agenten und Claude-eigene Dateien, nichts fürs Repo
    [ -n "$(git -C "$wt" status --porcelain -- . ':(exclude).claude' 2>/dev/null)" ] || continue
    git -C "$wt" add -A -- . ':(exclude).claude' >/dev/null 2>&1 || continue
    git -C "$wt" commit --quiet --no-verify -m "factory: Sicherung nicht gespeicherter Arbeit aus einem abgebrochenen Lauf" >/dev/null 2>&1 || continue
    wb=$(git -C "$wt" symbolic-ref --quiet --short HEAD || true)
    if [ -z "$wb" ]; then wb="factory-rettung/$ISSUE-$ts-$(basename "$wt")"; git -C "$wt" branch "$wb" HEAD >/dev/null 2>&1 || true; fi
    notes+="- Nicht gespeicherte Arbeit in \`$wt\` wurde als Commit auf dem Branch \`$wb\` gesichert (Commit „factory: Sicherung …“). Prüfe ihn: Übernimm, was gebraucht wird, und entferne, was nicht ins Repo gehört."$'\n'
  done < <(git worktree list --porcelain | sed -n 's/^worktree //p')
  # 2. Den Integrations-Branch auf GitHub bringen, bevor er unten auf den Stand von GitHub gesetzt wird
  if git show-ref --verify --quiet "refs/heads/$BRANCH"; then
    if git show-ref --verify --quiet "refs/remotes/origin/$BRANCH"; then ahead=$(git rev-list --count "origin/$BRANCH..$BRANCH"); else ahead=$(git rev-list --count "origin/$DEFAULT_BRANCH..$BRANCH"); fi
    if [ "${ahead:-0}" -gt 0 ]; then
      if git push --quiet -u origin "$BRANCH" >/dev/null 2>&1; then
        git fetch --quiet origin
        notes+="- $ahead Commit(s) des vorigen Laufs lagen nur lokal und sind jetzt auf \`$BRANCH\` hochgeladen. Du arbeitest auf diesem Stand weiter."$'\n'
      else
        rescue="factory-rettung/$ISSUE-$ts"
        git push --quiet origin "$BRANCH:refs/heads/$rescue" >/dev/null 2>&1 || true
        git branch "$rescue" "$BRANCH" >/dev/null 2>&1 || true
        notes+="- $ahead Commit(s) des vorigen Laufs ließen sich nicht direkt auf \`$BRANCH\` hochladen (GitHub hat einen anderen Stand). Sie liegen im Branch \`$rescue\` (lokal und auf GitHub). Übernimm sie zuerst (mergen), bevor du weiterarbeitest."$'\n'
      fi
    fi
    # 3. Branches, deren Arbeit im Integrations-Branch fehlt (z. B. fertige, nicht gemergte Tickets): bleiben lokal erhalten
    others=$(git branch --no-merged "$BRANCH" --format='%(refname:short)' | grep -vx "$DEFAULT_BRANCH" | paste -sd' ' || true)
    [ -z "$others" ] || notes+="- Diese lokalen Branches enthalten Arbeit, die in \`$BRANCH\` noch fehlt: $others. Prüfe jeden: übernehmen (mergen) oder bewusst verwerfen (git branch -D)."$'\n'
  fi
  if [ -n "$notes" ]; then
    log "Arbeit aus einem abgebrochenen Lauf gesichert"
    printf '\n## Gesicherte Arbeit aus dem vorigen, abgebrochenen Lauf\n\nDer vorige Lauf wurde beendet, bevor alles gespeichert und hochgeladen war. Die Factory hat nichts gelöscht:\n\n%s\nKümmere dich zuerst darum, dann mach mit dem Auftrag weiter.\n' "$notes" >> /work/prompt.md
  fi
}
if [ "$PHASE" = "build" ] && [ "$FRESH_CLONE" = "0" ]; then
  rescue_previous_work || log "Sicherung der Arbeit aus dem vorigen Lauf fehlgeschlagen, der Lauf startet trotzdem"
fi
if git ls-remote --exit-code --heads origin "$BRANCH" >/dev/null 2>&1; then
  git checkout --quiet -B "$BRANCH" "origin/$BRANCH"
  # Die Abnahme startet immer mit genau dem gepushten Stand, ohne Reste früherer Läufe
  if [ "$PHASE" = "accept" ]; then git reset --quiet --hard "origin/$BRANCH" && git clean -ffdxq; fi
else
  git checkout --quiet -B "$BRANCH" "origin/$DEFAULT_BRANCH"
fi

# Abhängigkeiten installieren (zum Entwickeln und für die Abnahme nötig)
if [ "$PHASE" != "check" ] && [ -f .factory/setup.json ]; then
  INSTALL=$(jq -r '.install // empty' .factory/setup.json)
  if [ -n "$INSTALL" ]; then
    log "Setup: $INSTALL"
    bash -lc "$INSTALL" > /work/setup.log 2>&1 || log "Setup fehlgeschlagen (siehe /work/setup.log), der Agent kümmert sich"
  fi
fi

export FACTORY_DEFAULT_BRANCH="$DEFAULT_BRANCH"
MODE="${MODE:-new}"

# Playbook des Workflows: feste Regeln plus nur das Kapitel der eigenen Phase (phases/<phase>.md)
PLAYBOOK="/factory/workflows/$WORKFLOW/playbook.md"
[ -f "$PLAYBOOK" ] || { log "Playbook fehlt: $PLAYBOOK (Workflow '$WORKFLOW' unbekannt)"; exit 1; }
PHASE_RULES="/factory/workflows/$WORKFLOW/phases/$PHASE.md"
if [ -f "$PHASE_RULES" ]; then
  { cat "$PLAYBOOK"; echo; cat "$PHASE_RULES"; } > /tmp/factory-playbook.md
  PLAYBOOK=/tmp/factory-playbook.md
fi

# Ein Claude-Code-Aufruf. Alle Aufrufe eines Laufs landen hintereinander in /work/claude.jsonl.
# step.sh schließt den Aufruf, wenn der Agent den Schritt fertig gemeldet hat, Claude Code aber wegen Hintergrund-Arbeit nicht endet.
# Der Auftrag kommt über die Standard-Eingabe, nicht als Argument: Sonst steht er in der Prozessliste, und ein
# `pgrep -f`/`pkill -f` eines Teil-Agenten mit Wörtern aus dem Auftrag trifft Claude Code selbst.
run_claude() {
  printf '%s' "$1" > /work/step-prompt.md
  # Den Anfang des Auftrags festhalten: stream-json enthält ihn nicht, ohne ihn ist ein /befehl nicht zählbar (factory-measure, Lauf-Bericht)
  jq -nc --arg p "$(head -n 1 /work/step-prompt.md | cut -c1-300)" '{type: "factory_step", prompt: $p}' >> /work/claude.jsonl 2>/dev/null || true
  /factory/step.sh claude -p \
    --append-system-prompt-file "$PLAYBOOK" \
    --add-dir "/factory/workflows" \
    --add-dir "/factory/stacks" \
    --plugin-dir "$FACTORY_SKILLS_DIR" \
    --model "$MODEL" \
    --dangerously-skip-permissions \
    --output-format stream-json --verbose \
    >> /work/claude.jsonl 2>> /work/claude.err < /work/step-prompt.md
}

# Hat der Agent schon einen Endstand gemeldet (Rückfrage, Fehlschlag …)? Dann keinen weiteren Schritt starten.
reported_end() {
  local st; st=$(jq -r '.status // empty' /work/status.json 2>/dev/null || true)
  case "$st" in question|failed|rejected|approved|accepting|review) return 0 ;; esac
  return 1
}

# Anweisungen eines Schritts mit den Werten dieses Laufs
step_text() { sed -e 's/\$FACTORY_DEFAULT_BRANCH/'"$DEFAULT_BRANCH"'/g' -e 's/\$ISSUE/'"$ISSUE"'/g' "/factory/workflows/$WORKFLOW/steps/$1.md"; }

: > /work/claude.jsonl; : > /work/claude.err
set +e
if [ "$WORKFLOW" = "pocock" ] && [ "$PHASE" = "build" ]; then
  # Matt Pococks Skills (Plugin, volle Namen /mattpocock-skills:<skill>) dürfen nur per /befehl gestartet werden: die Factory ruft sie nacheinander auf, jeder Schritt mit frischem Kontext.
  ISSUE_URL="https://github.com/$REPO/issues/$ISSUE"
  CODE=0
  if { [ "$MODE" = "new" ] || [ "$MODE" = "retry" ]; } && [ "${ISSUE_KIND:-feature}" = "bug" ]; then
    # Bug-Weg (Label bug, vom Runner als ISSUE_KIND übergeben): Ursache finden und reparieren, keine Tickets.
    # Antwort, Rückgabe und Änderungswunsch laufen wie bei Features mit implement (unten).
    OPEN_SUBS=$(gh issue view "$ISSUE" -R "$REPO" --json subIssues --jq '[.subIssues.nodes[] | select(.state == "OPEN")] | length' 2>/dev/null || echo 0)
    if [ "${OPEN_SUBS:-0}" != "0" ]; then
      # Zurück in die Prüfung (rejected): Nach dem Kommentar des Menschen prüft die Factory neu und wählt den Weg nach dem Label
      log "Bug mit $OPEN_SUBS offenen Sub-Issues: zurück an den Menschen statt Bau"
      factory-report rejected "Das Issue hat das Label bug, aber $OPEN_SUBS offene Sub-Issues. Ein Bug wird ohne Tickets repariert, eine Zerlegung gehört zu einem Feature. Die Factory zerlegt nichts doppelt und baut nichts, bis das geklärt ist." \
        --question "A) Es ist ein Bug: Schließe die Sub-Issues (nicht geplant) und schreib hier einen kurzen Kommentar; die Factory prüft neu und repariert ihn ohne Tickets (Empfehlung, wenn der Fehler klein ist). B) Es ist ein Feature: Entferne das Label bug und schreib hier einen kurzen Kommentar; die Factory prüft neu und baut die vorhandenen Tickets." >/dev/null
    else
      log "Schritt 1: /mattpocock-skills:diagnosing-bugs"
      factory-report diagnosing "Bug wird untersucht und repariert (/mattpocock-skills:diagnosing-bugs)" >/dev/null
      run_claude "/mattpocock-skills:diagnosing-bugs $ISSUE_URL

$(step_text diagnosing-bugs)

$(cat /work/prompt.md)"; CODE=$?
    fi
  elif [ "$MODE" = "new" ] || [ "$MODE" = "retry" ]; then
    SUBS=$(gh issue view "$ISSUE" -R "$REPO" --json subIssues --jq '.subIssues.totalCount' 2>/dev/null || echo 0)
    if [ "${SUBS:-0}" = "0" ]; then
      log "Schritt 1: /mattpocock-skills:to-tickets"
      factory-report architecture "Spec wird in Tickets zerlegt (/mattpocock-skills:to-tickets)" >/dev/null
      run_claude "/mattpocock-skills:to-tickets $ISSUE_URL

$(step_text to-tickets)

$(cat /work/prompt.md)"; CODE=$?
    fi
    if [ $CODE -eq 0 ] && ! reported_end; then
      log "Schritt 2: /mattpocock-skills:implement-spec"
      factory-report implementing "Tickets werden umgesetzt (/mattpocock-skills:implement-spec)" >/dev/null
      run_claude "/mattpocock-skills:implement-spec $ISSUE_URL

$(step_text implement-spec)

$(cat /work/prompt.md)"; CODE=$?
    fi
  else
    log "Schritt 2: /mattpocock-skills:implement ($MODE)"
    factory-report implementing "Befunde bzw. Änderungswunsch werden umgesetzt (/mattpocock-skills:implement)" >/dev/null
    run_claude "/mattpocock-skills:implement $ISSUE_URL

$(step_text implement)

$(cat /work/prompt.md)"; CODE=$?
  fi
  if [ $CODE -eq 0 ] && ! reported_end; then
    log "Schritt 3: Abschluss"
    run_claude "$(cat /work/prompt.md)

$(step_text finish)"; CODE=$?
  fi
  # Eine Gesamtzeile für den Runner: Kosten, Schritte und Dauer aller Aufrufe zusammen.
  # total_cost_usd ist je Sitzung ein laufender Gesamtwert, und eine Sitzung schreibt mehrere result-Zeilen
  # (jede Hintergrund-Meldung startet einen neuen Zug). Darum je Sitzung nur den höchsten Wert zählen, sonst
  # erscheint ein Bau um ein Vielfaches teurer, als er war.
  jq -s -c '[.[] | select(.type == "result" and .subtype != "factory-total")] | {type: "result", subtype: "factory-total",
      is_error: (map(.is_error // false) | any), num_turns: (map(.num_turns // 0) | add // 0),
      duration_ms: (map(.duration_ms // 0) | add // 0),
      total_cost_usd: (group_by(.session_id) | map(map(.total_cost_usd // 0) | max) | add // 0),
      result: (last.result // "")}' /work/claude.jsonl >> /work/claude.jsonl 2>/dev/null
else
  log "Starte Claude Code ($MODEL, Phase: $PHASE, Workflow: $WORKFLOW) für $REPO#$ISSUE auf $BRANCH"
  run_claude "$(cat /work/prompt.md)"; CODE=$?
fi
set -e
log "Claude Code beendet mit Exit-Code $CODE"
tail -n 1 /work/claude.jsonl | jq -r '"Ergebnis: " + ((.result // "-") | tostring | .[0:500])' 2>/dev/null || true
exit $CODE
