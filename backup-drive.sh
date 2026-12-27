#!/usr/bin/env bash
# Copies HomeChore's data to its own folder on a My Book (or another drive) every night.
#   ./backup-drive.sh setup            find the My Book and turn on nightly copies
#   ./backup-drive.sh setup /path      use this mounted drive instead
#   ./backup-drive.sh run              copy now
#   ./backup-drive.sh off              stop the nightly copies (files already copied stay)
# It only ever adds to, and tidies, its own "HomeChore Backups" folder. Nothing else on the drive is touched.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; CONF="$HERE/data/backup-drive.conf"; STATUS="$HERE/data/backup-drive.json"; NAME="HomeChore Backups"; KEEP=60
UNITS="${HOMECHORE_UNITS:-/etc/systemd/system}"; URL="${HOMECHORE_URL:-http://127.0.0.1:8090}"
if [ "$(id -u)" -ne 0 ]; then exec sudo --preserve-env=HOMECHORE_UNITS,HOMECHORE_URL "$HERE/backup-drive.sh" "$@"; fi

say() { # ok|problem, message: shown on screen and in the app's settings
  python3 - "$STATUS" "$1" "$2" "${3:-}" <<'P'
import json, os, sys, time
f, state, msg, folder = sys.argv[1:]; old = {}
try: old = json.load(open(f))
except Exception: pass
now = int(time.time() * 1000); new = {'ok': state == 'ok', 'message': msg, 'checked_at': now, 'saved_at': now if state == 'ok' else old.get('saved_at'), 'folder': folder or old.get('folder', '')}
json.dump(new, open(f + '.tmp', 'w')); os.replace(f + '.tmp', f); os.chmod(f, 0o644)
P
  echo "$2"
}
# Prints "UUID<tab>mount point" for each mounted partition that looks like a My Book, largest first.
find_drive() {
  lsblk -J -b -o UUID,LABEL,MODEL,SIZE,MOUNTPOINT | python3 -c '
import json, re, sys
out = []
def walk(d, model):
    model = d.get("model") or model or ""
    mp = d.get("mountpoint")
    if mp and d.get("uuid") and mp not in ("/", "/boot", "/boot/efi", "[SWAP]") and re.search(r"my[ _-]?book", " ".join([model, d.get("label") or "", mp]), re.I): out.append((int(d.get("size") or 0), d["uuid"], mp))
    for c in d.get("children") or []: walk(c, model)
for d in json.load(sys.stdin)["blockdevices"]: walk(d, "")
for s, u, m in sorted(out, reverse=True): print(u + "\t" + m)'
}
where() { findmnt -rn -S "UUID=$1" -o TARGET 2>/dev/null | head -1 | python3 -c 'import sys,re; print(re.sub(r"\\x([0-9a-f]{2})", lambda m: chr(int(m[1],16)), sys.stdin.read().strip()))'; }

