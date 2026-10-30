#!/usr/bin/env bash
# Task 232 prod verify — version gear auto-activation + install hints + per-version naming.
# Run: BASE=https://ignatiusphoenix-r82q.onrender.com bash scripts/task232_prod_verify.sh
BASE="${BASE:-https://ignatiusphoenix-r82q.onrender.com}"
U="55057f5a-43f1-42e1-ae5e-165355f80621"   # Task 231/230 probe account (public install capability)
V_AIO="vmz3k2abx1"                          # the account's known AIO version id (Task 231 e2e seed)
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $2"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(eval('o'+process.argv[1])??''))}catch{console.log('')}})" "$1"; }

# 0) Release plumbing.
[ "$(curl -s "$BASE/health" --max-time 25 | jqf '.version')" = "1.8.3" ]; t $? "prod serves 1.8.3"
html=$(curl -s "$BASE/configure" --max-time 25)
V=$(printf '%s' "$html" | grep -o 'configure.js?v=[0-9]*' | head -1 | cut -d= -f2)
[ -n "$V" ]; t $? "html references a bundle version (served v=$V)"
js=$(curl -s "$BASE/public/configure.js?v=$V" --max-time 25)
echo "$js" | grep -q "pendingVersionActivateRef"; t $? "bundle carries the auto-activation"
echo "$js" | grep -q "/api/install-hints/"; t $? "bundle carries the install-hints fetch"
echo "$js" | grep -q "In app"; t $? "bundle carries the In app badge"

# 0b) Seed the SYNTHETIC probe account (Task 231 parity — POST /api/config/<sid>
# is exactly what Save Configuration bridges into the store; not a real user).
cat > /tmp/task232_prod_account.json <<EOF
{"sync_id":"u55057f5a43f142e1ae5e165355f80621","res_1080":"on","max_timeout":45,"local_versions":[{"id":"$V_AIO","label":"AIO","createdAt":"2026-10-10T00:00:00.000Z","config":{"res_1080":"on","max_timeout":5,"sync_id":"$V_AIO"}}]}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' --data-binary @/tmp/task232_prod_account.json "$BASE/api/config/u55057f5a43f142e1ae5e165355f80621" --max-time 25)
[ "$code" = "200" ]; t $? "seed synthetic probe account (got $code)"

# 2) Main manifest — one identity, plain configURL, no version param.
body=$(curl -s "$BASE/stremio/$U/manifest.json" --max-time 25)
[ "$(printf '%s' "$body" | jqf '.id')" = "community.phoenix.addon" ]; t $? "main identity"
[ "$(printf '%s' "$body" | jqf '.version')" = "1.8.3" ]; t $? "main version 1.8.3 (got: $(printf '%s' "$body" | jqf '.version'))"
printf '%s' "$body" | jqf ".configURL" | grep -q "/stremio/$U/configure$"; t $? "main configURL has NO version param (got: $(printf '%s' "$body" | jqf '.configURL'))"

# 3) Version manifest — distinct identity, self-describing naming, gear link
#    carrying ?version=<id> (the Task 232 core: copy M&S → gear shows M&S).
body=$(curl -s "$BASE/stremio/$U-$V_AIO/manifest.json" --max-time 25)
[ "$(printf '%s' "$body" | jqf '.id')" = "community.phoenix.addon.$V_AIO" ]; t $? "version identity (got: $(printf '%s' "$body" | jqf '.id'))"
[ "$(printf '%s' "$body" | jqf '.name')" = "PhoeniX AIO" ]; t $? "version name PhoeniX AIO (got: $(printf '%s' "$body" | jqf '.name'))"
printf '%s' "$body" | jqf '.description' | grep -q 'Runs the "AIO" saved settings'; t $? "version description names the version (got: $(printf '%s' "$body" | jqf '.description'))"
[ "$(printf '%s' "$body" | jqf '.version')" = "1.8.3" ]; t $? "version string plain 1.8.3 (got: $(printf '%s' "$body" | jqf '.version'))"
printf '%s' "$body" | jqf ".configURL" | grep -q "/stremio/$U/configure?version=$V_AIO"; t $? "gear link carries ?version=<id> (got: $(printf '%s' "$body" | jqf '.configURL'))"

# 4) Configure deep links serve the shell (with + without the version param).
for u in "/stremio/$U/configure?version=$V_AIO" "/stremio/$U-$V_AIO/configure" "/stremio/$U-$V_AIO/configure?version=$V_AIO"; do
  code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE$u" --max-time 25)
  [ "$code" = "200" ]; t $? "configure shell 200 for $u (got $code)"
done

# 5) Install hints endpoint — live on prod, uuid-validated, stamps the hits
#    this script itself just caused (main + version manifest fetches).
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/install-hints/not-a-uuid" --max-time 25)
[ "$code" = "400" ]; t $? "bad uuid → 400 (got $code)"
hints=$(curl -s "$BASE/api/install-hints/$U" --max-time 25)
main_ts=$(printf '%s' "$hints" | jqf ".versions.__main__")
aio_ts=$(printf '%s' "$hints" | jqf ".versions.$V_AIO")
[ -n "$main_ts" ] && [ "$main_ts" != "undefined" ]; t $? "main manifest hit stamped __main__ (got: '$main_ts')"
[ -n "$aio_ts" ] && [ "$aio_ts" != "undefined" ]; t $? "AIO manifest hit stamped (got: '$aio_ts')"

# 6) Stream sanity through the version identity (settings routing intact).
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/stremio/$U-$V_AIO/debug/stream" --max-time 60)
[ "$code" = "200" ]; t $? "version debug/stream 200 (got $code)"

echo "task232_prod_verify: $pass pass / $fail fail"
[ "$fail" = "0" ] || exit 1
