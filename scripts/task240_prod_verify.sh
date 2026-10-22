#!/usr/bin/env bash
# Task 240 prod verify — run against the live deploy.
#   The version-isolation contract: login reactivation data (WYSIWYG read),
#   the poisoned-store heal on the addon path, per-version stream isolation,
#   the version-only save contract (store POST re-targets the addon), and
#   FIX F's honest empties for unresolvable version links.
# Self-cleaning: the probe account deletes itself via the Task 237 route.
set -u
BASE="${BASE:-https://ignatiusphoenix-r82q.onrender.com}"
PW="task240-verify-$(date +%s)-$RANDOM"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); echo "  ✓ $2"; else fail=$((fail+1)); echo "  ✗ $2${3:+ — $3}"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(eval('o'+process.argv[1])??''))}catch{console.log('')}})" "$1"; }

echo "══ PART 0 — deploy identity ══"
[ "$(curl -s "$BASE/health" | jqf '.version')" = "1.8.4" ]; t $? "manifest serves 1.8.4"
V=$(curl -s "$BASE/configure" | grep -o 'configure.js?v=[0-9]*' | head -1 | cut -d= -f2)
[ "$V" = "177" ]; t $? "bundle serves v=177 (Task 241 dashboard) (got v=$V)"

echo "══ PART 1 — probe account (the user's shape: main AIO + test + ms, marker=test) ══"
ALL_ON=$(curl -s "$BASE/sources.json" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).map(p=>'\\\"source_'+p.id+'\\\":\\\"on\\\"').join(','))}catch{console.log('')}})")
TEST_OFF=$(curl -s "$BASE/sources.json" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).filter(p=>!['anikototv','animesdigital','itachi','reanime'].includes(p.id)).map(p=>'\\\"source_'+p.id+'\\\":\\\"off\\\"').join(','))}catch{console.log('')}})")
MS_OFF=$(curl -s "$BASE/sources.json" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).filter(p=>!['cinewave','hdhub4uv2'].includes(p.id)).map(p=>'\\\"source_'+p.id+'\\\":\\\"off\\\"').join(','))}catch{console.log('')}})")
V_TEST="v240pv$(date +%s)pte1"
V_MS="v240pv$(date +%s)pms2"
OUT=$(node -e "
const mk = (id,on,offList) => { const c={sync_id:id,max_timeout:15,formatter_name:'{stream.title}',formatter_description:'{stream.description}'}; const reg=JSON.parse(process.argv[4]); for(const p of reg){ c['source_'+p.id]= on.includes(p.id)?'on':'off'; } for(const q of ['res_480','res_720','res_1080','res_1440','res_2160']) c[q]='on'; return c; };
const reg = JSON.parse(process.argv[4]);
const testCfg = mk(process.argv[1], ['anikototv','animesdigital','itachi','reanime']);
const msCfg = mk(process.argv[2], ['cinewave','hdhub4uv2']);
const mainCfg = mk('u-main', reg.map(p=>p.id));
mainCfg.local_versions = [
  { id: process.argv[1], label: 'test', createdAt: new Date().toISOString(), config: testCfg },
  { id: process.argv[2], label: 'movies series', createdAt: new Date().toISOString(), config: msCfg },
];
mainCfg.activated_version_id = process.argv[1];
fetch(process.argv[3] + '/api/config/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: mainCfg, password: process.argv[5] }) }).then(r => r.json()).then(j => console.log(j.userUUID || JSON.stringify(j).slice(0,120)));
" "$V_TEST" "$V_MS" "$BASE" "$(curl -s "$BASE/sources.json" | tr -d '\n')" "$PW")
UUID="$OUT"
[ "${#UUID}" = "36" ]; t $? "probe account created (uuid=${UUID:0:8}… ms=$V_MS)"
if [ "${#UUID}" != "36" ]; then echo "FATAL: no probe account: $OUT"; exit 1; fi

echo "══ PART 2 — per-version identity + gear links ══"
GEAR=$(curl -s "$BASE/stremio/$UUID-$V_TEST/manifest.json" | jqf '.configURL')
printf '%s' "$GEAR" | grep -q "version=$V_TEST"; t $? "test gear URL carries ?version=<id>"
printf '%s' "$GEAR" | grep -q "label=test"; t $? "test gear URL carries &label=test"
MSMAN_NAME=$(curl -s "$BASE/stremio/$UUID-$V_MS/manifest.json" | jqf '.name')
[ "$MSMAN_NAME" = "PhoeniX movies series" ]; t $? "ms addon advertises its own name (got: $MSMAN_NAME)"
TESTMAN_ID=$(curl -s "$BASE/stremio/$UUID-$V_TEST/manifest.json" | jqf '.id')
[ "$TESTMAN_ID" = "community.phoenix.addon.$V_TEST" ]; t $? "test addon advertises its own id"

echo "══ PART 3 — the poisoned store heals on the addon path (isolation) ══"
cat > /tmp/t240_poison.json <<EOF
{"sync_id":"$V_TEST","max_timeout":15,"formatter_name":"{stream.title}","formatter_description":"{stream.description}",$ALL_ON,"res_1080":"on"}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' --data-binary @/tmp/t240_poison.json "$BASE/api/config/$V_TEST")
[ "$code" = "200" ]; t $? "poison: test store entry overwritten all-on (pre-238 state) (got $code)"
# A main-config UPDATE after the poison bumps configVersion (the real "user
# saved the main config later" gesture) — the poison is now provably stale
# and the library keeps BOTH version embeds.
code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 60 -X PUT -H 'Content-Type: application/json' \
  --data "{\"password\":\"$PW\",\"config\":$(curl -s --max-time 30 -X POST -H 'Content-Type: application/json' --data "{\"password\":\"$PW\"}" "$BASE/api/config/load/$UUID" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const o=JSON.parse(d);console.log(JSON.stringify(o.config))})")}" \
  "$BASE/api/config/update/$UUID")
