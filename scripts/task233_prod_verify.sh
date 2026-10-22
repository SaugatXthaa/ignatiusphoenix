#!/usr/bin/env bash
# Task 233 prod verify — clean naming + durable library mutations on the LIVE instance.
# Run: BASE=https://ignatiusphoenix-r82q.onrender.com bash scripts/task233_prod_verify.sh
BASE="${BASE:-https://ignatiusphoenix-r82q.onrender.com}"
U="233e0f11-22a2-4b33-8c44-d555e66677aa"   # Task 233 synthetic probe account (public capability, NOT the user's)
PW="Tt233x-probe-pw"
V_AIO="vaio233p1"
V_MS="vms233p22"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $2"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(eval('o'+process.argv[1])??''))}catch{console.log('')}})" "$1"; }

# 1) Release plumbing.
[ "$(curl -s "$BASE/health" --max-time 25 | jqf '.version')" = "1.8.3" ]; t $? "prod serves 1.8.3"
html=$(curl -s "$BASE/configure" --max-time 25)
V=$(printf '%s' "$html" | grep -o 'configure.js?v=[0-9]*' | head -1 | cut -d= -f2)
[ -n "$V" ]; t $? "html references a bundle version (served v=$V)"
js=$(curl -s "$BASE/public/configure.js?v=$V" --max-time 25)
echo "$js" | grep -q "persistLibraryToServer"; t $? "bundle carries the durable library client"
echo "$js" | grep -qF "INSTALL_HINT_FRESH_MS = 48 * 60 * 60 * 1000"; t $? "bundle carries the 48h badge window"

# 2) Seed the probe account (idempotent re-save flow): AIO + M&S versions, AIO active.
cat > /tmp/task233_account.json <<EOF
{"password":"$PW","userUUID":"$U","config":{"sync_id":"u${U//-/}","res_1080":"on","max_timeout":45,"local_versions":[
 {"id":"$V_AIO","label":"AIO","createdAt":"2026-10-10T00:00:00.000Z","config":{"res_1080":"on","max_timeout":5,"sync_id":"$V_AIO"}},
 {"id":"$V_MS","label":"Movies & Series","createdAt":"2026-10-10T00:00:00.000Z","config":{"res_720p":"on","max_timeout":6,"sync_id":"$V_MS"}}],
 "activated_version_id":"$V_AIO"}}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' --data-binary @/tmp/task233_account.json "$BASE/api/config/save" --max-time 40)
[ "$code" = "200" ]; t $? "seed probe account (got $code)"

# 3) Version manifest — Task 233 naming: "PhoeniX Movies & Series", PLAIN 1.8.3.
body=$(curl -s "$BASE/stremio/$U-$V_MS/manifest.json" --max-time 25)
[ "$(printf '%s' "$body" | jqf '.name')" = "PhoeniX Movies & Series" ]; t $? "version name PhoeniX Movies & Series (got: $(printf '%s' "$body" | jqf '.name'))"
[ "$(printf '%s' "$body" | jqf '.version')" = "1.8.3" ]; t $? "plain version 1.8.3 (got: $(printf '%s' "$body" | jqf '.version'))"
printf '%s' "$body" | jqf '.configURL' | grep -q "configure?version=$V_MS"; t $? "gear link carries ?version= (got: $(printf '%s' "$body" | jqf '.configURL'))"

# 4) THE CORE: library PUT deletes AIO from the STORED config — settings bytes preserved.
cat > /tmp/task233_lib.json <<EOF
{"password":"$PW","local_versions":[
 {"id":"$V_MS","label":"Movies & Series","createdAt":"2026-10-10T00:00:00.000Z","config":{"res_720p":"on","max_timeout":6,"sync_id":"$V_MS"}}],
 "activated_version_id":"$V_MS"}
EOF
lib=$(curl -s -X PUT -H 'Content-Type: application/json' --data-binary @/tmp/task233_lib.json "$BASE/api/config/library/$U" --max-time 40)
echo "$lib" | jqf '.success' | grep -q true; t $? "library PUT accepted (got: $lib)"
loaded=$(curl -s -X POST -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" "$BASE/api/config/load/$U" --max-time 40)
[ "$(printf '%s' "$loaded" | jqf '.config.local_versions.length')" = "1" ]; t $? "stored library now holds exactly 1 version (got: $(printf '%s' "$loaded" | jqf '.config.local_versions.length'))"
[ "$(printf '%s' "$loaded" | jqf '.config.local_versions[0].id')" = "$V_MS" ]; t $? "remaining version is M&S"
[ "$(printf '%s' "$loaded" | jqf '.config.activated_version_id')" = "$V_MS" ]; t $? "activated marker moved to M&S"
[ "$(printf '%s' "$loaded" | jqf '.config.max_timeout')" = "45" ]; t $? "STORED SETTINGS preserved byte-for-byte through the library patch (got: $(printf '%s' "$loaded" | jqf '.config.max_timeout'))"
[ "$(printf '%s' "$loaded" | jqf '.config.res_1080')" = "on" ]; t $? "stored source settings preserved"

# 5) Version store resolution follows the patched library: AIO link now aliases main (never 404).
body=$(curl -s "$BASE/stremio/$U-$V_AIO/manifest.json" --max-time 25)
[ "$(printf '%s' "$body" | jqf '.id')" = "community.phoenix.addon" ]; t $? "deleted-version link falls back to the main identity (never 404) (got: $(printf '%s' "$body" | jqf '.id'))"
[ "$(printf '%s' "$body" | jqf '.name')" = "PhoeniX" ]; t $? "alias keeps the main name (got: $(printf '%s' "$body" | jqf '.name'))"

# 6) Auth contract: wrong password 401, bad uuid 400.
code=$(curl -s -o /dev/null -w "%{http_code}" -X PUT -H 'Content-Type: application/json' -d '{"password":"wrong","local_versions":[]}' "$BASE/api/config/library/$U" --max-time 40)
[ "$code" = "401" ]; t $? "wrong password → 401 (got $code)"
code=$(curl -s -o /dev/null -w "%{http_code}" -X PUT -H 'Content-Type: application/json' -d '{"password":"x","local_versions":[]}' "$BASE/api/config/library/not-a-uuid" --max-time 25)
[ "$code" = "400" ]; t $? "bad uuid → 400 (got $code)"

# 7) Restore both versions for the browser flow (activated back to AIO — the browser proves the flip).
cat > /tmp/task233_lib_restore.json <<EOF
{"password":"$PW","local_versions":[
 {"id":"$V_AIO","label":"AIO","createdAt":"2026-10-10T00:00:00.000Z","config":{"res_1080":"on","max_timeout":5,"sync_id":"$V_AIO"}},
 {"id":"$V_MS","label":"Movies & Series","createdAt":"2026-10-10T00:00:00.000Z","config":{"res_720p":"on","max_timeout":6,"sync_id":"$V_MS"}}],
 "activated_version_id":"$V_AIO"}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X PUT -H 'Content-Type: application/json' --data-binary @/tmp/task233_lib_restore.json "$BASE/api/config/library/$U" --max-time 40)
[ "$code" = "200" ]; t $? "restore probe library (got $code)"

echo "task233_prod_verify: $pass pass / $fail fail"
[ "$fail" = "0" ]
