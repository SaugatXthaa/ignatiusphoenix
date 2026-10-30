#!/bin/bash
# Task 248 — player-path E2E: merged /stream (vidy only) → extract a vidy
# /proxy card → fetch it (must be #EXTM3U) → fetch a proxied subtitle too.
cd /home/z/my-project/phoenix-analysis
PORT=7249 node src/index.js > /tmp/vidy_boot2.log 2>&1 &
SRV=$!
for i in $(seq 1 20); do sleep 1; curl -s -o /dev/null --max-time 2 "http://127.0.0.1:7249/health" && break; done
echo "=== server up ==="

curl -s --max-time 60 -H "x-forwarded-proto: http" "http://127.0.0.1:7249/stream/movie/tt1375666.json?sources=vidy" -o /tmp/vidy_stream.json -w "stream HTTP %{http_code} in %{time_total}s\n"

python3 - <<'EOF'
import json
d = json.load(open('/tmp/vidy_stream.json'))
streams = d.get('streams', [])
print("merged streams:", len(streams))
vidy = [s for s in streams if 'vidy' in json.dumps(s.get('behaviourHints', {})).lower() or 'Vidy' in str(s.get('title','')) or 'Vidy' in str(s.get('name',''))]
print("vidy-branded:", len(vidy))
# The real card URLs carry /proxy for vidy (Referer-gated hosts)
proxy_cards = [s for s in vidy if '/proxy?' in s.get('url','')]
direct_cards = [s for s in vidy if '/proxy?' not in s.get('url','')]
print("proxy-wrapped:", len(proxy_cards), "direct:", len(direct_cards))
picked = None
for s in vidy[:8]:
    u = s.get('url','')
    print(f"- 4K={'2160' in str(s.get('description',''))+str(s.get('title',''))} {u[:110]}")
    subs = (s.get('subtitles') or [])
    if subs: print(f"    subs: {[(x.get('lang'), x.get('url','')[:80]) for x in subs[:2]]}")
    if picked is None and '/proxy?' in u: picked = u
open('/tmp/vidy_pick.txt','w').write(picked or '')
print("PICKED:", (picked or '')[:120])
EOF
PICK=$(cat /tmp/vidy_pick.txt)
if [ -n "$PICK" ]; then
  echo "=== playprobe picked card ==="
  curl -s --max-time 25 -A "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" "$PICK" -o /tmp/vidy_pick.m3u8 -w "HTTP %{http_code} size %{size_download}\n"
  head -3 /tmp/vidy_pick.m3u8
fi
kill $SRV 2>/dev/null
echo "=== done ==="
