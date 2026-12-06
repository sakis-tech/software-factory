#!/usr/bin/env bash
# Warte-Befehl des Feature-Chats (FACTORY_LEAD_ONE_CHAT=1): wartet, bis der Wächter für das Issue ein neues
# Ereignis abgelegt hat, gibt alle neuen Ereignisse aus und merkt sie als gelesen. Nach knapp 2 Stunden ohne
# Ereignis endet er mit "KEIN EREIGNIS" (Hintergrund-Befehle von Claude Code laufen höchstens 2 Stunden).
# Aufruf: wait-event.sh <Issue-Nr>
set -u
nr="${1:?Issue-Nr fehlt}"
dir="${FACTORY_LEAD_STATE_DIR:-/var/lib/factory-lead}/events/$nr"
mkdir -p "$dir"
deadline=$(( $(date +%s) + ${WAIT_SECONDS:-6600} ))
while true; do
  seen=$(cat "$dir/.seen" 2>/dev/null || echo 0)
  new=$(find -L "$dir" -maxdepth 1 -type f -regex '.*/[0-9]+$' -printf '%f\n' | sort -n | awk -v s="$seen" '$1 > s')
  if [ -n "$new" ]; then
    for n in $new; do echo "===== Ereignis $n ====="; cat "$dir/$n"; echo; done
    echo "$new" | tail -1 > "$dir/.seen"
    echo "===== Ende der Ereignisse. Danach den Warte-Befehl wieder starten. ====="
    exit 0
  fi
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "KEIN EREIGNIS. Starte den Warte-Befehl ohne Meldung an den Nutzer neu."
    exit 0
  fi
  sleep "${WAIT_POLL:-10}"
done
