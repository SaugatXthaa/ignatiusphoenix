#!/usr/bin/env bash
# Task 231 e2e: config-version install URLs are SEPARATE addons.
# Local boot (memory store — the "account" is seeded by POSTing a config
# carrying local_versions to /api/config/u<uuid>, exactly what a real Save
# Configuration puts into the store / Neon):
#   1. main account manifest        → ONE main identity + main uuid configURL
#   2. version manifest (dot+slash) → DISTINCT id community.phoenix.addon.<vid>
#                                      + name "PhoeniX AIO" + MAIN uuid configURL
#   3. version snapshot routing     → the version's store entry is seeded from
#                                      the account's local_versions (absent-only)
#   4. unknown/renamed slug         → alias fallback: main identity (never 404)
#   5. Task 226-era label slug      → still resolves to the version identity
#   6. slug configure deep link     → main dashboard shell 200
#   7. client bundle markers
# Task 239: self-booted with a CONFIG_SYNC_FILE-seeded account entry — the
# raw POST /api/config/<account-sid> route is blocked (object-level authz).
SELF_PORT="${T231_PORT:-7267}"
BASE="http://localhost:$SELF_PORT"
SYNC_FILE="$(mktemp -u /tmp/t231-sync.XXXXXX)"
LOG=/tmp/t231-server.log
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
# Task 231 hardening (Task 232 session): the version id is DYNAMIC per run —
# the sync store persists to /tmp across server restarts, so a hardcoded id
# made the absent-only seeding check read stale state on every rerun.
VID="v$(date +%s)$(shuf -i 100-999 -n 1)"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $2"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(eval('o'+process.argv[1])??''))}catch{console.log('')}})" "$1"; }

# 0) Seed the account store entry (Save-Configuration parity) — a config with
#    one version (max_timeout 5 so a later snapshot-routing probe is visible
#    in /api/config) and the live config at max_timeout 45.
cat > /tmp/task231_account.json <<EOF
{"sync_id":"$SID","res_1080":"on","max_timeout":45,"local_versions":[{"id":"$VID","label":"AIO","createdAt":"2026-10-10T00:00:00.000Z","config":{"res_1080":"on","max_timeout":5,"sync_id":"$VID"}}]}
EOF
T_SAVE=$(( $(date +%s) * 1000 - 60000 ))
node -e "
const fs = require('fs');
const acc = JSON.parse(fs.readFileSync('/tmp/task231_account.json', 'utf8'));
acc.configVersion = $T_SAVE;
fs.writeFileSync(process.argv[1], JSON.stringify({ savedAt: new Date().toISOString(), entries: [{ sid: acc.sync_id, config: acc, updatedAt: $T_SAVE }] }));
" "$SYNC_FILE"
boot_server "$SYNC_FILE"
[ -s "$SYNC_FILE" ]; t $? "seed account store entry via persist file"

# 1) Main account manifest: the ONE main identity + main uuid configURL.
body=$(curl -s "$BASE/stremio/$U/manifest.json" --max-time 15)
[ "$(printf '%s' "$body" | jqf ".id")" = "community.phoenix.addon" ]; t $? "main manifest id (got: $(printf '%s' "$body" | jqf ".id"))"
[ "$(printf '%s' "$body" | jqf ".name")" = "PhoeniX" ]; t $? "main manifest name"
printf '%s' "$body" | jqf ".configURL" | grep -q "/stremio/$U/configure$"; t $? "main manifest configURL path"

# 2) Version manifests (dot + slash forms): DISTINCT identity, label name,
#    MAIN uuid configURL (gear contract).
for u in "/stremio/$U-$VID.manifest.json" "/stremio/$U-$VID/manifest.json"; do
  body=$(curl -s "$BASE$u" --max-time 15)
  [ "$(printf '%s' "$body" | jqf ".id")" = "community.phoenix.addon.$VID" ]; t $? "version id for $u (got: $(printf '%s' "$body" | jqf ".id"))"
  [ "$(printf '%s' "$body" | jqf ".name")" = "PhoeniX AIO" ]; t $? "version name for $u (got: $(printf '%s' "$body" | jqf ".name"))"
  # Task 232: the gear link carries the version identity — the dashboard
  # auto-activates THIS version's config after the main-uuid login.
  printf '%s' "$body" | jqf ".configURL" | grep -q "/stremio/$U/configure?version=$VID"; t $? "MAIN uuid + version param configURL for $u (got: $(printf '%s' "$body" | jqf ".configURL"))"
  [ "$(printf '%s' "$body" | jqf ".version")" = "1.8.4" ]; t $? "version manifest advertises plain 1.8.4 (got: $(printf '%s' "$body" | jqf ".version"))"
  printf '%s' "$body" | jqf ".description" | grep -q 'Runs the "AIO" saved settings'; t $? "version manifest per-version description (got: $(printf '%s' "$body" | jqf ".description"))"
