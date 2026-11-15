#!/usr/bin/env bash
# Task 570 variant-fetch debug — boots :7331, fetches the imdbplay master via
# the FULL card URL, prints the master, then curl -v the FIRST variant row
# showing curl's own exit code and error.
set -u
cd "$(dirname "$0")/.."
LOG=/tmp/px7331_var.log
rm -f "$LOG"
for pid in $(ss -ltnp 2>/dev/null | rg ':7331\b' | rg -o 'pid=([0-9]+)' -r '$1' | sort -u); do
  kill -9 "$pid" 2>/dev/null && echo "killed stale :7331 pid $pid"
done
sleep 1
PORT=7331 DATABASE_URL='file:///tmp/px7331/laws.db' SECRET_KEY='dev7331-secret' \
  node src/index.js > "$LOG" 2>&1 &
SRV=$!
trap 'kill -9 $SRV 2>/dev/null' EXIT
UP=0
for i in $(seq 1 60); do
  sleep 1
  if curl -s -m 3 http://127.0.0.1:7331/health | rg -q '"status":"ok"'; then UP=1; break; fi
done
[ "$UP" = 1 ] || { echo "FAIL boot"; tail -20 "$LOG"; exit 1; }
echo "server up"

python3 - <<'EOF'
import json, subprocess

def get(url):
    return subprocess.run(['curl','-s','-m','90','-H','X-Forwarded-Proto: http',url], capture_output=True, text=True).stdout

j = json.loads(get('http://127.0.0.1:7331/debug/source/imdbplay?type=movie&id=tmdb:27205&wait=18000&full=1'))
card = (j.get('results') or [{}])[0]
master = card.get('url','')
print('master len:', len(master))
m = get(master)
rows = [l.strip() for l in m.splitlines() if l.strip().startswith('http') and '.m3u8' in l]
print('master variant rows:', len(rows))
for r in rows[:3]:
    print('  row len:', len(r), '| head:', r[:80])
if rows:
    vrow = rows[0]
    # send the SAME proto header the playlist minting saw — hostUrlFromReq
    # clamps children to the request's own scheme (Task-321 clamp); a mixed
    # scheme test would TLS-fail on the minted https:// children.
    r = subprocess.run(['curl','-sv','-m','60','-H','X-Forwarded-Proto: http',vrow], capture_output=True, text=True)
    print('=== curl exit:', r.returncode)
    tail = (r.stderr or '').splitlines()[-8:]
    for l in tail: print('  ', l)
    print('  body head:', (r.stdout or '')[:150].replace('\n',' | '))
    # walk one segment (range-read through the same proxy)
    segs = [l.strip() for l in (r.stdout or '').splitlines() if l.strip().startswith('http') and '.m3u8' not in l]
    print('segment rows:', len(segs))
    if segs:
        print('seg[0] full:', segs[0])
        print('seg[0] len:', len(segs[0]))
        sc = subprocess.run(['curl','-s','-o','/dev/null','-w','%{http_code} bytes=%{size_download}','-m','60','-H','X-Forwarded-Proto: http','-r','0-65535',segs[0]], capture_output=True, text=True)
        print('SEGMENT range-read:', sc.stdout.strip(), '(206/200 = playable bytes)')
EOF
echo "=== proxy log lines ==="
rg "PhoeniX] proxy" "$LOG" | tail -5
echo "=== done"
