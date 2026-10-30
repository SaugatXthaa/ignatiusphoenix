#!/usr/bin/env bash
# Task 238 prod verify — the DB-backed halves of the fix, on the LIVE deploy:
#   1. POISON LOOP: healthy version-store copy SURVIVES a login (the load
#      route bridges ABSENT-ONLY now — pre-fix it stomped the store with the
#      account's embedded library bytes on every gear→login);
#   2. user writes still converge the store (library PUT full overwrite);
#   3. the version manifest gear link stamps ?version=<id>&label=<slug>;
#   4. the fresh-account WYSIWYG end state: the version store holds exactly
#      the whitelist bytes and the debug route reports the filtered count.
# Self-cleaning: deletes its own probe account (Task 237 delete-user route).
#
# Run: BASE=https://ignatiusphoenix-r82q.onrender.com bash scripts/task238_prod_verify.sh
set -u
BASE="${BASE:-https://ignatiusphoenix-r82q.onrender.com}"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); echo "  ✓ $2"; else fail=$((fail+1)); echo "  ✗ $2${3:+ — $3}"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);const v=eval('o'+process.argv[1]);console.log(v===undefined?'undefined':(typeof v==='object'?JSON.stringify(v):String(v)))}catch(e){console.log('undefined')}})" "$1"; }

PW="task238-verify-$(date +%s)-$RANDOM"
TS=$(date +%s)
V_TEST="v238pv${TS}t"
V_AIO="v238pv${TS}a"
ON_TEST='"source_anikototv":"on","source_animesdigital":"on","source_itachi":"on","source_reanime":"on"'
mk_on() { curl -s "$BASE/sources.json" --max-time 20 | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const on=JSON.parse(process.argv[1]);try{console.log(JSON.parse(d).map(p=>'\\\"source_'+p.id+'\\\":'+(on.includes(p.id)?'\\\"on\\\"':'\\\"off\\\"')).join(','))}catch{console.log('')}})" "$1"; }
TEST_ON=$(mk_on '["anikototv","animesdigital","itachi","reanime"]')
AIO_ON=$(mk_on '["anikototv"]')

echo "══ 0) health + bundle ══"
H=$(curl -s "$BASE/health" --max-time 30)
[ "$(printf '%s' "$H" | jqf '.status')" = "ok" ]; t $? "health ok"
V=$(curl -s "$BASE/configure" --max-time 30 | grep -oE 'configure\.js\?v=[0-9]+' | head -1 | cut -d= -f2)
[ -n "$V" ]; t $? "configure bundle served (v=$V)"

echo "══ 1) probe account: library.test = POISONED (all-on), store.test = healthy (4 anime) ══"
BODY=$(cat <<EOF
{"config":{"sync_id":"u-probe","max_timeout":15,"formatter_name":"{stream.title}","formatter_description":"{stream.description}",
${TEST_ON},
"local_versions":[
 {"id":"$V_TEST","label":"test","createdAt":"2026-10-10T00:00:00.000Z","config":{"sync_id":"$V_TEST","max_timeout":15,${AIO_ON}}},
 {"id":"$V_AIO","label":"aio","createdAt":"2026-10-10T00:00:00.000Z","config":{"sync_id":"$V_AIO","max_timeout":15,${TEST_ON}}}
],"activated_version_id":"$V_AIO"},"password":"$PW"}
EOF
)
SAVE=$(curl -s -X POST "$BASE/api/config/save" -H 'Content-Type: application/json' -d "$BODY" --max-time 30)
U=$(printf '%s' "$SAVE" | jqf '.userUUID')
[ "${#U}" = "36" ]; t $? "probe account created (uuid=$U)"

HEALTHY=$(cat <<EOF
{"sync_id":"$V_TEST","max_timeout":15,"formatter_name":"{stream.title}","formatter_description":"{stream.description}",${TEST_ON}}
EOF
)
curl -s -X POST "$BASE/api/config/$V_TEST" -H 'Content-Type: application/json' -d "$HEALTHY" --max-time 20 > /dev/null
BEFORE=$(curl -s "$BASE/api/config/$V_TEST" --max-time 20 | jqf '.config' | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const c=JSON.parse(d);console.log(Object.entries(c).filter(([k,v])=>k.startsWith('source_')&&v==='on').length)}catch{console.log('err')}})")
[ "$BEFORE" = "4" ]; t $? "store.test healthy before login (4 on, got $BEFORE)"

