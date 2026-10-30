#!/bin/bash
# Task 222: verification battery for all newly fixed/added sources (local)
cd /home/z/my-project/phoenix-analysis
pkill -f "node src/index.js" 2>/dev/null; sleep 1
setsid nohup env PORT=7100 node src/index.js > /tmp/boot_vb.log 2>&1 < /dev/null & disown
for i in $(seq 1 20); do sleep 1; curl -s -m 2 localhost:7100/health >/dev/null 2>&1 && break; done
echo "server up — probing all newly fixed/added sources:"
declare -A probes=(
  ["stellar"]="movie:tmdb:27205"
  ["nikastream"]="series:tmdb:37854:1:1"
  ["animelover"]="series:tmdb:209867:1:1"
  ["cinelite"]="series:tmdb:209867:1:1"
  ["animo"]="series:tmdb:209867:1:1"
  ["anikage"]="series:tmdb:209867:1:1"
  ["anisnatch"]="series:tmdb:209867:1:1"
)
for src in stellar nikastream animelover cinelite animo anikage anisnatch; do
  IFS=':' read -r t id <<< "${probes[$src]}"
  r=$(curl -s -m 75 "localhost:7100/debug/source/$src?type=$t&id=$id")
  count=$(echo "$r" | python3 -c "import json,sys
try:
    d=json.load(sys.stdin); print(d.get('count'))
except: print('ERR')" 2>/dev/null)
  printf "%-12s %-28s count=%s\n" "$src" "$id" "$count"
done
echo "===cinelite card check (sub+dub+subs)==="
curl -s -m 60 "localhost:7100/stream/series/tmdb:209867:1:1.json" -o /tmp/vb_stream.json
python3 - << 'PYEOF'
import json
d=json.load(open('/tmp/vb_stream.json'))
streams=d.get('streams') or []
print('total streams:', len(streams))
for s in streams:
    n=(s.get('name') or '')
    if any(k in n for k in ('CineLite','NikaStream','AnimeLover','Animo','AniKage')):
        subs=s.get('subtitles') or []
        print(f"- {n[:70]} | subs={len(subs)}")
PYEOF
