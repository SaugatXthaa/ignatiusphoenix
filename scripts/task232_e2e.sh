#!/usr/bin/env bash
# Task 232 e2e: version gear auto-activation plumbing + install hints + per-version naming.
# Local boot against a SEEDED 3-version account (AIO / Movies & Series / Anime),
# exactly what a real Save Configuration writes into the store / Neon:
#   1. version manifest (M&S)   → distinct id, per-version description,
#                                 plain version 1.8.4 (Task 233 naming), configURL with
#                                 ?version=<vid> (gear carries the identity)
#   2. AIO manifest             → "PhoeniX AIO" name (Task 233 clean naming)
#   3. label-slug URL           → still resolves to the version identity
#   4. unknown slug             → alias fallback to the main identity, never 404
#   5. main manifest            → ONE main identity, plain configURL (no param)
#   6. install hints            → endpoint returns {} for a fresh uuid, then
#                                 stamps __main__ (main manifest hit) and the
#                                 version id (version manifest hit); 400 on bad uuid
#   7. configure deep links     → shell 200 with and without ?version=
#   8. Task 231 regression      → snapshot seeding stays absent-only
# BASE=http://localhost:7161 node-independent; jqf uses node for JSON fields.
# Task 239: self-booted with a CONFIG_SYNC_FILE-seeded account entry — the
# raw POST /api/config/<account-sid> route is blocked (object-level authz).
SELF_PORT="${T232_PORT:-7266}"
BASE="http://localhost:$SELF_PORT"
SYNC_FILE="$(mktemp -u /tmp/t232-sync.XXXXXX)"
LOG=/tmp/t232-server.log
CHILD_PID=""
boot_server() {
  PORT=$SELF_PORT CONFIG_SYNC_FILE="${1}" node src/index.js > "$LOG" 2>&1 &
  CHILD_PID=$!
  for _ in $(seq 1 80); do
    curl -sf "$BASE/health" > /dev/null 2>&1 && return 0
    sleep 0.5
  done
  echo "server failed to boot (see $LOG)"; exit 1
}
trap '[ -n "$CHILD_PID" ] && kill -9 "$CHILD_PID" 2>/dev/null; rm -f "$SYNC_FILE"' EXIT
U="55057f5a-43f1-42e1-ae5e-165355f80621"
SID="u55057f5a43f142e1ae5e165355f80621"
V_AIO="vaio232e2e1"
V_MS="vms232e2e21"
V_ANI="vani232e2e1"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $2"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(eval('o'+process.argv[1])??''))}catch{console.log('')}})" "$1"; }

# 0) Seed the 3-version account (Save-Configuration parity; distinct
#    max_timeout per version so snapshots stay tellable apart).
cat > /tmp/task232_account.json <<EOF
{"sync_id":"$SID","res_1080":"on","max_timeout":45,"local_versions":[
 {"id":"$V_AIO","label":"AIO","createdAt":"2026-10-10T00:00:00.000Z","config":{"res_1080":"on","max_timeout":5,"sync_id":"$V_AIO"}},
 {"id":"$V_MS","label":"Movies & Series","createdAt":"2026-10-10T00:00:00.000Z","config":{"res_1080":"on","max_timeout":6,"sync_id":"$V_MS"}},
 {"id":"$V_ANI","label":"Anime","createdAt":"2026-10-10T00:00:00.000Z","config":{"res_1080":"on","max_timeout":7,"sync_id":"$V_ANI"}}]}
EOF
T_SAVE=$(( $(date +%s) * 1000 - 60000 ))
node -e "
const fs = require('fs');
const acc = JSON.parse(fs.readFileSync('/tmp/task232_account.json', 'utf8'));
acc.configVersion = $T_SAVE;
fs.writeFileSync('/tmp/task232_account_seeded.json', JSON.stringify(acc));
fs.writeFileSync(process.argv[1], JSON.stringify({ savedAt: new Date().toISOString(), entries: [{ sid: acc.sync_id, config: acc, updatedAt: $T_SAVE }] }));
" "$SYNC_FILE"
boot_server "$SYNC_FILE"
[ -s "$SYNC_FILE" ]; t $? "seed 3-version account via persist file"

