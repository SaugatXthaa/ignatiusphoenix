#!/bin/bash
# Task 248 — prod observation: probe vidy every ~2min, log count + failures.
for i in 1 2 3 4 5 6; do
  R=$(curl -s --max-time 70 "https://ignatiusphoenix-r82q.onrender.com/debug/source/vidy?type=movie&id=tmdb:27205")
  echo "$R" | python3 -c "
import json,sys
try:
    d=json.load(sys.stdin)
    fails=[l for l in (d.get('logs') or []) if 'failed' in l][:3]
    print('round $i: count=', d.get('count'), 'dur=', d.get('durationMs'), 'fails=', fails)
except Exception as e:
    print('round $i: parse err', e)"
  [ $i -lt 6 ] && sleep 115
done
