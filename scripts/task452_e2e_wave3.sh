#!/usr/bin/env bash
# Task 452 E2E wave 3: isolated source round + log forensics
set -u
cd "$(dirname "$0")/.." || exit 1
LOG=/tmp/vidly_e2e3.log
: > "$LOG"
pkill -f "node src/index.js" 2>/dev/null
sleep 1
PORT=7331 nohup node src/index.js >>"$LOG" 2>&1 &
SRV=$!
for i in $(seq 1 40); do
  curl -s --max-time 2 http://127.0.0.1:7331/health | grep -q '"status":"ok"' && break
  sleep 1
done

echo "== isolated /stream?sources=vidly (movie tmdb:1726) =="
curl -s -m 55 "http://127.0.0.1:7331/stream/movie/tmdb:1726.json?sources=vidly" -o /tmp/stream_vidly3.json
python3 - <<'PY'
import json
try:
    d = json.load(open('/tmp/stream_vidly3.json'))
except Exception as e:
    print('  parse fail:', e)
    print(open('/tmp/stream_vidly3.json').read()[:200])
    raise SystemExit
streams = d.get('streams') or []
print('  streams:', len(streams))
for s in streams[:8]:
    m = s.get('meta') or {}
    print('  ', (s.get('title') or '')[:100])
    print('     src:', m.get('sourceId'), '| url:', (s.get('url') or '')[:100])
PY

echo "== vidly log lines =="
grep -i "vidly" "$LOG" | tail -8

echo "== full-chain round again (does vidly start?) =="
curl -s -m 55 "http://127.0.0.1:7331/stream/movie/tmdb:1726.json" -o /tmp/stream_vidly4.json
python3 - <<'PY'
import json
d = json.load(open('/tmp/stream_vidly4.json'))
streams = d.get('streams') or []
vidly = [s for s in streams if ((s.get('meta') or {}).get('sourceId') == 'vidly')]
print('  total:', len(streams), '| vidly cards:', len(vidly))
PY
grep -i "vidly" "$LOG" | tail -6

kill $SRV 2>/dev/null
sleep 1
pkill -f "node src/index.js" 2>/dev/null
echo "== done =="
