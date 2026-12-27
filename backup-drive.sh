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

run() {
  [ -f "$CONF" ] && [ "$(cat "$CONF")" != off ] || { echo "Nightly copies aren't set up yet. Run: ./backup-drive.sh setup"; return 1; }
  local uuid at dir tmp day; uuid="$(cat "$CONF")"; at="$(where "$uuid" || true)"
  # Without this check, an unplugged drive would quietly fill the server's own disk.
  [ -n "$at" ] || { say problem "The backup drive isn't connected."; return 1; }
  dir="$at/$NAME"; tmp="$dir/.copying"; day="$(date +%F)"
  mkdir -p "$dir/images" 2>/dev/null && : > "$tmp" 2>/dev/null || { say problem "The backup drive can't be written to."; return 1; }
  curl -fsS --max-time 120 "$URL/api/backup" -o "$tmp" || { rm -f "$tmp"; say problem "HomeChore didn't answer, so nothing was copied."; return 1; }
  python3 - "$tmp" <<'P' || { rm -f "$tmp"; say problem "The copy came out damaged, so it was thrown away. The older copies are fine."; return 1; }
import shutil, sqlite3, sys, tempfile, os
# Checked on the server's own disk, because some drive formats don't allow the locks this needs.
t = tempfile.mkdtemp(); f = os.path.join(t, 'c.db')
try:
    shutil.copyfile(sys.argv[1], f); d = sqlite3.connect(f); ok = d.execute('PRAGMA integrity_check').fetchone()[0] == 'ok' and d.execute('SELECT COUNT(*) FROM members').fetchone() is not None; d.close()
except Exception: ok = False
finally: shutil.rmtree(t, ignore_errors=True)
sys.exit(0 if ok else 1)
P
  mv -f "$tmp" "$dir/homechore-$day.db"
  if [ -d "$HERE/data/images" ]; then
    ( cd "$HERE/data/images" && for f in *; do if [ -f "$f" ] && [ ! -s "$dir/images/$f" ]; then cp -- "$f" "$dir/images/.part" && mv -f -- "$dir/images/.part" "$dir/images/$f"; fi; done ) || { say problem "The recipes and chores were copied, but some photos weren't. The drive may be full."; return 1; }
  fi
  # Keep the newest $KEEP days. Only files this script made can match.
  find "$dir" -maxdepth 1 -type f -name 'homechore-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].db' | sort -r | tail -n +$((KEEP + 1)) | while IFS= read -r f; do rm -f -- "$f"; done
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
