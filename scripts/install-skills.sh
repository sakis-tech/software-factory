#!/usr/bin/env bash
# Bringt Matt Pococks Skills auf dem Server auf den geprüften Stand (skills.json im Fork, software-factory#10):
# Plugin mattpocock-skills aus Matts eigenem Verzeichnis (Marketplace "mattpocock"), festgenagelt auf den Commit.
# Entfernt das gleichnamige Plugin aus Anthropics Verzeichnis. Mehrfach ausführen ist ok: Was stimmt, bleibt.
# Aufruf als der Nutzer, dessen Claude Code die Chats führt (auf dem Server root):  ./scripts/install-skills.sh
# Nur ausführen, wenn kein Bau läuft (docker ps --filter label=software-factory=1 ist leer).
set -euo pipefail
cd "$(dirname "$0")/.."
PIN_FILE="$(pwd)/skills.json"
CLAUDE="$(command -v claude || echo "$HOME/.local/bin/claude")"
[ -x "$CLAUDE" ] || { echo "Claude Code fehlt (claude nicht gefunden). Erst installieren: curl -fsSL https://claude.ai/install.sh | bash"; exit 1; }
command -v jq >/dev/null || { echo "jq fehlt"; exit 1; }

REPO=$(jq -r .repo "$PIN_FILE"); MP=$(jq -r .marketplace "$PIN_FILE"); PLUGIN=$(jq -r .plugin "$PIN_FILE"); PIN=$(jq -r .commit "$PIN_FILE")
[[ "$PIN" =~ ^[0-9a-f]{40}$ ]] || { echo "skills.json: commit ist kein vollständiger Commit-Hash"; exit 1; }
DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins"
KNOWN="$DIR/known_marketplaces.json"; INSTALLED="$DIR/installed_plugins.json"

mp_ref() { jq -r --arg m "$MP" '.[$m].source.ref // empty' "$KNOWN" 2>/dev/null || true; }
plugin_sha() { jq -r --arg id "$PLUGIN@$MP" '.plugins[$id][0].gitCommitSha // empty' "$INSTALLED" 2>/dev/null || true; }
has_plugin() { jq -e --arg id "$1" '.plugins[$id] | length > 0' "$INSTALLED" >/dev/null 2>&1; }

# 1. Matts Verzeichnis, festgenagelt auf den geprüften Commit (eine feste Ref: Aktualisieren verschiebt den Stand nicht)
if [ "$(mp_ref)" != "$PIN" ]; then
  if jq -e --arg m "$MP" 'has($m)' "$KNOWN" >/dev/null 2>&1; then
    has_plugin "$PLUGIN@$MP" && "$CLAUDE" plugin uninstall "$PLUGIN@$MP" >/dev/null
    "$CLAUDE" plugin marketplace remove "$MP" >/dev/null
  fi
  echo "  Verzeichnis $MP ($REPO) auf Stand ${PIN:0:7}"
  "$CLAUDE" plugin marketplace add "$REPO#$PIN" >/dev/null
fi

# 2. Plugin auf genau diesem Stand
if [ "$(plugin_sha)" != "$PIN" ]; then
  has_plugin "$PLUGIN@$MP" && "$CLAUDE" plugin uninstall "$PLUGIN@$MP" >/dev/null
  echo "  Plugin $PLUGIN@$MP installieren"
  "$CLAUDE" plugin install "$PLUGIN@$MP" >/dev/null
fi

# 3. Das gleichnamige Plugin aus Anthropics Verzeichnis entfernen (sonst zwei Plugins gleichen Namens mit verschiedenen Ständen)
if has_plugin "$PLUGIN@claude-plugins-official"; then
  echo "  Plugin $PLUGIN@claude-plugins-official entfernen"
  "$CLAUDE" plugin uninstall "$PLUGIN@claude-plugins-official" >/dev/null
fi

SHA=$(plugin_sha)
[ "$SHA" = "$PIN" ] || { echo "Fehler: installiert ist ${SHA:-nichts}, geprüft ist $PIN"; exit 1; }
echo "  ✓ $PLUGIN@$MP auf geprüftem Stand ${PIN:0:7} ($(jq -r .date "$PIN_FILE")). Laufende Chats sehen ihn nach einem neuen Chat."
