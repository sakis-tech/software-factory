#!/usr/bin/env bash
# Legt ein neues Projekt mit dem Startpaket (Ordner template/ dieses Repos) an und hängt es an deine Factory.
# Läuft auf deinem Rechner (nicht auf dem Server).
#
#   ./scripts/new-project.sh <projektname> [--public]
#
# Einstellungen (Umgebungsvariablen oder ~/.config/software-factory/env):
#   FACTORY_SERVER    SSH-Ziel deines Servers, z. B. root@203.0.113.10
#   FACTORY_DIR       Pfad der Factory auf dem Server (Standard: /opt/software-factory)
set -euo pipefail
[ -f "$HOME/.config/software-factory/env" ] && . "$HOME/.config/software-factory/env"

NAME="${1:?Aufruf: ./scripts/new-project.sh <projektname> [--public]}"
VISIBILITY="--private"; [ "${2:-}" = "--public" ] && VISIBILITY="--public"
TEMPLATE="$(cd "$(dirname "$0")/.." && pwd)/template"
SERVER="${FACTORY_SERVER:?FACTORY_SERVER fehlt, z. B. export FACTORY_SERVER=root@1.2.3.4}"
FDIR="${FACTORY_DIR:-/opt/software-factory}"
OWNER=$(gh api user --jq .login)
REPO="$OWNER/$NAME"

[ -d "$TEMPLATE" ] || { echo "Startpaket $TEMPLATE fehlt."; exit 1; }
[ -e "$NAME" ] && { echo "Ordner $NAME gibt es hier schon."; exit 1; }

echo "▶ Repo $REPO anlegen und Startpaket hineinlegen"
gh repo create "$REPO" $VISIBILITY >/dev/null
gh repo clone "$REPO" "$NAME" -- --quiet
cd "$NAME"
git symbolic-ref HEAD refs/heads/main
cp -a "$TEMPLATE/." .
git add -A
git commit -qm "Startpaket der Software Factory"
git push -q -u origin main

echo "▶ An die Factory auf $SERVER hängen"
ssh "$SERVER" "cd $FDIR && ./scripts/add-repo.sh $REPO"

echo
echo "Fertig: $(pwd)"
echo "Nächste Schritte:"
echo "  1. Briefing in docs/briefing.md legen"
echo "  2. Claude Code hier starten und /init ausführen"
echo "  3. Pro Feature: /mattpocock-skills:grill-with-docs, dann in derselben Sitzung /mattpocock-skills:to-spec (Matt Pococks Skills, siehe docs/pocock-workflow.md)"
