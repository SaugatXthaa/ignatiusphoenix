#!/usr/bin/env bash
# Task 285 r5 — PRODUCTION verification battery.
# Proves the FULL save→store→resolve loop on the live Render deployment for:
#   A. deploy liveness (1.9.35 + new busters + r5 client code served)
#   B. scratch account save → server echoes the PERSISTED subtitle state
#      (keys/providers/primary/secondary/dual) — the img_5164/5165 contract
#   C. login → /api/config/load carries the same authoritative subtitleState
#      + the stored config itself carries the fields
#   D. VERSION INHERITANCE — the pre-subtitle-era version snapshot's own
#      store entry (GET /api/config/<versionSid>) contains the account's
#      subtitle fields; the new-era (sub_era) snapshot does NOT inherit
#   E. version install identity resolves on prod (manifest 200)
#   F. cleanup — the scratch account (and its version sids) is deleted
set -u
BASE="https://ignatiusphoenix-r82q.onrender.com"
PW="scratch-r5-pw-$(date +%s)"
PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); echo "  ok  $1"; }
bad() { FAIL=$((FAIL+1)); echo "FAIL  $1"; }
jq_get() { python3 -c "import json,sys;d=json.load(sys.stdin);print(eval(sys.argv[1]))" "$2" 2>/dev/null <<<"$1"; }

echo "── A. deploy liveness ──"
V=$(curl -s "$BASE/api/status" -o /tmp/r5_status.json -w "%{http_code}")
[ "$V" = "200" ] && ok "/api/status 200" || bad "/api/status → $V"
VER=$(python3 -c "import json;print(json.load(open('/tmp/r5_status.json')).get('version','?'))" 2>/dev/null)
[ "$VER" = "v1.9.35" ] || [ "$VER" = "1.9.35" ] && ok "version $VER live" || bad "version → $VER (expected 1.9.35)"
BUST=$(curl -s "$BASE/configure" | grep -c "v=217")
[ "$BUST" -ge 1 ] && ok "configure page serves configure.js?v=217" || bad "buster v=216 missing"
R5CODE=$(curl -s "$BASE/public/configure.js?v=217" | grep -c "subRescueCard\|withInheritedSubsClient\|stashPendingAccountSave")
[ "$R5CODE" -ge 3 ] && ok "r5 client code served ($R5CODE markers)" || bad "r5 client code missing ($R5CODE markers)"

