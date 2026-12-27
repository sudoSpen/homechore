#!/usr/bin/env bash
# Checks when install.sh rebuilds and when it stops early, with stand-ins for Docker, curl and sudo.
set -euo pipefail
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; R=$(cd "$(dirname "$0")/.." && pwd)
mkdir "$T/bin" "$T/app"; cp "$R/install.sh" "$R/VERSION" "$R/.gitignore" "$T/app"; cd "$T/app"
printf '#!/bin/sh\necho "$@" >> "%s/calls"\n[ "$1 $2" = "container inspect" ] && exit 1\ncase "$*" in *"up -d"*) [ -e "%s/broken" ] && exit 1; cp VERSION "%s/live";; esac\nexit 0\n' "$T" "$T" "$T" > "$T/bin/docker"
printf '#!/bin/sh\n[ -s "%s/live" ] || exit 7\necho "{\\"ok\\":true,\\"version\\":\\"$(cat "%s/live")\\"$([ -e "%s/new" ] && echo ",\\"setup\\":true")}"\n' "$T" "$T" "$T" > "$T/bin/curl"
printf '#!/bin/sh\nexec "$@"\n' > "$T/bin/sudo"; printf '#!/bin/sh\nexit 0\n' > "$T/bin/chown"; cp "$T/bin/chown" "$T/bin/tailscale"
printf '#!/bin/sh\ntouch data/backup-drive.conf\n' > backup-drive.sh; chmod +x "$T"/bin/* backup-drive.sh; export PATH="$T/bin:$PATH"
git init -q; git config user.email t@example.com; git config user.name t; git add -A; git commit -qm one
run() { : > "$T/calls"; OUT=$(./install.sh "$@" 2>&1) || true; grep -q "up -d" "$T/calls" && BUILT=yes || BUILT=no; }
want() { [ "$BUILT" = "$1" ] || { echo "FAIL: $2 (built: $BUILT)"; echo "$OUT"; exit 1; }; echo "ok: $2"; }
run; want yes "first install builds"
run; want no "second run stops"; echo "$OUT" | grep -q "already on the most recent version of HomeChore ($(cat VERSION))"; [ ! -s "$T/calls" ]
run --force; want yes "--force builds"
echo 9.9.9 > VERSION; git commit -qam two; run; want yes "a new version builds"; run; want no "then stops"
echo TZ=UTC > .env; run; want yes "changed settings build"; run; want no "then stops"
: > "$T/live"; run; want yes "a stopped app is started"
rm data/backup-drive.conf; run; want no "no backup drive yet: no rebuild"; [ -f data/backup-drive.conf ] && echo "ok: but it looks for the drive"
echo 9.9.10 > VERSION; git commit -qam three; touch "$T/broken"; run; want yes "a failed build"; rm "$T/broken"; run; want yes "is tried again"
echo ABCDE-12345 > data/setup-code.txt; touch "$T/new"; run; echo "$OUT" | grep -q ABCDE-12345 && echo "ok: shows the setup code"; rm "$T/new"; run; ! echo "$OUT" | grep -q ABCDE && echo "ok: until the first account exists"
echo "All install checks passed"
