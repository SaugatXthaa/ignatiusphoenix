#!/usr/bin/env bash
# Task 235 REPRO — prove the user's live symptom comes from the stale/poisoned
# DURABLE library copy on the CURRENT deploy (post-Task-234):
#   1. seed a synthetic account whose 'Test' version's LIBRARY snapshot is
#      poisoned (every source on) — exactly the documented pre-234 state of
#      the user's account ("the corrupted library copy is the truth until
#      the user re-saves" — memory.md §39);
#   2. hit the REAL stream route on the version install URL (what the
#      "PhoeniX Test" addon in the app calls) and count off-whitelist cards;
#   3. heal the library exactly the way the fixed client will (library PUT +
#      version-sid store POST), and show the same route going clean.
# Run: BASE=https://ignatiusphoenix-r82q.onrender.com bash scripts/task235_repro_poison.sh
BASE="${BASE:-https://ignatiusphoenix-r82q.onrender.com}"
U="235e0f11-22a2-4b33-8c44-d555e66677aa"   # Task 235 synthetic probe account (NOT the user's)
PW="Tt235x-probe-pw"
SID="u${U//-/}"
V_TEST="vtest235p11"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); echo "  ok: $2"; else fail=$((fail+1)); echo "  FAIL: $2"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(eval('o'+process.argv[1])??''))}catch{console.log('')}})" "$1"; }
srcIds() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);const s=new Set();for(const t of (o.streams||[])){const m=/\/s\/([a-z0-9]+)\//i.exec(t.url||'');if(m)s.add(m[1].toLowerCase());if(t._src)s.add(String(t._src).toLowerCase())}console.log([...s].join(','))}catch{console.log('')}})"; }

echo "== 1) seed: durable library 'Test' = POISONED (74-class all-on snapshot) =="
ALL_ON=$(node -e "
const ids=require('fs').readFileSync('/tmp/task235_src_ids.txt','utf8').split(/\s+/).filter(Boolean);
const out={};for(const id of ids)out['source_'+id]='on';out.sync_id='$V_TEST';out.max_timeout=6;
process.stdout.write(JSON.stringify(out))" 2>/dev/null)
if [ -z "$ALL_ON" ]; then
  # fetch the source id list from the live registry
  curl -s "$BASE/sources.json" --max-time 25 | node -e "
let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const o=JSON.parse(d);const list=Array.isArray(o)?o:o.sources;const ids=list.map(s=>s.id);require('fs').writeFileSync('/tmp/task235_src_ids.txt',ids.join('\n'));const out={};for(const id of ids)out['source_'+id]='on';out.sync_id='$V_TEST';out.max_timeout=6;process.stdout.write(JSON.stringify(out))})" > /tmp/task235_allon.json
else
  printf '%s' "$ALL_ON" > /tmp/task235_allon.json
fi
TEST_SNAP=$(cat /tmp/task235_allon.json)
cat > /tmp/task235_seed.json <<EOF
{"password":"$PW","userUUID":"$U","config":{"sync_id":"$SID","res_1080":"on","max_timeout":45,
 "source_cinewave":"on","source_anikage":"on","source_animo":"on","source_hianime":"on",
 "local_versions":[
  {"id":"$V_TEST","label":"Test","createdAt":"2026-10-10T00:00:00.000Z","config":$TEST_SNAP}],
 "activated_version_id":"$V_TEST"}}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' --data-binary @/tmp/task235_seed.json "$BASE/api/config/save" --max-time 60)
[ "$code" = "200" ]; t $? "seed probe account, library Test poisoned (got $code)"

echo "== 2) THE LEAK: real stream route on the version URL (what the app calls) =="
dbg=$(curl -s "$BASE/stremio/$U-$V_TEST/debug/stream?type=movie&id=tt1375666" --max-time 150)
cnt=$(printf '%s' "$dbg" | jqf '.sourceCount')
echo "  debug/stream sourceCount (poisoned): $cnt"
printf '%s' "$dbg" | grep -q '"id":"cinewave"'; [ $? = "0" ]; t $? "poisoned library → cinewave RUNS on the Test addon (leak reproduced)"
real=$(curl -s "$BASE/stremio/$U-$V_TEST/stream/movie/tt1375666.json?cb=$RANDOM$RANDOM" --max-time 150)
ncards=$(printf '%s' "$real" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(String(JSON.parse(d).streams.length))}catch{console.log('')}})")
echo "  real /stream card count (poisoned): $ncards"

echo "== 3) HEAL — exactly what the fixed client does (version store POST + library PUT) =="
node -e '
const fs = require("fs");
const ids = fs.readFileSync("/tmp/task235_src_ids.txt", "utf8").split(/\s+/).filter(Boolean);
const on = ["anikage", "animo", "hianime", "anikototv"];
const snap = { res_1080: "on", max_timeout: 5, sync_id: process.argv[1] };
for (const id of ids) snap["source_" + id] = on.includes(id) ? "on" : "off";
fs.writeFileSync("/tmp/task235_heal_snap.json", JSON.stringify(snap));
' "$V_TEST"
HEAL_SNAP=$(cat /tmp/task235_heal_snap.json)
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' --data-binary @/tmp/task235_heal_snap.json "$BASE/api/config/$V_TEST" --max-time 25)
[ "$code" = "200" ]; t $? "version store POST (client parity) (got $code)"
cat > /tmp/task235_heal_lib.json <<EOF
{"password":"$PW","local_versions":[
  {"id":"$V_TEST","label":"Test","createdAt":"2026-10-10T00:00:00.000Z","config":$HEAL_SNAP}],
 "activated_version_id":"$V_TEST"}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X PUT -H 'Content-Type: application/json' --data-binary @/tmp/task235_heal_lib.json "$BASE/api/config/library/$U" --max-time 60)
[ "$code" = "200" ]; t $? "library PUT (client parity) (got $code)"

dbg2=$(curl -s "$BASE/stremio/$U-$V_TEST/debug/stream?type=movie&id=tt1375666" --max-time 150)
cnt2=$(printf '%s' "$dbg2" | jqf '.sourceCount')
echo "  debug/stream sourceCount (healed): $cnt2"
printf '%s' "$dbg2" | grep -q '"id":"cinewave"'; [ $? != "0" ]; t $? "healed library → NO cinewave on the Test addon"
[ "$cnt2" = "4" ]; t $? "whitelist exactly the 4 anime sources (got: $cnt2)"

echo "task235_repro_poison: $pass pass / $fail fail"
[ "$fail" = "0" ]