[ "$code" = "200" ]; t $? "main update bumps configVersion past the poison, library intact (got $code)"
# The heal fires on the ADDON path (versionInstallMiddleware) — hit the manifest first
curl -s --max-time 30 "$BASE/stremio/$UUID-$V_TEST/manifest.json" > /dev/null
sleep 1
ONCOUNT=$(curl -s --max-time 30 "$BASE/api/config/$V_TEST" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(Object.entries(o.config||{}).filter(([k,v])=>k.startsWith('source_')&&v==='on').length))}catch{console.log('ERR')}})")
[ "$ONCOUNT" = "4" ]; t $? "test store healed to its own 4 anime (got on=$ONCOUNT)"
DBG=$(curl -s --max-time 60 "$BASE/stremio/$UUID-$V_TEST/debug/stream?type=movie&id=tt0117731" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(String(JSON.parse(d).sourceCount))}catch{console.log('ERR')}})")
[ "$DBG" = "4" ]; t $? "test addon debug sourceCount = 4 (its own set) (got $DBG)"
DBG_MS=$(curl -s --max-time 60 "$BASE/stremio/$UUID-$V_MS/debug/stream?type=movie&id=tt0117731" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(String(JSON.parse(d).sourceCount))}catch{console.log('ERR')}})")
[ "$DBG_MS" = "2" ]; t $? "ms addon debug sourceCount = 2 (its own set) (got $DBG_MS)"
DBG_MAIN=$(curl -s --max-time 60 "$BASE/stremio/$UUID/debug/stream?type=movie&id=tt0117731" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(String(JSON.parse(d).sourceCount))}catch{console.log('ERR')}})")
NALL=$(curl -s "$BASE/sources.json" | jqf '.length')
[ "$DBG_MAIN" = "$NALL" ]; t $? "main addon keeps the full AIO set ($DBG_MAIN = $NALL)"

echo "══ PART 4 — Save-into-version re-targets the addon (the armed dashboard's store POST) ══"
EDIT_OFF=$(curl -s "$BASE/sources.json" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).filter(p=>!['anikototv','reanime'].includes(p.id)).map(p=>'\\\"source_'+p.id+'\\\":\\\"off\\\"').join(','))}catch{console.log('')}})")
cat > /tmp/t240_edit.json <<EOF
{"sync_id":"$V_TEST","max_timeout":15,"formatter_name":"AnimeFormat","formatter_description":"{stream.source} anime","source_anikototv":"on","source_reanime":"on",$EDIT_OFF,"res_1080":"on"}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 30 -X POST -H 'Content-Type: application/json' --data-binary @/tmp/t240_edit.json "$BASE/api/config/$V_TEST")
[ "$code" = "200" ]; t $? "armed-save store POST accepted (got $code)"
DBG2=$(curl -s --max-time 60 "$BASE/stremio/$UUID-$V_TEST/debug/stream?type=movie&id=tt0117731" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(String(JSON.parse(d).sourceCount))}catch{console.log('ERR')}})")
[ "$DBG2" = "2" ]; t $? "test addon NOW serves the edited 2-anime set (was 4) (got $DBG2)"
DBG_MS2=$(curl -s --max-time 60 "$BASE/stremio/$UUID-$V_MS/debug/stream?type=movie&id=tt0117731" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(String(JSON.parse(d).sourceCount))}catch{console.log('ERR')}})")
[ "$DBG_MS2" = "2" ]; t $? "ms addon untouched by the test save (got $DBG_MS2)"

