#!/usr/bin/env bash
# Richtet die Software Factory auf einem frischen Ubuntu-Server ein (Ubuntu 24.04).
# Aufruf als root im Repo-Ordner:  ./setup.sh
# Mehrfach ausführen ist ok: bereits installierte Teile werden übersprungen.
set -euo pipefail
cd "$(dirname "$0")"
FACTORY_DIR="$(pwd)"
CONF_DIR=/etc/software-factory

say() { printf "\n\033[1m▶ %s\033[0m\n" "$*"; }
[ "$(id -u)" -eq 0 ] || { echo "Bitte als root ausführen (sudo ./setup.sh)"; exit 1; }
export DEBIAN_FRONTEND=noninteractive

say "Systempakete"
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg jq unzip git >/dev/null

if ! command -v docker >/dev/null; then
  say "Docker installieren"
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
  systemctl enable --now docker >/dev/null
fi

if ! command -v gh >/dev/null; then
  say "GitHub CLI installieren"
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg
  chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list
  apt-get update -qq && apt-get install -y -qq gh >/dev/null
fi

if [ ! -x /root/.bun/bin/bun ]; then
  say "Bun installieren"
  curl -fsSL https://bun.sh/install | bash >/dev/null 2>&1
fi

say "Konfiguration unter $CONF_DIR"
install -d -m 700 "$CONF_DIR"
NEW_CONF=0
[ -f "$CONF_DIR/config.json" ] || { cp factory.config.example.json "$CONF_DIR/config.json"; NEW_CONF=1; echo "  Vorlage angelegt: $CONF_DIR/config.json (bitte anpassen)"; }
[ -f "$CONF_DIR/secrets.env" ] || { touch "$CONF_DIR/secrets.env"; chmod 600 "$CONF_DIR/secrets.env"; }
install -d /var/lib/software-factory/jobs
# Vorschau: Server-IP und zufälliges Passwort eintragen, falls noch "AUTO"
if jq -e '.preview.host == "AUTO" or .preview.password == "AUTO"' "$CONF_DIR/config.json" >/dev/null 2>&1; then
  IP=$(curl -fsS4 https://ifconfig.me || hostname -I | awk '{print $1}')
  PW=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)
  TMP=$(mktemp)
  jq --arg ip "$IP" --arg pw "$PW" '.preview.host = (if .preview.host == "AUTO" then $ip else .preview.host end) | .preview.password = (if .preview.password == "AUTO" then $pw else .preview.password end)' "$CONF_DIR/config.json" > "$TMP" && mv "$TMP" "$CONF_DIR/config.json" && chmod 600 "$CONF_DIR/config.json"
  echo "  Vorschau: http://$IP:4001… · Login factory · Passwort in $CONF_DIR/config.json"
  echo "  Für HTTPS (empfohlen): eine Subdomain auf $IP zeigen lassen und unter preview.domain eintragen (siehe docs/einrichtung.md)"
fi
docker pull -q caddy:2-alpine >/dev/null

say "Speicher der Agent-Container"
# Startwert aus dem RAM dieser Maschine (in einem Container dessen Grenze), Rechenweg in docs/einstellungen.md.
# Gefragt wird nur bei neu angelegter Einstellung und mit Terminal, sonst ändert sich nichts.
RAM_MB=$(( $(awk '/^MemTotal:/ {print $2}' /proc/meminfo) / 1024 ))
SET_MEM=$(jq -r '.containerMemory // "3g"' "$CONF_DIR/config.json")
ADVICE=$(/root/.bun/bin/bun scripts/memory-advice.ts "$RAM_MB" "$(jq -c '.preview // null' "$CONF_DIR/config.json")" "$SET_MEM") || ADVICE='{"gb":null,"text":"Kein Speicher-Vorschlag (Rechenteil nicht ausführbar)."}'
SUGGEST=$(echo "$ADVICE" | jq -r '.gb // empty')
ADVICE_TEXT=$(echo "$ADVICE" | jq -r .text)
if [ "$NEW_CONF" = 1 ]; then
  echo "  $ADVICE_TEXT"
  if [ -n "$SUGGEST" ] && [ -t 0 ]; then
    read -r -p "  Speicher-Grenze auf ${SUGGEST} GB setzen? [J/n] " ANSWER || ANSWER=n
    case "$ANSWER" in
      ""|j|J|ja|Ja)
        TMP=$(mktemp)
        jq --arg m "${SUGGEST}g" '.containerMemory = $m' "$CONF_DIR/config.json" > "$TMP" && mv "$TMP" "$CONF_DIR/config.json" && chmod 600 "$CONF_DIR/config.json"
        echo "  Eingestellt: containerMemory = ${SUGGEST}g" ;;
      *) echo "  Unverändert: containerMemory = $SET_MEM (Wert der Vorlage)" ;;
    esac
  else
    echo "  Unverändert: containerMemory = $SET_MEM (ohne Terminal wird nichts gefragt und nichts geändert)"
  fi
else
  case "$ADVICE_TEXT" in Maschine*) echo "  $ADVICE_TEXT" ;; esac
  echo "  Eingestellt: containerMemory = $SET_MEM, berechneter Startwert: ${SUGGEST:-keiner} GB (nichts geändert)"
fi
echo "  Nach echten Bauten zeigt factory-measure im Abschnitt „Speicher“, ob der Wert passt. Seinen Vorschlag bitte übernehmen."

