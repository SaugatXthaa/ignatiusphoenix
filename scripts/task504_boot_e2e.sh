#!/bin/bash
# Task 504 local boot E2E — the vendor seed must stage at boot and the seeded
# rows must surface through the REAL Antarctica serving path.
cd /home/z/my-project/phoenix-analysis
export PORT=7352
rm -f /tmp/task504_boot.log
node src/index.js > /tmp/task504_boot.log 2>&1 &
BOOTPID=$!
echo "boot pid $BOOTPID"
for i in $(seq 1 40); do
  sleep 1
  if curl -s --max-time 3 http://127.0.0.1:7352/health 2>/dev/null | grep -q "ok\|version"; then
    echo "server up after ${i}s"; break
  fi
done
echo '── manifest version'
curl -s --max-time 5 http://127.0.0.1:7352/manifest.json | python3 -c "import json,sys; d=json.load(sys.stdin); print('version:', d.get('version'), '| name:', d.get('name'))"

probe () { # $1 label, $2 url
  echo "── $1"
  timeout 60 curl -s "$2" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print('  count:', d.get('count'), 'timedOut:', d.get('timedOut'))
lanes={}
for c in (d.get('results') or []):
    m = c.get('meta') or {}
    desc = str(m.get('description') or '')
    if 'One Pace recut' in desc: k='seed-lane'
    elif 'learned from this addon' in desc: k='index-lane'
    else: k=desc[:40]
    lanes[k]=lanes.get(k,0)+1
print('  lanes:', json.dumps(lanes))
for c in (d.get('results') or [])[:8]:
    m = c.get('meta') or {}
    t = m.get('title') or c.get('title') or ''
    print('   card:', str(t)[:110])
"
}

probe 'Antarctica S1E1 (tmdb:37854:1:1) — vendor abs-1 packs expected' \
  "http://127.0.0.1:7352/debug/source/antarctica?type=series&id=tmdb:37854:1:1&wait=18000"
probe 'Antarctica S22E3 (tmdb:37854:22:3) — r2: the 6-row [1091-1092] pack class MUST survive the refinement (index-lane >=1)' \
  "http://127.0.0.1:7352/debug/source/antarctica?type=series&id=tmdb:37854:22:3&wait=18000"
probe 'Antarctica S22E4 (tmdb:37854:22:4) — r2: the packs second episode' \
  "http://127.0.0.1:7352/debug/source/antarctica?type=series&id=tmdb:37854:22:4&wait=18000"
probe 'Antarctica S5E1 (tmdb:37854:5:1) — r2: mid-catalog season (abs 131)' \
  "http://127.0.0.1:7352/debug/source/antarctica?type=series&id=tmdb:37854:5:1&wait=18000"
probe 'Antarctica S10E1 (tmdb:37854:10:1) — r2: late-catalog season (abs 337)' \
  "http://127.0.0.1:7352/debug/source/antarctica?type=series&id=tmdb:37854:10:1&wait=18000"
probe 'Antarctica HOTD S03E01 (tt11198330:3:1) — library + vendor' \
  "http://127.0.0.1:7352/debug/source/antarctica?type=series&id=tt11198330:3:1&wait=18000"
probe 'Antarctica Breaking Bad S1E1 (tt0903747:1:1) — vendor class' \
  "http://127.0.0.1:7352/debug/source/antarctica?type=series&id=tt0903747:1:1&wait=18000"

echo '── streamcache antarcticaIndex stats'
curl -s --max-time 5 http://127.0.0.1:7352/debug/streamcache | python3 -c "
import json,sys
d=json.load(sys.stdin)
ai=(d.get('antarcticaIndex') or {})
print('antarcticaIndex:', json.dumps(ai))
"

echo '── boot log: seed + antarctica lines'
grep -i "antarctica-seed\|antarctica" /tmp/task504_boot.log | tail -6
kill $BOOTPID 2>/dev/null
echo done
