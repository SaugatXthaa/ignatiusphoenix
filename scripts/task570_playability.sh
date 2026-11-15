#!/usr/bin/env bash
# Task 570 playability floor — boots :7331, resolves the imdbplay vidbolt card,
# then walks its proxied HLS tree (master -> variant -> segment headers) to
# prove the self-proxy referer injection delivers playable bytes, and probes
# the animelover hideout card URL the same way.
set -u
cd "$(dirname "$0")/.."
LOG=/tmp/px7331_play.log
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
for i in $(seq 1 30); do
  sleep 1
  if curl -s -m 3 http://127.0.0.1:7331/health | rg -q '"status":"ok"'; then UP=1; break; fi
done
if [ "$UP" != "1" ]; then echo "FAIL server boot"; tail -30 "$LOG"; exit 1; fi
echo "server up (pid $SRV)"

# 1. get the imdbplay card
CARD=$(curl -s -m 90 "http://127.0.0.1:7331/debug/source/imdbplay?type=movie&id=tmdb:27205&wait=18000")
MASTER=$(echo "$CARD" | python3 -c "import json,sys; j=json.load(sys.stdin); print((j.get('results') or [{}])[0].get('url',''))")
echo "imdbplay master (proxied): ${MASTER:0:100}"
[ -n "$MASTER" ] || { echo "FAIL no master card"; exit 1; }

# 2. master through the proxy: expect #EXTM3U + variant + subtitle group
M=$(curl -s -m 30 "$MASTER")
echo "$M" | head -8
echo "$M" | rg -q '#EXTM3U' && echo "MASTER: #EXTM3U OK" || echo "MASTER: FAIL no #EXTM3U"
echo "$M" | rg -q 'EXT-X-MEDIA:TYPE=SUBTITLES' && echo "MASTER: subtitle group OK" || echo "MASTER: no subtitle group"
VARIANT=$(echo "$M" | rg -o '^[^#].*\.m3u8.*$' | head -1 | tr -d '\r')
echo "variant row: ${VARIANT:0:120}"

# 3. variant through the SAME proxy wrapping (the master rewritten absolute URLs)
if [ -n "$VARIANT" ]; then
  VABS=$(python3 - "$MASTER" "$VARIANT" <<'EOF'
import sys, urllib.parse
master, row = sys.argv[1], sys.argv[2]
q = urllib.parse.urlparse(master).query
real = urllib.parse.parse_qs(q).get('url', [None])[0]
import urllib.parse as up
print(up.urljoin(real, row))
EOF
)
  VPROX="http://127.0.0.1:7331/proxy?url=$(python3 -c "import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1],safe=''))" "$VABS")&referer=https%3A%2F%2Fvidbolt.xyz%2F&origin=https%3A%2F%2Fvidbolt.xyz"
  V=$(curl -s -m 30 "$VPROX")
  echo "$V" | rg -q '#EXTM3U' && echo "VARIANT: #EXTM3U OK ($(echo "$V" | rg -c 'EXTINF' || echo 0) EXTINF rows)" || { echo "VARIANT: FAIL"; echo "$V" | head -5; }
  SEG=$(echo "$V" | rg -o '^[^#].*$' | head -1 | tr -d '\r')
  if [ -n "$SEG" ]; then
    SABS=$(python3 - "$VABS" "$SEG" <<'EOF'
import sys, urllib.parse as up
print(up.urljoin(sys.argv[1], sys.argv[2]))
EOF
)
    CODE=$(curl -s -o /dev/null -w '%{http_code}' -m 30 -r 0-1023 "http://127.0.0.1:7331/proxy?url=$(python3 -c "import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1],safe=''))" "$SABS")&referer=https%3A%2F%2Fvidbolt.xyz%2F&origin=https%3A%2F%2Fvidbolt.xyz")
    echo "SEGMENT range-read: HTTP $CODE (206/200 = playable bytes)"
  fi
fi

# 4. animelover card URL head-check (hideout signed HLS)
AL=$(curl -s -m 90 "http://127.0.0.1:7331/debug/source/animelover?type=series&id=tmdb:127532:1:1&wait=18000")
ALU=$(echo "$AL" | python3 -c "import json,sys; j=json.load(sys.stdin); print((j.get('results') or [{}])[0].get('url',''))")
if [ -n "$ALU" ]; then
  AC=$(curl -s -m 30 -w '\nHTTP %{http_code}' "$ALU" | tail -1)
  ALHEAD=$(curl -s -m 30 "$ALU" | head -3)
  echo "animelover card head: ${ALHEAD:0:120} | $AC"
  echo "$ALHEAD" | rg -q '#EXTM3U' && echo "ANIMELOVER: #EXTM3U OK" || echo "ANIMELOVER: no #EXTM3U in head (inspect)"
fi

echo "=== done"