echo "══ PART 5 — the durable library half (the armed save's library PUT) ══"
# The real armed save sends BOTH halves — the library PUT patches ONLY
# local_versions/activated_version_id (the client's publishVersionFollow).
LIBPAYLOAD=$(curl -s --max-time 30 -X POST -H 'Content-Type: application/json' --data "{\"password\":\"$PW\"}" "$BASE/api/config/load/$UUID" | node -e "
let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{
  const o=JSON.parse(d);
  const vs=(o.config.local_versions||[]).map(v=>v.id===process.argv[1]
    ? {...v, config:{...(process.env.EDIT_JSON?JSON.parse(process.env.EDIT_JSON):v.config), sync_id:v.id}}
    : v);
  console.log(JSON.stringify({ local_versions: vs, activated_version_id: process.argv[1], password: process.argv[2] }));
})" "$V_TEST" "$PW" 2>/dev/null)
# splice the edited 2-anime snapshot into the test embed (what the client sends)
EDITJSON=$(cat /tmp/t240_edit.json)
LIBPAYLOAD=$(echo "$LIBPAYLOAD" | EDITJSON="$EDITJSON" node -e "
let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{
  const o=JSON.parse(d); const edit=JSON.parse(process.env.EDITJSON);
  for(const v of o.local_versions) if(v.id===edit.sync_id) v.config=edit;
  console.log(JSON.stringify(o));
})")
code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 60 -X PUT -H 'Content-Type: application/json' --data "$LIBPAYLOAD" "$BASE/api/config/library/$UUID")
[ "$code" = "200" ]; t $? "armed-save library PUT accepted (got $code)"
LOGIN_ON=$(curl -s --max-time 30 -X POST -H 'Content-Type: application/json' --data "{\"password\":\"$PW\"}" "$BASE/api/config/load/$UUID" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);const v=(o.config.local_versions||[]).find(v=>v.id===process.argv[1]);console.log(String(v?Object.entries(v.config||{}).filter(([k,v2])=>k.startsWith('source_')&&v2==='on').length:-1))}catch{console.log('ERR')}})" "$V_TEST")
[ "$LOGIN_ON" = "2" ]; t $? "login's library embed carries the healed 2-anime test snapshot (got $LOGIN_ON)"
WYS=$(curl -s --max-time 30 "$BASE/api/config/$V_TEST" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(Object.entries(o.config||{}).filter(([k,v])=>k.startsWith('source_')&&v==='on').length))}catch{console.log('ERR')}})")
[ "$WYS" = "2" ]; t $? "GET /api/config/<vid> (the reactivation read) = the served 2-anime set (got $WYS)"

echo "══ PART 6 — FIX F: unresolvable version link = honest empties ══"
DEAD=$(curl -s --max-time 30 "$BASE/stremio/$UUID-vdead240dead/stream/movie/tt0117731.json")
printf '%s' "$DEAD" | grep -q '"streams":\[\]'; t $? "dead version slug stream = {streams:[]} (never the main config)"
DSUB=$(curl -s --max-time 30 "$BASE/stremio/$UUID-vdead240dead/subtitles/movie/tt0117731.json")
printf '%s' "$DSUB" | grep -q '"subtitles":\[\]'; t $? "dead version slug subtitles = {subtitles:[]}"
DMAN=$(curl -s --max-time 30 "$BASE/stremio/$UUID-vdead240dead/manifest.json" | jqf '.id')
[ "$DMAN" = "community.phoenix.addon" ]; t $? "dead version manifest still aliases the canonical install (Task 231 kept) (got $DMAN)"

echo "══ PART 7 — cleanup ══"
code=$(curl -s -o /dev/null -w "%{http_code}" -X DELETE -H 'Content-Type: application/json' --data "{\"password\":\"$PW\"}" "$BASE/api/config/delete-user/$UUID")
[ "$code" = "200" ]; t $? "probe account deleted (got $code)"

echo
echo "task240_prod_verify: $pass pass / $fail fail"
[ "$fail" = "0" ] || exit 1
