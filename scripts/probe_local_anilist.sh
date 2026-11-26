#!/usr/bin/env bash
# Boot the local engine, probe anivibe + atlantic animegg lanes for Frieren,
# print the internal log faces, then shut down. One-shot (sandbox kills
# background processes between tool calls).
cd "$(dirname "$0")/.." || exit 1
pkill -f "node src/index.js" 2>/dev/null; sleep 1
rm -rf /tmp/pxanilist; mkdir -p /tmp/pxanilist
PORT=7341 DATABASE_URL='file:///tmp/pxanilist/laws.db' SECRET_KEY='dev-anilist-secret' node src/index.js >/tmp/px7341.log 2>&1 &
SRV=$!
for i in $(seq 1 40); do sleep 1; curl -s --max-time 2 http://127.0.0.1:7341/health | grep -q '"status":"ok"' && break; done
echo "=== health up: $(curl -s --max-time 2 http://127.0.0.1:7341/health | head -c 40)"
for S in "$@"; do
  echo "=== probe $S ==="
  curl -sS --max-time 75 "http://127.0.0.1:7341/debug/source/${S}?type=series&id=tmdb:209867:1:1&wait=14000" -o "/tmp/local_${S}.json" -w "HTTP %{http_code} %{time_total}s\n"
  node -e "
const fs=require('fs');
let j; try { j=JSON.parse(fs.readFileSync('/tmp/local_${S}.json','utf8')); } catch(e){ console.log('BAD-JSON'); process.exit(0); }
console.log('count=', j.count);
const res=Array.isArray(j.results)?j.results:[];
res.slice(0,5).forEach(c=>{const m=c.meta||c; console.log('  -', m.name||m.title, '|', (m.url||c.url||'').slice(0,80))});
"
done
echo "=== server log faces ==="
grep -i "anivibe\|megua\|animegg\|anilist" /tmp/px7341.log | tail -40 | cut -c1-220
kill $SRV 2>/dev/null; wait $SRV 2>/dev/null
pkill -f "node src/index.js" 2>/dev/null
