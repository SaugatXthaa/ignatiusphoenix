#!/bin/bash
# Task 595 debug — the wire-drop question + meta.quality question
cd /home/z/my-project/phoenix-analysis
export PORT=7361
node src/index.js > /tmp/m4u_boot2.log 2>&1 &
BOOTPID=$!
for i in $(seq 1 40); do sleep 1; if curl -s --max-time 3 http://127.0.0.1:7361/health 2>/dev/null | rg -q "\"ok\""; then break; fi; done

echo '── A. hdhub4uv2 meta shape (the reference): does meta.quality exist there?'
timeout 60 curl -s "http://127.0.0.1:7361/debug/source/hdhub4uv2?type=series&id=tmdb:127532:1:1&wait=25000" | python3 -c "
import json,sys
d=json.load(sys.stdin)
for c in (d.get('results') or [])[:2]:
    m = c.get('meta') or {}
    print('  hdhub keys:', sorted(k for k in m.keys())[:18])
    print('    quality:', m.get('quality'), '| height:', m.get('height'), '| title:', str(m.get('title'))[:60])
"

echo '── B. movies4u debug meta full keys'
timeout 60 curl -s "http://127.0.0.1:7361/debug/source/movies4u?type=series&id=tmdb:127532:1:1&wait=25000" | python3 -c "
import json,sys
d=json.load(sys.stdin)
for c in (d.get('results') or [])[:2]:
    m = c.get('meta') or {}
    print('  m4u keys:', sorted(k for k in m.keys())[:20])
    print('    quality:', m.get('quality'), '| title:', str(m.get('title'))[:70])
"

echo '── C. the merged /stream solo run (only movies4u via config param?)'
timeout 60 curl -s "http://127.0.0.1:7361/debug/stream?type=series&id=tmdb:127532:1:1" -o /tmp/m4u_dstream.json -w "  debug/stream HTTP %{http_code} size %{size_download}\n"
python3 -c "
import json
try:
    d = json.load(open('/tmp/m4u_dstream.json'))
    streams = d.get('streams') or d.get('results') or []
    m4u = [s for s in streams if 'Movies4u' in str(s.get('name') or '') or 'Movies4u' in str(s.get('title') or '')]
    print('  debug/stream total:', len(streams), '| movies4u cards:', len(m4u))
    for s in m4u[:3]: print('   ', str(s.get('name'))[:40], '|', str(s.get('title'))[:60])
except Exception as e: print('  parse:', e)
"

echo '── D. boot log: movies4u lines during the merged runs'
rg "\[movies4u\]" /tmp/m4u_boot2.log | tail -6

kill $BOOTPID 2>/dev/null
echo done
