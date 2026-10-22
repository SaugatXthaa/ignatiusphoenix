#!/usr/bin/env bash
# Task 237 prod verify — Import/Export + Danger Zone on the LIVE instance
# (Neon userStore). Self-cleaning: the probe account it creates is deleted
# by the very flow under test.
#   0. release plumbing: the served bundle carries the Task 237 machinery;
#   1. /api/proxy-config guard matrix on prod (private/metadata refused);
#   2. delete-user pre-DB validation (malformed uuid, missing password);
#   3. THE REAL PATH: create a probe account (config + a config-version in
#      its library) → the version sid is live in the store → wrong-password
#      DELETE → 401 (account survives) → correct-password DELETE → success
#      → the account can NO LONGER load (row really gone) → the version sid
#      and the account sid are purged from the sync store.
# Run: BASE=https://ignatiusphoenix-r82q.onrender.com bash scripts/task237_prod_verify.sh
BASE="${BASE:-https://ignatiusphoenix-r82q.onrender.com}"
U="2371e5a7-22a2-4b33-8c44-d555e66677aa"   # Task 237 synthetic probe account (self-deleted at the end)
PW="Tt237x-probe-pw"
SID="u${U//-/}"
V_IMP="vimp237p1"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $2"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String((function(){try{return eval('o'+process.argv[1])}catch{return undefined}})() ?? 'undefined'))}catch{console.log('undefined')}})" "$1"; }
code() { curl -s -o /dev/null -w "%{http_code}" "$@" --max-time 25; }

# 0) Release plumbing.
html=$(curl -s "$BASE/configure" --max-time 25)
V=$(printf '%s' "$html" | grep -o 'configure.js?v=[0-9]*' | head -1 | cut -d= -f2)
[ -n "$V" ]; t $? "html references a bundle version (served v=$V)"
js=$(curl -s "$BASE/public/configure.js?v=$V" --max-time 25)
echo "$js" | grep -q "exportConfigurationFile"; t $? "bundle carries the export machinery"
echo "$js" | grep -q "importConfigurationFromUrl"; t $? "bundle carries the URL import"
echo "$js" | grep -q '"Import & Export"'; t $? "bundle carries the Import & Export section"
echo "$js" | grep -q '"Danger Zone"'; t $? "bundle carries the Danger Zone"
echo "$js" | grep -q "confirmDeleteAccountFinal"; t $? "bundle carries the delete flow"
echo "$js" | grep -q "confirmResetConfiguration"; t $? "bundle carries the reset flow"
echo "$js" | grep -q "apiKeysExcluded"; t $? "bundle carries the API-keys export option"

# 1) proxy-config guards on prod.
[ "$(code "$BASE/api/proxy-config?url=http://169.254.169.254/latest/meta-data")" = "400" ]; t $? "prod proxy: cloud metadata refused"
[ "$(code "$BASE/api/proxy-config?url=http://127.0.0.1:7161/health")" = "400" ]; t $? "prod proxy: loopback refused"
[ "$(code "$BASE/api/proxy-config?url=ftp://example.com/x.json")" = "400" ]; t $? "prod proxy: non-http scheme refused"
[ "$(code "$BASE/api/proxy-config?url=http://no-such-host-237.invalid/x.json")" = "502" ]; t $? "prod proxy: unresolvable host → honest 502"

# 2) delete-user pre-DB validation.
[ "$(code -X DELETE "$BASE/api/config/delete-user/not-a-uuid" -H 'Content-Type: application/json' -d '{}')" = "400" ]; t $? "prod delete: malformed uuid → 400"
[ "$(code -X DELETE "$BASE/api/config/delete-user/$U" -H 'Content-Type: application/json' -d '{}')" = "400" ]; t $? "prod delete: missing password → 400"

# 3) THE REAL PATH — probe account with a config-version in its library.
cat > /tmp/task237_prod_account.json <<EOF
{"config":{"sync_id":"$SID","res_1080":"on","max_timeout":15,
 "source_cinewave":"on","source_anikage":"on",
 "local_versions":[{"id":"$V_IMP","label":"ProbeV","createdAt":"2026-10-10T00:00:00.000Z","config":{"source_anikage":"on","source_cinewave":"off","res_1080":"on","max_timeout":5,"sync_id":"$V_IMP"}}],
 "activated_version_id":"$V_IMP"},
 "password":"$PW","userUUID":"$U"}
EOF
r=$(curl -s -X POST -H 'Content-Type: application/json' --data-binary @/tmp/task237_prod_account.json "$BASE/api/config/save" --max-time 30)
[ "$(printf '%s' "$r" | jqf '.success')" = "true" ]; t $? "probe account created on prod"
[ "$(printf '%s' "$r" | jqf '.userUUID')" = "$U" ]; t $? "probe account carries the synthetic uuid"
lr=$(curl -s -X POST -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" "$BASE/api/config/load/$U" --max-time 30)
[ "$(printf '%s' "$lr" | jqf '.success')" = "true" ]; t $? "probe account loads before deletion"
[ "$(printf '%s' "$lr" | jqf '.config.local_versions.length')" = "1" ]; t $? "probe library carries its config version"
vs=$(curl -s "$BASE/api/config/$V_IMP" --max-time 25)
[ "$(printf '%s' "$vs" | jqf '.config.sync_id')" = "$V_IMP" ]; t $? "the version sid is live in the sync store (Task 234 bridge)"

# 4) Wrong password NEVER deletes.
wd=$(curl -s -X DELETE -H 'Content-Type: application/json' -d "{\"password\":\"wrong-237\"}" "$BASE/api/config/delete-user/$U" --max-time 30)
[ "$(printf '%s' "$wd" | jqf '.success')" = "undefined" ]; t $? "wrong-password delete is refused"
lr2=$(curl -s -X POST -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" "$BASE/api/config/load/$U" --max-time 30)
[ "$(printf '%s' "$lr2" | jqf '.success')" = "true" ]; t $? "the account SURVIVES a wrong-password delete"

# 5) Correct password deletes EVERYTHING.
dd=$(curl -s -X DELETE -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" "$BASE/api/config/delete-user/$U" --max-time 30)
[ "$(printf '%s' "$dd" | jqf '.success')" = "true" ]; t $? "correct-password delete succeeds"
lr3=$(curl -s -X POST -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" "$BASE/api/config/load/$U" --max-time 30)
[ "$(printf '%s' "$lr3" | jqf '.success')" = "undefined" ]; t $? "the deleted account can NO LONGER load (row really gone)"
vs2=$(curl -s "$BASE/api/config/$V_IMP" --max-time 25)
[ "$(printf '%s' "$vs2" | jqf '.config.sync_id')" = "undefined" ]; t $? "the version sid was purged from the sync store"
vs3=$(curl -s "$BASE/api/config/$SID" --max-time 25)
[ "$(printf '%s' "$vs3" | jqf '.config.sync_id')" = "undefined" ]; t $? "the account sid was purged from the sync store"
dd2=$(curl -s -X DELETE -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" "$BASE/api/config/delete-user/$U" --max-time 30)
[ "$(printf '%s' "$dd2" | jqf '.error')" = "User not found" ]; t $? "re-delete answers 404 User not found"

echo "task237_prod_verify: $pass pass / $fail fail"
exit $([ "$fail" = "0" ] && echo 0 || echo 1)
