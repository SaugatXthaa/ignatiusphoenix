#!/usr/bin/env bash
# Probe production /debug/source/<id> for a list of sources on Frieren S1E1
# (AniList-dependent anime sources — the owner's "make AniList sources return
# playable streams" verification round). Prints count + first cards per source.
BASE="https://ignatiusphoenix-7u20.onrender.com"
ID="tmdb:209867:1:1"   # Frieren S1E1
WAIT="${WAIT:-14000}"
for S in "$@"; do
  OUT="/tmp/probe_${S}.json"
  CODE=$(curl -sS --max-time 75 "${BASE}/debug/source/${S}?type=series&id=${ID}&wait=${WAIT}" -o "$OUT" -w "%{http_code}")
  node -e "
const fs=require('fs');
let j; try { j=JSON.parse(fs.readFileSync('$OUT','utf8')); } catch(e){ console.log('$S  HTTP $CODE  BAD-JSON'); process.exit(0); }
const res = Array.isArray(j.results) ? j.results : [];
const pick=(c)=>{const m=c.meta||c; const q=m.quality||m.qualityLabel||c.quality||''; const url=(m.url||c.url||'').slice(0,70); return \`\${m.name||m.title||'?'} [\${q}] \${url}\`};
console.log('$S'.padEnd(12), 'HTTP $CODE', 'count='+(j.count ?? res.length), (j.durationMs?(''+Math.round(j.durationMs/1000)+'s'):''));
res.slice(0,4).forEach(c=>console.log('   -', pick(c)));
" 2>&1
done
