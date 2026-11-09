#!/bin/bash
# Task 502 local boot E2E — boot the real server (no dirs configured → the
# live lane must be an honest no-op) and probe Antarctica paths.
cd /home/z/my-project/phoenix-analysis
export PORT=7351
node src/index.js > /tmp/task502_boot.log 2>&1 &
BOOTPID=$!
echo "boot pid $BOOTPID"
for i in $(seq 1 40); do
  sleep 1
  if curl -s --max-time 3 http://127.0.0.1:7351/health 2>/dev/null | rg -q "ok|version"; then
    echo "server up after ${i}s"; break
  fi
done
curl -s --max-time 5 http://127.0.0.1:7351/health | head -c 200; echo

echo '── Antarctica isolated probe: One Piece S1E1 (seed + index + lanes; live lane no-op expected)'
timeout 60 curl -s "http://127.0.0.1:7351/debug/source/antarctica?type=series&id=tmdb:37854:1:1&wait=18000" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print('count:', d.get('count'), 'timedOut:', d.get('timedOut'))
for c in (d.get('cards') or [])[:6]:
    t = (c.get('meta') or {}).get('title') or c.get('title') or ''
    print('  card:', str(t)[:100])
"
echo '── Antarctica isolated probe: HOTD S03E01 (Task-492 4K class)'
timeout 60 curl -s "http://127.0.0.1:7351/debug/source/antarctica?type=series&id=tt11198330:3:1&wait=18000" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print('count:', d.get('count'), 'timedOut:', d.get('timedOut'))
for c in (d.get('cards') or [])[:6]:
    t = (c.get('meta') or {}).get('title') or c.get('title') or ''
    print('  card:', str(t)[:100])
"
echo '── boot log: antarctica lines'
rg -i "antarctica" /tmp/task502_boot.log | tail -8
kill $BOOTPID 2>/dev/null
echo done