say "Job-Image bauen (dauert beim ersten Mal ein paar Minuten)"
docker build -q -t software-factory-job:latest -f image/Dockerfile . >/dev/null
echo "  ✓ software-factory-job:latest"

say "Matt Pococks Skills (Plugin auf dem geprüften Stand aus skills.json)"
# Eine Quelle für Chats und Bauten: der Runner bindet diesen Plugin-Ordner nur lesend in jeden Lauf ein
SKILLS_OK=1
./scripts/install-skills.sh || SKILLS_OK=0

say "Befehl factory-measure einrichten"
printf '#!/bin/sh\nexec /root/.bun/bin/bun %s/scripts/factory-measure.ts "$@"\n' "$FACTORY_DIR" > /usr/local/bin/factory-measure
chmod +x /usr/local/bin/factory-measure
# factory-stats ist in factory-measure aufgegangen (Abschnitt „Läufe“): alten Befehl wegräumen
rm -f /usr/local/bin/factory-stats
# Den Verbesserungs-Lauf gibt es nicht mehr (die Retro nach jedem Merge übernimmt das): Überbleibsel wegräumen
rm -f /usr/local/bin/factory-improve /var/lib/software-factory/improve-requested /var/lib/software-factory/improve-last
rm -rf /var/lib/software-factory/improve-work
printf '#!/bin/sh\n# Neue Version der Factory übernehmen (z. B. nach dem Merge einer Änderung im Factory-Repo). Nur, wenn kein Bau läuft.\nset -e\ncd %s && git pull --ff-only && { [ ! -x scripts/install-skills.sh ] || ./scripts/install-skills.sh; } && docker build -q -t software-factory-job:latest -f image/Dockerfile . >/dev/null && systemctl restart software-factory && echo "Factory aktualisiert: $(git log -1 --format=%%s)"\n' "$FACTORY_DIR" > /usr/local/bin/factory-rollout
chmod +x /usr/local/bin/factory-rollout

say "Anzeige: Board, Statusseite oder beides"
# Wo der Stand zu sehen ist (Einstellung anzeige, siehe docs/einstellungen.md). Gefragt wird nur mit Terminal und ohne Eintrag.
ANZEIGE=$(jq -r '.anzeige // empty' "$CONF_DIR/config.json")
if [ -z "$ANZEIGE" ] && [ -t 0 ]; then
  read -r -p "  Wo willst du den Stand sehen? board, statusseite oder beides [beides] " ANSWER || ANSWER=""
  case "${ANSWER:-beides}" in
    b|board) ANZEIGE=board ;; s|statusseite) ANZEIGE=statusseite ;; *) ANZEIGE=beides ;;
  esac
  TMP=$(mktemp)
  jq --arg a "$ANZEIGE" '.anzeige = $a' "$CONF_DIR/config.json" > "$TMP" && mv "$TMP" "$CONF_DIR/config.json" && chmod 600 "$CONF_DIR/config.json"
fi
echo "  anzeige = ${ANZEIGE:-(kein Eintrag: Board wie bisher, falls eingerichtet)}"
case "$ANZEIGE" in
  statusseite|beides)
    # Statusseite (nur lesend, 127.0.0.1:4100) direkt aus diesem Ordner; ein Neustart übernimmt eine neue Version
    sed "s#/opt/software-factory#$FACTORY_DIR#g" extras/factory-status/factory-status.service > /etc/systemd/system/factory-status.service
    systemctl daemon-reload
    systemctl enable factory-status >/dev/null 2>&1 && systemctl restart factory-status
    echo "  ✓ Statusseite auf http://127.0.0.1:4100 (von außen über einen Proxy, siehe docs/extras.md)" ;;
esac
case "$ANZEIGE" in board|beides) jq -e '.project' "$CONF_DIR/config.json" >/dev/null || echo "  Das Board verknüpft ./scripts/add-repo.sh beim Anbinden des Repos." ;; esac

say "Runner als Dienst einrichten"
sed "s#/opt/software-factory#$FACTORY_DIR#g" deploy/software-factory.service > /etc/systemd/system/software-factory.service
systemctl daemon-reload
systemctl enable software-factory >/dev/null 2>&1

# Was fehlt noch?
MISSING=()
grep -qE '^(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY)=.' "$CONF_DIR/secrets.env" || MISSING+=("Claude-Login: Token in $CONF_DIR/secrets.env (siehe docs/einrichtung.md)")
gh auth status >/dev/null 2>&1 || MISSING+=("GitHub-Login: gh auth login -s project")
[ "$SKILLS_OK" = 1 ] || MISSING+=("Matt Pococks Skills: Claude Code installieren (curl -fsSL https://claude.ai/install.sh | bash), dann ./scripts/install-skills.sh")
jq -e '.repos | map(select(. != "DEIN-GITHUB-NAME/dein-repo")) | length > 0' "$CONF_DIR/config.json" >/dev/null || MISSING+=("Repo anbinden: ./scripts/add-repo.sh besitzer/repo")

if [ ${#MISSING[@]} -eq 0 ]; then
  systemctl restart software-factory
  say "Fertig. Die Factory läuft."
  echo "  Logs ansehen: journalctl -u software-factory -f"
else
  say "Installiert. Bevor die Factory startet, fehlt noch:"
  for m in "${MISSING[@]}"; do echo "  • $m"; done
  echo "  Danach: systemctl restart software-factory"
fi
