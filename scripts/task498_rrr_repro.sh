#!/usr/bin/env bash
# Task 498 local repro — do the RRR probes locally on the same commit and
# print marker+face to see whether the live path strips staticAudioFace.
set -u
cd /home/z/my-project/phoenix-analysis
export PORT=7334
nohup timeout 160 node src/index.js > /tmp/task498_boot6.log 2>&1 &
SRV=$!
for i in $(seq 1 25); do sleep 1; curl -s -m 2 "http://127.0.0.1:$PORT/health" > /dev/null 2>&1 && break; done
echo "server up after ${i}s"
for sid in hdhub4uv2 hindmovie; do
  curl -s -m 60 "http://127.0.0.1:$PORT/debug/source/$sid?type=movie&id=tmdb:579974&wait=20000&full=0" -o "/tmp/task498_rrr_$sid.json"
done
python3 - <<'PY'
import json
for sid in ['hdhub4uv2', 'hindmovie']:
    try:
        d = json.load(open(f'/tmp/task498_rrr_{sid}.json'))
    except Exception as e:
        print(f'── {sid}: parse fail {e}')
        continue
    rows = d.get('results') or []
    print(f'── {sid}: count={d.get("count")} rows={len(rows)}')
    for r in rows[:6]:
        m = r.get('meta') or {}
        cc = m.get('countryCodes')
        marker = m.get('staticAudioFace')
        print(f'  face={cc} static={marker}')
        print(f'    title: {(m.get("title") or "")[:100]}')
        print(f'    release: {(m.get("releaseName") or "")[:100]}')
PY
kill $SRV 2>/dev/null
echo done