# 1) Movies & Series manifest — the user's exact complaint: the copied M&S
#    addon must carry the M&S identity everywhere, and its gear link must
#    carry ?version=<id> so the dashboard opens on the M&S config.
body=$(curl -s "$BASE/stremio/$U-$V_MS/manifest.json" --max-time 15)
[ "$(printf '%s' "$body" | jqf ".id")" = "community.phoenix.addon.$V_MS" ]; t $? "M&S addon id (got: $(printf '%s' "$body" | jqf ".id"))"
[ "$(printf '%s' "$body" | jqf ".name")" = "PhoeniX Movies & Series" ]; t $? "M&S addon name (got: $(printf '%s' "$body" | jqf ".name"))"
printf '%s' "$body" | jqf ".description" | grep -q 'Runs the "Movies & Series" saved settings'; t $? "M&S description names the version (got: $(printf '%s' "$body" | jqf ".description"))"
printf '%s' "$body" | jqf ".description" | grep -q 'gear button opens your main PhoeniX dashboard'; t $? "M&S description explains the gear contract"
[ "$(printf '%s' "$body" | jqf ".version")" = "1.8.4" ]; t $? "M&S version string plain 1.8.4 (got: $(printf '%s' "$body" | jqf ".version"))"
# Task 238: the gear link also stamps &label=<slug> (delete+re-create class).
printf '%s' "$body" | jqf ".configURL" | grep -q "configure?version=$V_MS&label="; t $? "M&S gear link carries ?version=<id>&label=<slug> (got: $(printf '%s' "$body" | jqf ".configURL"))"

# 2) AIO + Anime manifests — every version names itself ("PhoeniX <label>",
#    Task 233); the version string stays the plain release VERSION.
body=$(curl -s "$BASE/stremio/$U-$V_AIO.manifest.json" --max-time 15)
[ "$(printf '%s' "$body" | jqf ".version")" = "1.8.4" ]; t $? "AIO version string plain 1.8.4 (got: $(printf '%s' "$body" | jqf ".version"))"
printf '%s' "$body" | jqf ".configURL" | grep -q "configure?version=$V_AIO&label="; t $? "AIO gear link carries its own version id + label (Task 238)"
body=$(curl -s "$BASE/stremio/$U-$V_ANI/manifest.json" --max-time 15)
[ "$(printf '%s' "$body" | jqf ".version")" = "1.8.4" ]; t $? "Anime version string plain 1.8.4 (got: $(printf '%s' "$body" | jqf ".version"))"

# 3) Task 226-era label slug still resolves to the version identity.
body=$(curl -s "$BASE/stremio/$U-movies-series.manifest.json" --max-time 15)
[ "$(printf '%s' "$body" | jqf ".id")" = "community.phoenix.addon.$V_MS" ]; t $? "label-slug URL resolves to the M&S identity (got: $(printf '%s' "$body" | jqf ".id"))"

# 4) Unknown/renamed slug → alias fallback (never 404, main identity).
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/stremio/$U-some-renamed-slug.manifest.json" --max-time 15)
[ "$code" = "200" ]; t $? "unknown slug never 404s (got $code)"
body=$(curl -s "$BASE/stremio/$U-some-renamed-slug.manifest.json" --max-time 15)
[ "$(printf '%s' "$body" | jqf ".id")" = "community.phoenix.addon" ]; t $? "unknown slug aliases the main identity"

# 5) Main manifest — plain configURL, no version param, main identity.
body=$(curl -s "$BASE/stremio/$U/manifest.json" --max-time 15)
[ "$(printf '%s' "$body" | jqf ".id")" = "community.phoenix.addon" ]; t $? "main manifest keeps the one identity"
[ "$(printf '%s' "$body" | jqf ".name")" = "PhoeniX" ]; t $? "main manifest name"
[ "$(printf '%s' "$body" | jqf ".version")" = "1.8.4" ]; t $? "main manifest 1.8.4 (got: $(printf '%s' "$body" | jqf ".version"))"
printf '%s' "$body" | jqf ".configURL" | grep -q "/stremio/$U/configure$"; t $? "main configURL carries NO version param (got: $(printf '%s' "$body" | jqf ".configURL"))"

