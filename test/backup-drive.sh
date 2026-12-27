#!/usr/bin/env bash
# Runs backup-drive.sh against a pretend drive and a real HomeChore. Needs root and Linux.   sudo bash test/backup-drive.sh
set -uo pipefail
R="$(cd "$(dirname "$0")/.." && pwd)"; T="$(mktemp -d)"; D="$T/media/My Book"; H="$T/home chore"; F=0
mkdir -p "$T/bin" "$T/units" "$D/Movies" "$H/data/images"; cp "$R/backup-drive.sh" "$H/"; echo keep > "$D/Movies/film.mkv"; echo photo > "$H/data/images/a.jpg"
cat > "$T/bin/lsblk" <<X
#!/bin/sh
echo '{"blockdevices":[{"uuid":null,"label":null,"model":"SSD 870","size":500,"mountpoint":null,"children":[{"uuid":"root-1","label":null,"model":null,"size":499,"mountpoint":"/"}]},{"uuid":null,"label":null,"model":"My Book 25EE","size":8000,"mountpoint":null,"children":[{"uuid":"book-1","label":"Media","model":null,"size":7999,"mountpoint":"$D"}]}]}'
X
cat > "$T/bin/findmnt" <<X
#!/bin/sh
[ -e "$T/unplugged" ] && exit 1; case "\$*" in *book-1*) printf '%s\n' "$T/media/My\\\\x20Book";; *) exit 1;; esac
X
printf '#!/bin/sh\necho "$@" >> "%s/systemctl.log"\n' "$T" > "$T/bin/systemctl"; chmod +x "$T/bin/"*
export PATH="$T/bin:$PATH" HOMECHORE_UNITS="$T/units" HOMECHORE_URL=http://127.0.0.1:8127
# an account and a second household to copy
DATA_DIR="$H/data" PORT=8127 STARTER_RECIPES=0 node "$R/src/main.js" >/dev/null 2>&1 & P=$!; sleep 3
python3 - "$H/data" <<'Y'
import json, sys, urllib.request
def go(p, b, c=''):
    r = urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8127/api' + p, json.dumps(b).encode(), {'x-homechore': '1', 'x-app': '2', 'cookie': c})); return json.load(r), (r.headers.get('set-cookie') or '').split(';')[0]
pw = 'three brown foxes'; _, a = go('/account/setup', {'code': open(sys.argv[1] + '/setup-code.txt').read(), 'username': 'ann', 'password': pw, 'name': 'Ann'})
t = go('/account/invites', {'kind': 'home'}, a)[0]['path'].split('=')[1]; go('/account/invite/accept', {'token': t, 'username': 'cal', 'password': pw, 'name': 'Cal', 'household': 'Elm'})
Y
O="$(ls "$H/data/households")"; echo two > "$H/data/households/$O/images/b.jpg"
ok() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; F=1; fi; }; B="$D/HomeChore Backups"; S="$H/data/backup-drive.json"; go() { "$H/backup-drive.sh" "$@" >"$T/out" 2>&1; }
go run; ok "says when it isn't set up" 'grep -q "set up yet" "$T/out"'
go setup; cat "$T/out"; TODAY="$B/homechore-$(date +%F).db"
ok "finds the My Book by its model" '[ "$(cat "$H/data/backup-drive.conf")" = book-1 ]'; ok "copies the data" '[ -s "$TODAY" ]'; ok "copies photos" '[ "$(cat "$B/images/a.jpg")" = photo ]'
ok "copies the other household into its own folder" '[ -s "$B/households/$O/homechore-$(date +%F).db" ] && [ "$(cat "$B/households/$O/images/b.jpg")" = two ] && [ ! -e "$B/images/b.jpg" ]'; ok "copies the logins" '[ -s "$B/accounts-$(date +%F).db" ]'
ok "turns on the nightly timer" 'grep -q "enable --now homechore-backup.timer" "$T/systemctl.log" && grep -q "backup-drive.sh\" run" "$T/units/homechore-backup.service"'; ok "reports success" 'grep -q "\"ok\": true" "$S"'
for i in $(seq 1 70); do : > "$B/homechore-2020-01-$(printf %02d $((i % 28 + 1))).db"; : > "$B/homechore-$((2000 + i / 28))-02-$(printf %02d $((i % 28 + 1))).db"; done; echo mine > "$B/my notes.txt"; go run
ok "keeps 60 days" '[ "$(ls "$B" | grep -c "^homechore-")" = 60 ] && [ -s "$TODAY" ]'; ok "leaves other files alone" '[ "$(cat "$B/my notes.txt")" = mine ] && [ "$(cat "$D/Movies/film.mkv")" = keep ]'
touch "$T/unplugged"; before="$(find "$T/media" | sort | md5sum)"; go run; ok "unplugged: writes nothing and says so" '[ "$before" = "$(find "$T/media" | sort | md5sum)" ] && grep -q "connected" "$S" && grep -q "\"ok\": false" "$S" && grep -q "saved_at\": 1" "$S"'; rm "$T/unplugged"
sum="$(md5sum < "$TODAY")"; printf '#!/bin/sh\nfor a; do last="$a"; done; case "$*" in */households*) echo . > "$last";; *) echo junk > "$last";; esac\n' > "$T/bin/curl"; chmod +x "$T/bin/curl"; go run; ok "damaged copy is refused, the good one stays" 'grep -q damaged "$S" && [ "$sum" = "$(md5sum < "$TODAY")" ] && [ ! -e "$B/.copying" ]'; rm "$T/bin/curl"
kill $P; sleep .5; go run; ok "app not running is reported" 'grep -q "answer" "$S" && [ "$sum" = "$(md5sum < "$TODAY")" ]'
go off; ok "off stays off and keeps the copies" '[ "$(cat "$H/data/backup-drive.conf")" = off ] && [ -s "$TODAY" ] && [ ! -e "$T/units/homechore-backup.timer" ]'
# a copy has to be usable
python3 -c "import sqlite3,sys; d=sqlite3.connect('file:'+sys.argv[1].replace(' ','%20')+'?mode=ro',uri=True); print('restorable, version of tables:', d.execute(\"select count(*) from sqlite_master where type='table'\").fetchone()[0])" "$TODAY" || F=1
rm -rf "$T"; exit $F
