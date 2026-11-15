#!/usr/bin/env bash
# Task 572: per-lane production probe — /debug/source on the named lanes.
# Usage: task572_probe_lane.sh <sourceId> <type> <tmdbId> [waitMs]
BASE="https://ignatiusphoenix-7u20.onrender.com"
SRC="$1"; TYPE="$2"; ID="$3"; WAIT="${4:-12000}"
echo "=== $SRC type=$TYPE id=$ID wait=$WAIT ==="
curl -sS -m 90 "$BASE/debug/source/$SRC?type=$TYPE&id=tmdb:$ID&wait=$WAIT" \
| node -e '
let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{
  let j; try{ j=JSON.parse(d);}catch(e){ console.log("BADJSON:", d.slice(0,400)); return; }
  console.log("count:", j.count, "| durationMs:", j.durationMs, "| timedOut:", !!j.timedOut);
  (j.results||[]).forEach((r,i)=>{
    const m=r.meta||{};
    console.log(`[${i}] fmt=${r.format} notWebReady=${r.notWebReady}`);
    console.log(`    title=${(m.title||"").slice(0,110)}`);
    console.log(`    url=${(r.url||"").slice(0,160)}`);
    if(r.requestHeaders) console.log(`    hdrs=${JSON.stringify(r.requestHeaders).slice(0,160)}`);
  });
  const logs=(j.logs||[]).filter(l=>/error|fail|404|403|429|5\d\d|timeout|ECONN|block|denied|refus/i.test(l));
  console.log("--- error-ish logs:", logs.length);
  logs.slice(0,12).forEach(l=>console.log("  ·", l.slice(0,220)));
});'