ask() { curl -fsS --max-time 120 -H @<(printf 'Authorization: Bearer %s\n' "$(cat "$HERE/data/backup-token")") "$URL/api/server/$1" -o "$2"; }
# Checked on the server's own disk, because some drive formats don't allow the locks this needs.
sound() { python3 - "$1" "$2" <<'P'
import shutil, sqlite3, sys, tempfile, os
t = tempfile.mkdtemp(); f = os.path.join(t, 'c.db')
try:
    shutil.copyfile(sys.argv[1], f); d = sqlite3.connect(f); ok = d.execute('PRAGMA integrity_check').fetchone()[0] == 'ok' and d.execute('SELECT COUNT(*) FROM ' + sys.argv[2]).fetchone() is not None; d.close()
except Exception: ok = False
finally: shutil.rmtree(t, ignore_errors=True)
sys.exit(0 if ok else 1)
P
}
# Copies one database into a folder as NAME-<date>.db and keeps the newest $KEEP. Only files this script made can match.
save() { # what to ask for, folder, name, a table it must have
  local tmp="$2/.copying"
  ask "$1" "$tmp" || { rm -f "$tmp"; say problem "HomeChore didn't answer, so nothing was copied."; return 1; }
  sound "$tmp" "$4" || { rm -f "$tmp"; say problem "The copy came out damaged, so it was thrown away. The older copies are fine."; return 1; }
  mv -f "$tmp" "$2/$3-$(date +%F).db"
  find "$2" -maxdepth 1 -type f -name "$3-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].db" | sort -r | tail -n +$((KEEP + 1)) | while IFS= read -r f; do rm -f -- "$f"; done
}
run() {
  [ -f "$CONF" ] && [ "$(cat "$CONF")" != off ] || { echo "Nightly copies aren't set up yet. Run: ./backup-drive.sh setup"; return 1; }
  local uuid at dir to list home; uuid="$(cat "$CONF")"; at="$(where "$uuid" || true)"
  # Without this check, an unplugged drive would quietly fill the server's own disk.
  [ -n "$at" ] || { say problem "The backup drive isn't connected."; return 1; }
  dir="$at/$NAME"
  mkdir -p "$dir/images" 2>/dev/null && : > "$dir/.copying" 2>/dev/null || { say problem "The backup drive can't be written to."; return 1; }
  rm -f "$dir/.copying"; list="$(mktemp)"
  ask households "$list" || { rm -f "$list"; say problem "HomeChore didn't answer, so nothing was copied."; return 1; }
  # The first household goes in the main folder, as it always has. Others get their own folder under households/.
  while IFS= read -r home; do
    [[ "$home" =~ ^(\.|households/[0-9a-f-]+)$ ]] || { rm -f "$list"; say problem "HomeChore sent back something unexpected, so the copy was stopped."; return 1; }
    to="$dir"; [ "$home" = . ] || to="$dir/$home"; mkdir -p "$to/images"
    save "backup?home=$home" "$to" homechore members || { rm -f "$list"; return 1; }
    if [ -d "$HERE/data/$home/images" ]; then
      ( cd "$HERE/data/$home/images" && for f in *; do if [ -f "$f" ] && [ ! -s "$to/images/$f" ]; then cp -- "$f" "$to/images/.part" && mv -f -- "$to/images/.part" "$to/images/$f"; fi; done ) || { rm -f "$list"; say problem "The recipes and chores were copied, but some photos weren't. The drive may be full."; return 1; }
    fi
  done < "$list"
  rm -f "$list"; save accounts "$dir" accounts users || return 1
  sync -f "$dir" 2>/dev/null || true
  say ok "Copied to $dir" "$dir"
}

case "${1:-run}" in
  setup)
    if [ -n "${2:-}" ]; then
      at="$(findmnt -n -o TARGET --target "$2" 2>/dev/null || true)"; uuid="$(findmnt -n -o UUID --target "$2" 2>/dev/null || true)"
      [ -n "$uuid" ] && [ "$at" != "/" ] || { echo "$2 isn't on a separate connected drive."; exit 1; }
    else
      found="$(find_drive)"; [ -n "$found" ] || { echo "I couldn't find a connected My Book. Plug it in, open it once in CasaOS, then run: ./backup-drive.sh setup"; exit 1; }
      uuid="$(printf '%s\n' "$found" | head -1 | cut -f1)"
    fi
    printf '%s\n' "$uuid" > "$CONF"
    cat > "$UNITS/homechore-backup.service" <<U
[Unit]
Description=Copy HomeChore data to the backup drive
[Service]
Type=oneshot
ExecStart="$HERE/backup-drive.sh" run
U
    cat > "$UNITS/homechore-backup.timer" <<U
[Unit]
Description=Nightly HomeChore copy to the backup drive
[Timer]
OnCalendar=*-*-* 03:40:00
Persistent=true
[Install]
WantedBy=timers.target
U
    systemctl daemon-reload; systemctl enable --now homechore-backup.timer >/dev/null 2>&1; run ;;
  run) run ;;
  off) systemctl disable --now homechore-backup.timer >/dev/null 2>&1 || true; rm -f "$UNITS/homechore-backup.service" "$UNITS/homechore-backup.timer" "$STATUS"; echo off > "$CONF"; systemctl daemon-reload || true; echo "Nightly copies are off. The files already on the drive are still there." ;;
  *) echo "Use: setup, run or off"; exit 1 ;;
esac
