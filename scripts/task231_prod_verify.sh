#!/usr/bin/env bash
# Task 231 prod verify: config-version installs are SEPARATE ADDONS on the
# deployed instance. Uses a synthetic store-seeded account (POST
# /api/config/u<uuid> — exactly what Save Configuration bridges), so no real
# credentials are needed. Cleans up nothing (harmless 1-entry store seed).
BASE="${BASE:-https://ignatiusphoenix-r82q.onrender.com}"
U="55057f5a-43f1-42e1-ae5e-165355f80621"
SID="u55057f5a43f142e1ae5e165355f80621"
VID="vmz3k2abx1"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $2"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(eval('o'+process.argv[1])??''))}catch{console.log('')}})" "$1"; }

# 0) Health + bundle version.
[ "$(curl -s "$BASE/health" --max-time 20 | jqf '.version')" = "1.8.2" ]; t $? "prod serves 1.8.2"
html=$(curl -s "$BASE/configure" --max-time 20)
V=$(printf '%s' "$html" | grep -o 'configure.js?v=[0-9]*' | head -1 | cut -d= -f2)
[ -n "$V" ]; t $? "html references a bundle version (served v=$V)"
js=$(curl -s "$BASE/public/configure.js?v=$V" --max-time 20)
echo "$js" | grep -q "/stremio/\${accountRef.current.uuid}-\${version.id}/manifest.json"; t $? "bundle carries per-version copy URL"
echo "$js" | grep -q "every version installs as a separate addon"; t $? "bundle carries Task 231 help text"

# 1) Seed a synthetic account entry (Save-Configuration parity).
cat > /tmp/task231_prod_account.json <<EOF
{"sync_id":"$SID","res_1080":"on","max_timeout":45,"local_versions":[{"id":"$VID","label":"AIO","createdAt":"2026-10-10T00:00:00.000Z","config":{"res_1080":"on","max_timeout":5,"sync_id":"$VID"}}]}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' --data-binary @/tmp/task231_prod_account.json "$BASE/api/config/$SID" --max-time 20)
[ "$code" = "200" ]; t $? "seed synthetic account (got $code)"

# 2) Main account manifest = ONE main identity + main uuid configURL.
body=$(curl -s "$BASE/stremio/$U/manifest.json" --max-time 20)
[ "$(printf '%s' "$body" | jqf '.id')" = "community.phoenix.addon" ]; t $? "main id (got: $(printf '%s' "$body" | jqf '.id'))"
[ "$(printf '%s' "$body" | jqf '.name')" = "PhoeniX" ]; t $? "main name"
printf '%s' "$body" | jqf '.configURL' | grep -q "/stremio/$U/configure$"; t $? "main configURL path"

# 3) Version manifest = DISTINCT id + label name + MAIN uuid configURL.
body=$(curl -s "$BASE/stremio/$U-$VID.manifest.json" --max-time 20)
[ "$(printf '%s' "$body" | jqf '.id')" = "community.phoenix.addon.$VID" ]; t $? "version id (got: $(printf '%s' "$body" | jqf '.id'))"
[ "$(printf '%s' "$body" | jqf '.name')" = "PhoeniX AIO" ]; t $? "version name PhoeniX AIO (got: $(printf '%s' "$body" | jqf '.name'))"
printf '%s' "$body" | jqf '.configURL' | grep -q "/stremio/$U/configure$"; t $? "MAIN uuid configURL on version manifest (got: $(printf '%s' "$body" | jqf '.configURL'))"
[ "$(printf '%s' "$body" | jqf '.version')" = "1.8.2" ]; t $? "version manifest version"

# 4) Version slash form resolves identically (Stremio's own derivation).
body2=$(curl -s "$BASE/stremio/$U-$VID/manifest.json" --max-time 20)
[ "$(printf '%s' "$body2" | jqf '.id')" = "community.phoenix.addon.$VID" ]; t $? "slash form identity"

# 5) Snapshot seeding + never-clobber.
seeded=$(curl -s "$BASE/api/config/$VID" --max-time 20)
[ "$(printf '%s' "$seeded" | jqf '.config.max_timeout')" = "5" ]; t $? "version store entry seeded (got: $(printf '%s' "$seeded" | jqf '.config.max_timeout'))"

# 6) Unknown/renamed slug → main identity alias (never 404).
body=$(curl -s "$BASE/stremio/$U-renamed-unknown.manifest.json" --max-time 20)
[ "$(printf '%s' "$body" | jqf '.id')" = "community.phoenix.addon" ]; t $? "unknown slug aliases main id"
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/stremio/$U-renamed-unknown.manifest.json" --max-time 20)
[ "$code" = "200" ]; t $? "unknown slug never 404s (got $code)"

# 7) Slug configure deep link → dashboard shell.
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/stremio/$U-$VID/configure" --max-time 20)
[ "$code" = "200" ]; t $? "version slug configure shell (got $code)"

echo "task231_prod_verify: $pass pass / $fail fail"
[ "$fail" = "0" ] || exit 1