echo "══ 2) LOGIN — the absent-only bridge must NOT stomp the store ══"
LOAD=$(curl -s -X POST "$BASE/api/config/load/$U" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" --max-time 30)
[ "$(printf '%s' "$LOAD" | jqf '.success')" = "true" ]; t $? "login ok"
LIBTEST=$(printf '%s' "$LOAD" | jqf '.config' | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const c=JSON.parse(d);const v=(c.local_versions||[]).find(x=>x.id==='$V_TEST');console.log(Object.entries(v.config).filter(([k,v2])=>k.startsWith('source_')&&v2==='on').length)}catch{console.log('err')}})")
[ "$LIBTEST" = "1" ]; t $? "library.test is the poisoned copy from Neon (1 on: anikototv, got $LIBTEST)"
AFTER=$(curl -s "$BASE/api/config/$V_TEST" --max-time 20 | jqf '.config' | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const c=JSON.parse(d);console.log(Object.entries(c).filter(([k,v])=>k.startsWith('source_')&&v==='on').length)}catch{console.log('err')}})")
[ "$AFTER" = "4" ]; t $? "Task 238 CORE: login did NOT stomp the healthy store (4 on after, got $AFTER)"

echo "══ 3) user writes still converge (library PUT full overwrite) ══"
LIBBODY=$(cat <<EOF
{"local_versions":[{"id":"$V_TEST","label":"test","createdAt":"2026-10-10T00:00:00.000Z","config":{"sync_id":"$V_TEST","max_timeout":15,${TEST_ON}}}],"activated_version_id":"$V_TEST","password":"$PW"}
EOF
)
LIBPUT=$(curl -s -X PUT "$BASE/api/config/library/$U" -H 'Content-Type: application/json' -d "$LIBBODY" --max-time 30)
[ "$(printf '%s' "$LIBPUT" | jqf '.success')" = "true" ]; t $? "library PUT ok"
CONV=$(curl -s "$BASE/api/config/$V_TEST" --max-time 20 | jqf '.config' | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const c=JSON.parse(d);console.log(Object.entries(c).filter(([k,v])=>k.startsWith('source_')&&v==='on').length)}catch{console.log('err')}})")
[ "$CONV" = "4" ]; t $? "library PUT converged the store (Task 234 contract kept, 4 on, got $CONV)"

echo "══ 4) manifest gear link stamps id + label ══"
MAN=$(curl -s "$BASE/stremio/$U-$V_TEST/manifest.json" --max-time 30)
[ "$(printf '%s' "$MAN" | jqf '.id')" = "community.phoenix.addon.$V_TEST" ]; t $? "version manifest id"
CU=$(printf '%s' "$MAN" | jqf '.configURL')
printf '%s' "$CU" | grep -q "version=$V_TEST&label=test"; t $? "gear link carries ?version=<id>&label=<slug> (got: $CU)"

echo "══ 5) whitelist end state: the version debug runs exactly 4 sources ══"
DBG=$(curl -s "$BASE/stremio/$U-$V_TEST/debug/stream?type=movie&id=tt0117731" --max-time 90)
[ "$(printf '%s' "$DBG" | jqf '.sourceCount')" = "4" ]; t $? "debug sourceCount = 4 (whitelist honored, got $(printf '%s' "$DBG" | jqf '.sourceCount'))"

echo "══ 6) self-clean: delete the probe account ══"
DEL=$(curl -s -X DELETE "$BASE/api/config/delete-user/$U" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" --max-time 30)
[ "$(printf '%s' "$DEL" | jqf '.success')" = "true" ]; t $? "probe account deleted"
RELOAD=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/config/load/$U" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" --max-time 30)
[ "$RELOAD" != "200" ]; t $? "account really gone ($RELOAD)"

echo
echo "task238_prod_verify: $pass pass / $fail fail"
[ "$fail" = "0" ]
