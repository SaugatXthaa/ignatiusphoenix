#!/usr/bin/env bash
# Task 235 prod verify — "the ACTIVATED version follows the saved draft" on
# the LIVE instance (Neon userStore, same-to-same with the user's account).
# User report: "At least its activated to test when i login using gear icon
# from test. But i selected these 4 anime sources, and its showing streams
# from cinewave and other soucres."
# Proven here end-to-end on prod:
#   0. release plumbing: the served bundle carries the Task 235 machinery;
#   1. THE USER'S STATE REPRODUCED: a durable library whose 'Test' snapshot
#      is poisoned (all sources on) streams cinewave-class cards from the
#      Test addon's REAL stream route (54-card class on first probe);
#   2. THE FIX'S GESTURES (exactly what the dashboard now fires):
#      the ordinary Save Configuration (PUT /api/config/update with the
#      healed library embedded) converges the version's store sid via the
#      Task-234 bridge;
#   3. the version addon then serves ONLY the healed whitelist — no
#      cinewave anywhere, on BOTH /debug/stream and the real /stream route;
#   4. identity/naming intact + auth contract (wrong password → 401).
# Run: BASE=https://ignatiusphoenix-r82q.onrender.com bash scripts/task235_prod_verify.sh
BASE="${BASE:-https://ignatiusphoenix-r82q.onrender.com}"
U="235e0f11-22a2-4b33-8c44-d555e66677aa"   # Task 235 synthetic probe account (public capability, NOT the user's)
PW="Tt235x-probe-pw"
SID="u${U//-/}"
V_TEST="vtest235p11"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $2"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(eval('o'+process.argv[1])??''))}catch{console.log('')}})" "$1"; }
countCards() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(String(JSON.parse(d).streams.length))}catch{console.log('')}})"; }
srcIdsIn() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);const s=new Set();for(const st of (o.streams||[])){if(st._src)s.add(String(st._src).toLowerCase())}console.log([...s].join(','))}catch{console.log('')}})"; }

# 0) Release plumbing (version-agnostic bundle marker + Task 235 markers).
html=$(curl -s "$BASE/configure" --max-time 25)
V=$(printf '%s' "$html" | grep -o 'configure.js?v=[0-9]*' | head -1 | cut -d= -f2)
[ -n "$V" ]; t $? "html references a bundle version (served v=$V)"
js=$(curl -s "$BASE/public/configure.js?v=$V" --max-time 25)
echo "$js" | grep -q "draftSnapshotForActivatedVersion"; t $? "bundle carries the follow compare"
echo "$js" | grep -q "publishVersionFollow"; t $? "bundle carries the durable publisher"
echo "$js" | grep -q "versionFollowHideRef"; t $? "bundle carries the hide publisher (edit-and-close)"
echo "$js" | grep -q "withFollowedLibrary"; t $? "bundle carries the save-payload library patch"