# 6) Install hints — the "which ones are installed in the app" signal.
hints=$(curl -s "$BASE/api/install-hints/$U" --max-time 15)
main_ts=$(printf '%s' "$hints" | jqf ".versions.__main__")
ms_ts=$(printf '%s' "$hints" | jqf ".versions.$V_MS")
aio_ts=$(printf '%s' "$hints" | jqf ".versions.$V_AIO")
ani_ts=$(printf '%s' "$hints" | jqf ".versions.$V_ANI")
[ -n "$main_ts" ] && [ "$main_ts" != "undefined" ] && [ "$main_ts" != "" ]; t $? "main manifest hit stamped __main__ (got: '$main_ts')"
[ -n "$ms_ts" ] && [ "$ms_ts" != "undefined" ] && [ "$ms_ts" != "" ]; t $? "M&S manifest hit stamped (got: '$ms_ts')"
[ -n "$aio_ts" ] && [ "$aio_ts" != "undefined" ] && [ "$aio_ts" != "" ]; t $? "AIO manifest hit stamped"
[ -n "$ani_ts" ] && [ "$ani_ts" != "undefined" ] && [ "$ani_ts" != "" ]; t $? "Anime manifest hit stamped"
future=$(node -e "console.log(Date.now() + 60000)")
stamp_ok=$(node -e "const v=Number(process.argv[1]||0);console.log(v > Date.now() - 60000 && v < Date.now() + 60000 ? '1' : '0')" "$ms_ts")
[ "$stamp_ok" = "1" ]; t $? "hint timestamps are fresh epoch ms (got: $ms_ts)"
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/install-hints/not-a-uuid" --max-time 15)
[ "$code" = "400" ]; t $? "bad uuid → 400 (got $code)"
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/install-hints/00000000-0000-4000-8000-000000000000" --max-time 15)
[ "$code" = "200" ]; t $? "unknown-but-valid uuid → 200 empty (got $code)"

# 7) Configure deep links (the URLs the gear opens) serve the dashboard shell
#    with and without the version param, main + slug forms.
for u in "/stremio/$U/configure" "/stremio/$U/configure?version=$V_MS" "/stremio/$U-$V_MS/configure" "/stremio/$U-$V_MS/configure?version=$V_MS" "/stremio/$U-movies-series/configure"; do
  code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE$u" --max-time 15)
  [ "$code" = "200" ]; t $? "configure shell 200 for $u (got $code)"
done

# 8) Task 231 + 239 regression: version snapshot seeding stays fresh-only — a
#    dashboard POST (post-save) must survive version manifest re-fetches, and
#    the account-sid raw route now answers 403 (object-level authz).
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -d "{\"sync_id\":\"$V_MS\",\"max_timeout\":30,\"auth_uuid\":\"$U\",\"auth_password\":\"pw\"}" "$BASE/api/config/$V_MS" --max-time 15
curl -s -o /dev/null "$BASE/stremio/$U-$V_MS/manifest.json" --max-time 15
seeded=$(curl -s "$BASE/api/config/$V_MS" --max-time 15)
[ "$(printf '%s' "$seeded" | jqf ".config.max_timeout")" = "30" ]; t $? "re-fetch never clobbers the dashboard POST (got: $(printf '%s' "$seeded" | jqf ".config.max_timeout"))"
acct_code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/config/$SID" --max-time 15)
[ "$acct_code" = "403" ]; t $? "account-sid raw route is 403 (object-level authz) (got: $acct_code)"
# ...and the version manifest still advertises the M&S identity after the POST.
body=$(curl -s "$BASE/stremio/$U-$V_MS/manifest.json" --max-time 15)
[ "$(printf '%s' "$body" | jqf ".id")" = "community.phoenix.addon.$V_MS" ]; t $? "M&S identity stable across re-fetches"

echo "task232_e2e: $pass pass / $fail fail"
[ "$fail" = "0" ] || exit 1