done

# 3) Snapshot routing: the middleware seeded store[<vid>] from the account's
#    local_versions — the version's own max_timeout (5) must be there, and it
#    must NOT have clobbered or replaced the account entry (45).
seeded=$(curl -s "$BASE/api/config/$VID" --max-time 15)
[ "$(printf '%s' "$seeded" | jqf ".config.max_timeout")" = "5" ]; t $? "version store entry seeded from local_versions (got: $(printf '%s' "$seeded" | jqf ".config.max_timeout"))"
acct_code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/config/$SID" --max-time 15)
[ "$acct_code" = "403" ]; t $? "account-sid raw route is 403 (object-level authz) (got: $acct_code)"

# 3b) Seeding is FRESH-ONLY (Task 239): a dashboard POST (fresher) must
#     survive a version manifest re-fetch.
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -d "{\"sync_id\":\"$VID\",\"max_timeout\":30,\"auth_uuid\":\"$U\",\"auth_password\":\"pw\"}" "$BASE/api/config/$VID" --max-time 15
curl -s -o /dev/null "$BASE/stremio/$U-$VID/manifest.json" --max-time 15
still=$(curl -s "$BASE/api/config/$VID" --max-time 15)
[ "$(printf '%s' "$still" | jqf ".config.max_timeout")" = "30" ]; t $? "re-fetch never clobbers the dashboard POST (got: $(printf '%s' "$still" | jqf ".config.max_timeout"))"

# 4) Unknown/renamed slug: alias fallback → MAIN identity (never 404).
body=$(curl -s "$BASE/stremio/$U-renamed-or-unknown.manifest.json" --max-time 15)
[ "$(printf '%s' "$body" | jqf ".id")" = "community.phoenix.addon" ]; t $? "unknown slug falls back to main id (got: $(printf '%s' "$body" | jqf ".id"))"
[ "$(printf '%s' "$body" | jqf ".name")" = "PhoeniX" ]; t $? "unknown slug falls back to main name"
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/stremio/$U-renamed-or-unknown.manifest.json" --max-time 15)
[ "$code" = "200" ]; t $? "unknown slug never 404s (got $code)"

# 5) Task 226-era LABEL slug ("aio") still resolves to the version identity.
body=$(curl -s "$BASE/stremio/$U-aio.manifest.json" --max-time 15)
[ "$(printf '%s' "$body" | jqf ".id")" = "community.phoenix.addon.$VID" ]; t $? "label slug resolves to version id (got: $(printf '%s' "$body" | jqf ".id"))"

# 6) Configure deep links (main + slug forms) serve the dashboard shell.
for u in "/stremio/$U/configure" "/stremio/$U-$VID/configure" "/stremio/$U-renamed/configure"; do
  code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE$u" --max-time 15)
  [ "$code" = "200" ]; t $? "configure shell 200 for $u (got $code)"
done

# 7) Client bundle carries the Task 231 + 232 markers.
html=$(curl -s "$BASE/configure" --max-time 15)
V=$(printf '%s' "$html" | grep -o 'configure.js?v=[0-9]*' | head -1 | cut -d= -f2)
[ -n "$V" ]; t $? "html references a bundle version (served v=$V)"
js=$(curl -s "$BASE/public/configure.js?v=$V" --max-time 25)
echo "$js" | grep -q "stremio://\${window.location.host}/stremio/\${accountRef.current.uuid}-\${version.id}/manifest.json" ; t $? "installVersion emits the per-version URL"
echo "$js" | grep -q "/stremio/\${accountRef.current.uuid}-\${version.id}/manifest.json"; t $? "copyVersionLink emits the per-version URL"
echo "$js" | grep -q "every version installs as a separate addon"; t $? "account help text marker"
echo "$js" | grep -q "configDirty && activatedVersionDirty"; t $? "session-edit dirty gate marker (Task 230 kept)"
echo "$js" | grep -q "Template syntax help"; t $? "collapsed syntax help marker (Task 230 kept)"
echo "$js" | grep -q "pendingVersionActivateRef"; t $? "version gear auto-activation marker (Task 232)"
echo "$js" | grep -q "/api/install-hints/"; t $? "install hints fetch marker (Task 232)"
echo "$js" | grep -q "In app"; t $? "In app badge marker (Task 232)"

echo "task231_verurl_e2e: $pass pass / $fail fail"
[ "$fail" = "0" ] || exit 1