echo "── B. scratch account save → persisted subtitleState echo ──"
NOW=$(date +%s%3N)
# Version ids minted exactly like the dashboard: v<ms-in-base36><random6> —
# the id form is what versionInstallMiddleware + isVersionSid accept.
B36=$(python3 -c "n=$NOW; s=''; d='0123456789abcdefghijklmnopqrstuvwxyz'
while n: s=d[n%36]+s; n//=36
print(s)")
VID_OLD="v${B36}old001"
VID_NEW="v${B36}new001"
CAT=$(cat <<EOF
{
  "config": {
    "source_cinewave": "on", "source_moviesbox": "on", "source_4khdhub": "off",
    "res_1080": "on", "res_1440": "off", "max_timeout": "15",
    "subsource_api_key": "scratch-ss-key", "subdl_api_key": "scratch-sdl-key",
    "sub_langs_primary": "en", "sub_langs_secondary": "ko", "sub_dual": "on",
    "sub_era": "account2",
    "local_versions": [
      { "id": "$VID_OLD", "label": "Scratch Old Version", "createdAt": $NOW,
        "config": { "source_cinewave": "on", "res_1080": "on", "max_timeout": "15" } },
      { "id": "$VID_NEW", "label": "Scratch New Version", "createdAt": $NOW,
        "config": { "source_cinewave": "on", "res_1080": "on", "sub_era": "account2" } }
    ]
  },
  "password": "$PW"
}
EOF
)
SAVE=$(curl -s -X POST -H 'Content-Type: application/json' -d "$CAT" "$BASE/api/config/save")
UUID=$(jq_get "$SAVE" "d['userUUID']")
SS=$(jq_get "$SAVE" "d.get('subtitleState')")
[ -n "$UUID" ] && [ "$UUID" != "None" ] && ok "account created: $UUID" || { bad "save failed: $SAVE"; exit 1; }
echo "$SS" | grep -q "{'keys': 2" && ok "echo keys=2" || bad "echo keys: $SS"
echo "$SS" | grep -q "'primary': \['en'\]" && ok "echo primary=[en]" || bad "echo primary: $SS"
echo "$SS" | grep -q "'secondary': \['ko'\]" && ok "echo secondary=[ko]" || bad "echo secondary: $SS"
echo "$SS" | grep -q "'dual': True" && ok "echo dual=True" || bad "echo dual: $SS"
CVID=$(jq_get "$SAVE" "d['configVersion']")
[ -n "$CVID" ] && [ "$CVID" != "None" ] && ok "configVersion=$CVID" || bad "no configVersion"

echo "── C. login → load echoes the row's subtitleState ──"
LOAD=$(curl -s -X POST -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" "$BASE/api/config/load/$UUID")
LSS=$(jq_get "$LOAD" "d.get('subtitleState')")
echo "$LSS" | grep -q "{'keys': 2" && ok "load echo keys=2" || bad "load echo: $LSS"
LOADDUAL=$(jq_get "$LOAD" "d['config'].get('sub_dual')")
[ "$LOADDUAL" = "on" ] && ok "stored config.sub_dual=on" || bad "stored sub_dual: $LOADDUAL"
LOADK=$(jq_get "$LOAD" "d['config'].get('subsource_api_key')")
[ "$LOADK" = "scratch-ss-key" ] && ok "stored config carries the api key" || bad "stored key: $LOADK"

echo "── D. version-store inheritance ──"
OLD=$(curl -s "$BASE/api/config/$VID_OLD")
OLDDUAL=$(jq_get "$OLD" "d['config'].get('sub_dual')")
OLDPRI=$(jq_get "$OLD" "d['config'].get('sub_langs_primary')")
OLDKEY=$(jq_get "$OLD" "d['config'].get('subsource_api_key')")
OLDSRC=$(jq_get "$OLD" "d['config'].get('source_cinewave')")
[ "$OLDDUAL" = "on" ] && [ "$OLDPRI" = "en" ] && [ "$OLDKEY" = "scratch-ss-key" ] && ok "OLD snapshot inherited account subtitle fields (dual/primary/key)" || bad "OLD inherit: dual=$OLDDUAL primary=$OLDPRI key=$OLDKEY"
[ "$OLDSRC" = "on" ] && ok "OLD snapshot kept its own source keys" || bad "OLD source_cinewave: $OLDSRC"
NEW=$(curl -s "$BASE/api/config/$VID_NEW")
NEWDUAL=$(jq_get "$NEW" "d['config'].get('sub_dual')")
NEWKEY=$(jq_get "$NEW" "d['config'].get('subsource_api_key')")
[ "$NEWDUAL" = "None" ] && [ "$NEWKEY" = "None" ] && ok "NEW-era (sub_era) snapshot NOT inherited — absent stays deliberate" || bad "NEW-era leaked inherit: dual=$NEWDUAL key=$NEWKEY"

echo "── E. version install identity on prod ──"
VM=$(curl -s -o /tmp/r5_vm.json -w "%{http_code}" "$BASE/stremio/$UUID-$VID_OLD/manifest.json")
[ "$VM" = "200" ] && ok "old-version manifest 200 via /stremio/<uuid>-$VID_OLD (dashboard dash form)" || bad "old-version manifest → $VM"
AM=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/stremio/$UUID/manifest.json")
[ "$AM" = "200" ] && ok "main account manifest 200" || bad "main manifest → $AM"

echo "── F. cleanup ──"
DEL=$(curl -s -X DELETE -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" "$BASE/api/config/delete-user/$UUID")
echo "$DEL" | grep -q '"success":true' && ok "scratch account + version sids deleted" || bad "delete → $DEL"
GONE=$(curl -s "$BASE/api/config/$VID_OLD" | python3 -c "import json,sys;d=json.load(sys.stdin);print(d.get('config'))" 2>/dev/null)
[ "$GONE" = "None" ] && ok "version store entry gone" || bad "version entry still present: $GONE"

echo ""
echo "r5 prod battery: $PASS passed / $FAIL failed"
[ "$FAIL" = "0" ] || exit 1
