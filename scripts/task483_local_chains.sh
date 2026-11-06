#!/usr/bin/env bash
# Task 483: local-chain verification for the three owner-challenged anime
# sources. Boots the EXACT deployed tree (1.9.276 @ 797c4f4) on :7163 and runs
# /debug/source (real handleInternal chains, full logs) from sandbox egress.
# Single call: boot -> poll health -> probes -> kill (sandbox reaps bg procs
# at the call boundary, so everything happens here).
set -u
cd /home/z/my-project/phoenix-analysis
pkill -f "node src/index.js" 2>/dev/null
PORT=7163 node src/index.js > /tmp/task483_boot.log 2>&1 &
NODE_PID=$!
up=""
for i in $(seq 1 60); do
  if curl -s -o /dev/null --max-time 2 http://127.0.0.1:7163/health 2>/dev/null; then up=1; break; fi
  sleep 2
done
if [ -z "$up" ]; then echo "BOOT FAILED"; tail -20 /tmp/task483_boot.log; kill $NODE_PID 2>/dev/null; exit 1; fi
echo "BOOT OK (pid $NODE_PID)"

probe () { # sid stype tid label
  echo ""
  echo "===== local /debug/source $1 $2 $3 ($4) ====="
  curl -s "http://127.0.0.1:7163/debug/source/$1?type=$2&id=$3&wait=2000" --max-time 75 \
   | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log("count="+j.count+" "+j.durationMs+"ms"+(j.timedOut?" TIMEDOUT":"")+(j.error?(" err="+j.error):""));(j.results||[]).slice(0,3).forEach(r=>console.log("  url: "+(r.url||"").slice(0,110)));const L=(j.logs||[]);console.log("  logs("+L.length+"):");L.slice(-8).forEach(l=>console.log("   | "+String(l).slice(0,150)))}catch(e){console.log("PARSE FAIL: "+s.slice(0,200))}})'
}

probe animelover  series  tmdb:127532:1:1  "Solo Leveling S1E1"
probe anisnatch   movie   tmdb:994631      "Suzume"
probe animotvslash series tmdb:134667:2:2  "Sword S2E2"
probe animelover  series  tmdb:209867:2:1  "Frieren S2E1"
probe anisnatch   series  tmdb:127532:1:1  "Solo Leveling S1E1"
probe animotvslash movie  tmdb:372058      "Your Name"

kill $NODE_PID 2>/dev/null
pkill -f "node src/index.js" 2>/dev/null
echo ""
echo "DONE"
