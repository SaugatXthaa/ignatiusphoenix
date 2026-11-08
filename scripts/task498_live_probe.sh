#!/usr/bin/env bash
# Task 498 local live probe — boot the addon, probe two static-face sources'
# /debug/source metas, print face vs static marker vs release text. One shot:
# the sandbox reaps background processes between tool calls.
set -u
cd /home/z/my-project/phoenix-analysis
PORT=7333
export PORT
nohup timeout 110 node src/index.js > /tmp/task498_boot5.log 2>&1 &
SRV=$!
for i in $(seq 1 20); do
  sleep 1
  curl -s -m 2 "http://127.0.0.1:$PORT/health" > /dev/null 2>&1 && break
done
echo "server up after ${i}s"
for sid in fourkhdhubone bollyflix hindmovie; do
  curl -s -m 45 "http://127.0.0.1:$PORT/debug/source/$sid?type=movie&id=tmdb:1726&wait=16000&full=0" -o "/tmp/task498_dbg_$sid.json"
done
python3 - <<'PY'
import json
for sid in ['fourkhdhubone', 'bollyflix', 'hindmovie']:
    try:
        d = json.load(open(f'/tmp/task498_dbg_{sid}.json'))
    except Exception as e:
        print(f'── {sid}: parse fail {e}')
        continue
    res = d.get('results') or []
    print(f'── {sid}: count={d.get("count")} rows={len(res)} dur={d.get("durationMs")}ms')
    for r in res[:5]:
        meta = r.get('meta') or {}
        cc = meta.get('countryCodes'); marker = meta.get('staticAudioFace')
        text = (meta.get('releaseName') or meta.get('title') or '')[:110]
        print(f'  face={cc} static={marker}')
        print(f'    text: {text}')
PY
kill $SRV 2>/dev/null
echo done
