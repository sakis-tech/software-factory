#!/usr/bin/env bash
# Führt einen Schritt aus (einen Claude-Code-Aufruf) und schließt ihn, sobald der Agent ihn fertig gemeldet hat.
#
#   /factory/step.sh claude -p "…" …
#
# Warum: `claude -p` beendet sich nach der letzten Antwort nicht, solange im Hintergrund noch etwas läuft
# (ein Befehl mit langer Laufzeit, ein wartender Teil-Agent). Das kann Stunden dauern, obwohl die Arbeit fertig ist.
# Ob noch gearbeitet wird oder nur etwas hängt, weiß nur der Agent selbst. Deshalb meldet er das Ende des Schritts
# mit `factory-report` (done oder ein Endstand wie built, question, failed). Das Werkzeug legt dann die Datei
# $FACTORY_WORK/step-done an. Läuft Claude Code danach noch länger als die Schonfrist, beendet dieses Skript es
# und wertet den Schritt als erfolgreich. Ohne Meldung fasst es nichts an.
set -uo pipefail

WORKDIR="${FACTORY_WORK:-/work}"
DONE="$WORKDIR/step-done"
GRACE="${FACTORY_DONE_GRACE_SECONDS:-180}"   # so lange darf Claude Code nach der Meldung noch selbst zum Ende kommen
rm -f "$DONE"

# Standard-Eingabe ausdrücklich weitergeben: Ein Hintergrund-Befehl bekäme sonst /dev/null, und Claude Code liest den
# Auftrag von dort (entrypoint.sh, run_claude).
"$@" <&0 &
PID=$!
trap 'kill -TERM "$PID" 2>/dev/null' TERM INT

while kill -0 "$PID" 2>/dev/null; do
  if [ -f "$DONE" ] && [ $(( $(date +%s) - $(stat -c %Y "$DONE") )) -ge "$GRACE" ]; then
    echo "[factory] Schritt ist fertig gemeldet, Claude Code lief ${GRACE} s später noch (Hintergrund-Arbeit). Die Factory beendet es und macht weiter." >&2
    kill -TERM "$PID" 2>/dev/null
    for _ in $(seq 1 30); do kill -0 "$PID" 2>/dev/null || break; sleep 1; done
    kill -KILL "$PID" 2>/dev/null
    wait "$PID" 2>/dev/null
    exit 0
  fi
  sleep 2
done
wait "$PID"