# 1) Seed: durable library 'Test' = POISONED (the user's documented state).
curl -s "$BASE/sources.json" --max-time 25 | node -e "
let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const o=JSON.parse(d);const list=Array.isArray(o)?o:o.sources;require('fs').writeFileSync('/tmp/task235v_src_ids.txt',list.map(s=>s.id).join('\n'))})"
POISON=$(node -e '
const fs=require("fs");
const ids=fs.readFileSync("/tmp/task235v_src_ids.txt","utf8").split(/\s+/).filter(Boolean);
const snap={res_1080:"on",max_timeout:6,sync_id:process.argv[1]};
for(const id of ids)snap["source_"+id]="on";
fs.writeFileSync("/tmp/task235v_poison.json",JSON.stringify(snap));' "$V_TEST")
POISON=$(cat /tmp/task235v_poison.json)
cat > /tmp/task235v_seed.json <<EOF
{"password":"$PW","userUUID":"$U","config":{"sync_id":"$SID","res_1080":"on","max_timeout":45,
 "source_cinewave":"on","source_anikage":"on",
 "local_versions":[
  {"id":"$V_TEST","label":"Test","createdAt":"2026-10-10T00:00:00.000Z","config":$POISON}],
 "activated_version_id":"$V_TEST"}}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' --data-binary @/tmp/task235v_seed.json "$BASE/api/config/save" --max-time 60)
[ "$code" = "200" ]; t $? "seed probe account, library Test poisoned (got $code)"

dbg=$(curl -s "$BASE/stremio/$U-$V_TEST/debug/stream?type=movie&id=tt1375666" --max-time 150)
printf '%s' "$dbg" | grep -q '"id":"cinewave"'; [ $? = "0" ]; t $? "USER'S STATE REPRODUCED: poisoned library → cinewave RUNS on the Test addon"
echo "  (poisoned debug sourceCount: $(printf '%s' "$dbg" | jqf '.sourceCount'))"

# 2) THE FIX'S GESTURE: the ordinary Save Configuration carries the healed
#    library (what the dashboard now embeds in EVERY save while Test is
#    activated). The server's Task-234 bridge converges the version sid.
HEAL=$(node -e '
const fs=require("fs");
const ids=fs.readFileSync("/tmp/task235v_src_ids.txt","utf8").split(/\s+/).filter(Boolean);
const on=new Set(["anikage","animo","hianime","anikototv"]);
const snap={res_1080:"on",max_timeout:5,sync_id:process.argv[1]};
for(const id of ids)snap["source_"+id]=on.has(id)?"on":"off";
fs.writeFileSync("/tmp/task235v_heal_snap.json",JSON.stringify(snap));
const cfg={sync_id:"u"+process.argv[2].replace(/-/g,""),res_1080:"on",max_timeout:45,source_cinewave:"on",source_anikage:"on",
 local_versions:[{id:process.argv[1],label:"Test",createdAt:"2026-10-10T00:00:00.000Z",config:snap}],
 activated_version_id:process.argv[1]};
fs.writeFileSync("/tmp/task235v_save.json",JSON.stringify({password:process.argv[3],userUUID:process.argv[2],force:true,config:cfg}));' "$V_TEST" "$U" "$PW")
code=$(curl -s -o /dev/null -w "%{http_code}" -X PUT -H 'Content-Type: application/json' --data-binary @/tmp/task235v_save.json "$BASE/api/config/update/$U" --max-time 60)
[ "$code" = "200" ]; t $? "ordinary Save Configuration with the healed library (got $code)"

# 3) the version addon serves ONLY the healed whitelist.
dbg2=$(curl -s "$BASE/stremio/$U-$V_TEST/debug/stream?type=movie&id=tt1375666" --max-time 150)
[ "$(printf '%s' "$dbg2" | jqf '.sourceCount')" = "4" ]; t $? "healed: exactly the 4 anime sources run (got: $(printf '%s' "$dbg2" | jqf '.sourceCount'))"
printf '%s' "$dbg2" | grep -q '"id":"cinewave"'; [ $? != "0" ]; t $? "healed: NO cinewave in the version timings"
real=$(curl -s "$BASE/stremio/$U-$V_TEST/stream/movie/tt1375666.json?cb=$RANDOM$RANDOM" --max-time 150)
ncards=$(printf '%s' "$real" | countCards)
[ "$ncards" = "0" ]; t $? "healed REAL stream route: 0 movie cards on the anime-only Test addon (got: $ncards)"
printf '%s' "$real" | grep -qi "cinewave"; [ $? != "0" ]; t $? "healed REAL stream route: no cinewave anywhere"
echo "  (healed route source ids: $(printf '%s' "$real" | srcIdsIn))"

# 4) identity + auth contract.
body=$(curl -s "$BASE/stremio/$U-$V_TEST/manifest.json" --max-time 25)
[ "$(printf '%s' "$body" | jqf '.id')" = "community.phoenix.addon.$V_TEST" ]; t $? "version manifest distinct id"
[ "$(printf '%s' "$body" | jqf '.name')" = "PhoeniX Test" ]; t $? "version manifest name (PhoeniX Test)"
code=$(curl -s -o /dev/null -w "%{http_code}" -X PUT -H 'Content-Type: application/json' -d '{"password":"wrong","local_versions":[]}' "$BASE/api/config/library/$U" --max-time 60)
[ "$code" = "401" ]; t $? "wrong password → 401 (got $code)"

echo "task235_prod_verify: $pass pass / $fail fail"
[ "$fail" = "0" ]
