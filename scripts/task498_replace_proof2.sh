#!/usr/bin/env bash
# Task 498 replace-proof v2 — merged /stream round (post-enrichMeta, the real
# user-visible faces) locally for RRR, print the Audio: lines of the
# static-face source cards.
set -u
cd /home/z/my-project/phoenix-analysis
export PORT=7335
nohup timeout 170 node src/index.js > /tmp/task498_boot7.log 2>&1 &
SRV=$!
for i in $(seq 1 25); do sleep 1; curl -s -m 2 "http://127.0.0.1:$PORT/health" > /dev/null 2>&1 && break; done
echo "server up after ${i}s"
curl -s -m 120 "http://127.0.0.1:$PORT/stream/movie/tmdb:579974.json" -o /tmp/task498_rrr_stream.json
kill $SRV 2>/dev/null
python3 - <<'PY'
import json, re
d = json.load(open('/tmp/task498_rrr_stream.json'))
streams = d.get('streams', [])
print(f'total cards: {len(streams)}')
BAD = 0
for s in streams:
    name = s.get('name') or ''
    title = s.get('title') or ''
    if not any(k in name for k in ['HDHub4u', 'HindMovie', 'MoviesDrive', 'VegaMovies', 'BollyFlix', 'RogMovies', 'UHDMovies', 'KatDrama', 'AnimeSalt', 'IMDBPlay', 'Nexa', 'Dexter', '4KHDHub']):
        continue
    lines = title.split('\n')
    audio = [l for l in lines if l.startswith('Audio:')]
    if not audio:
        continue
    names = [n.strip() for n in audio[0].replace('Audio:', '').split(',')]
    # the release text is the card's own display lines (quality/codec/lang tokens
    # the builders stamp from the site data) — languages the card itself names
    rest = ' '.join(l for l in lines if not l.startswith('Audio:'))
    for n in names:
        lang = n.split(' ')[-1].strip()
        if lang in ('Multi',):
            continue
        if lang.lower() not in rest.lower():
            BAD += 1
            print(f'  UNJUSTIFIED "{lang}" on {name}: {" ¶ ".join(lines)[:170]}')
    print(f'  {name[:55]:55} → {audio[0][:90]}')
print(f'\nunjustified language stamps in merged faces: {BAD}')
PY
echo done
