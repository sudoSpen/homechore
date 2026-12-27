#!/usr/bin/env bash
# Installs or updates HomeChore. Safe to run again: your data lives in ./data and is never touched.
set -euo pipefail
cd "$(dirname "$0")"
SUDO=""; [ "$(id -u)" -eq 0 ] || SUDO="sudo"
# Until someone makes the first account, show the code that proves it's you.
code() {
  curl -fsS -m 5 http://127.0.0.1:8090/api/health 2>/dev/null | grep -q '"setup":true' || return 0
  echo; echo "Next: open HomeChore and make your account."; echo "Your setup code is:  $($SUDO cat data/setup-code.txt)"; echo
}
# Nothing to do if this exact code and settings are already installed and answering. --force rebuilds anyway.
stamp() { local c; c=$(git rev-parse HEAD 2>/dev/null) || return 0; echo "$c $(git diff HEAD 2>/dev/null | cksum) $(cksum < .env)"; }
VERSION=$(cat VERSION)
if [ "${1:-}" != "--force" ] && [ -f .env ] && [ -f .installed ] && [ -n "$(stamp)" ] && [ "$(stamp)" = "$(cat .installed)" ] \
  && curl -fsS -m 5 http://127.0.0.1:8090/api/health 2>/dev/null | grep -qF "\"version\":\"$VERSION\""; then
  echo "You're already on the most recent version of HomeChore ($VERSION)."
  [ -f data/backup-drive.conf ] || $SUDO ./backup-drive.sh setup || true # the drive may have been plugged in since
  code; exit 0
fi

command -v docker >/dev/null || { echo "Docker isn't installed on this machine. Run this on your home server."; exit 1; }
$SUDO docker compose version >/dev/null 2>&1 || { echo "Docker Compose is missing. Paste this message to Claude."; exit 1; }

# The blank page we used to test Tailscale holds the same port.
if $SUDO docker container inspect homechore-test >/dev/null 2>&1; then echo "Removing the test page..."; $SUDO docker rm -f homechore-test >/dev/null; fi

# If the folder was downloaded with sudo, hand it back to you.
[ -w . ] || $SUDO chown -R "$(id -u):$(id -g)" .
mkdir -p data
$SUDO chown -R 1000:1000 data

if [ ! -f .env ]; then
  NAME=$(tailscale status --json 2>/dev/null | grep -m1 '"DNSName"' | sed 's/.*: *"\([^"]*\)\.".*/\1/' || true)
  { [ -n "$NAME" ] && echo "APP_URL=https://$NAME"; echo "TZ=America/Denver"; } > .env
fi

echo "Building HomeChore. The first time can take a few minutes..."
$SUDO docker compose up -d --build
# Clear out this app's own replaced builds. Nothing from your other apps matches this label.
$SUDO docker image prune -f --filter label=com.docker.compose.project=homechore >/dev/null 2>&1 || true

printf "Starting"
for _ in $(seq 1 40); do
  if curl -fsS http://127.0.0.1:8090/api/health >/dev/null 2>&1; then
    echo; echo "HomeChore $VERSION is running."
    stamp > .installed 2>/dev/null || true
    if command -v tailscale >/dev/null && ! $SUDO tailscale serve status 2>/dev/null | grep -q ':8090'; then $SUDO tailscale serve --bg 8090; fi
    # Nightly copies to the My Book, unless they're already set up or were turned off.
    [ -f data/backup-drive.conf ] || $SUDO ./backup-drive.sh setup || true
    grep APP_URL .env | sed 's/APP_URL=/Open: /' || true
    code
    exit 0
  fi
  printf "."; sleep 1.5
done
echo; echo "HomeChore didn't start. Paste this to Claude:"; $SUDO docker compose logs --tail 40; exit 1
