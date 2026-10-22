#!/usr/bin/env bash
# Task 285 r14 — DUAL SUBTITLES wiring probe on PRODUCTION (main addon +
# config-version addon). Creates a scratch account with dual+secondary langs
# configured, then reads the X-Phoenix-Subs-Debug diagnostics header from:
#   1. the MAIN account addon (/stremio/<uuid>/subtitles/...)
#   2. a config-VERSION addon (/stremio/<uuid>-<versionId>/subtitles/...)
# Fake keys are fine — the wiring proof is the header (keys/primary/secondary/
# dual counts resolved from EACH sid's config), not real provider results.
# Self-cleaning: deletes the scratch account at the end.
set -u
B="https://ignatiusphoenix-r82q.onrender.com"
PASS=0; FAIL=0
ck() { if [ "$2" = "1" ]; then PASS=$((PASS+1)); echo "PASS: $1"; else FAIL=$((FAIL+1)); echo "FAIL: $1"; fi }
has() { if printf '%s' "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }

PW="R14Dual9k4mq"
CFG='{"sub_langs_primary":"en,ja","sub_langs_secondary":"ko,ar","sub_dual":"on","subsource_api_key":"testkey_r14_dual_probe","subdl_api_key":"testkey_r14_dual_probe","cinewave":"on","max_timeout":"15"}'
CREATE=$(curl -s -X POST "$B/api/config/save" -H 'Content-Type: application/json' -d "{\"config\":$CFG,\"password\":\"$PW\",\"securityEmail\":\"r14dual@probe.test\"}")
UUID=$(printf '%s' "$CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("userUUID",""))' 2>/dev/null)
if [ -n "$UUID" ]; then ck "scratch account created ($UUID)" 1; else ck "scratch account created" 0; printf '%s\n' "$CREATE" | head -c 300; echo; exit 1; fi

cleanup() {
  [ -n "${UUID:-}" ] && curl -s -X DELETE "$B/api/config/delete-user/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" > /dev/null 2>&1
}
trap cleanup EXIT

# 1. MAIN addon subtitles resolution
MAIN=$(curl -s -D - -o /dev/null -m 60 "$B/stremio/$UUID/subtitles/movie/tt1375666.json" 2>/dev/null)
MAIN_HDR=$(printf '%s' "$MAIN" | rg -i "^x-phoenix-subs-debug:" | head -1 | tr -d '\r')
echo "  main header: $MAIN_HDR"
ck "main addon: keys resolved (keys>=2)" "$(has "$MAIN_HDR" 'keys=[2-4]')"
ck "main addon: primary=2 secondary=2" "$(has "$MAIN_HDR" 'primary=2')"; ck "  secondary" "$(has "$MAIN_HDR" 'secondary=2')"
ck "main addon: dual=1" "$(has "$MAIN_HDR" 'dual=1')"

# 2. Config-VERSION addon: register a version with ITS OWN dual settings
VID="v$(date +%s)$(printf 'r14ab')"
VCFG='{"sub_langs_primary":"en","sub_langs_secondary":"ar,ko","sub_dual":"on","subsource_api_key":"testkey_r14_dual_probe","subdl_api_key":"testkey_r14_dual_probe","cinewave":"on","max_timeout":"15","sync_id":"'"$VID"'"}'
LIB=$(curl -s -X PUT "$B/api/config/library/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\",\"local_versions\":[{\"id\":\"$VID\",\"label\":\"R14 Dual Ver\",\"createdAt\":\"2026-10-16T08:00:00.000Z\",\"config\":$VCFG}],\"activated_version_id\":null}")
ck "version registered via library PUT" "$(has "$LIB" '"success":true')"

VER=$(curl -s -D - -o /dev/null -m 60 "$B/stremio/$UUID-$VID/subtitles/movie/tt1375666.json" 2>/dev/null)
VER_HDR=$(printf '%s' "$VER" | rg -i "^x-phoenix-subs-debug:" | head -1 | tr -d '\r')
echo "  version header: $VER_HDR"
ck "version addon: keys resolved (keys>=2)" "$(has "$VER_HDR" 'keys=[2-4]')"
ck "version addon: primary=1 (its OWN setting)" "$(has "$VER_HDR" 'primary=1')"
ck "version addon: secondary=2 (its OWN setting)" "$(has "$VER_HDR" 'secondary=2')"
ck "version addon: dual=1" "$(has "$VER_HDR" 'dual=1')"

# 3. Version addon with subtitles NOT configured → inherit the account's
#    (pre-subtitle-era snapshot inheritance, r5 contract)
VID2="v$(date +%s)$(printf 'r14cd')"
LIB2=$(curl -s -X PUT "$B/api/config/library/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\",\"local_versions\":[{\"id\":\"$VID2\",\"label\":\"R14 Plain Ver\",\"createdAt\":\"2026-10-16T08:01:00.000Z\",\"config\":{\"cinewave\":\"on\",\"max_timeout\":\"15\",\"sync_id\":\"$VID2\"}}],\"activated_version_id\":null}")
ck "plain version registered" "$(has "$LIB2" '"success":true')"
VER2=$(curl -s -D - -o /dev/null -m 60 "$B/stremio/$UUID-$VID2/subtitles/movie/tt1375666.json" 2>/dev/null)
VER2_HDR=$(printf '%s' "$VER2" | rg -i "^x-phoenix-subs-debug:" | head -1 | tr -d '\r')
echo "  plain-version header: $VER2_HDR"
ck "plain version INHERITS account dual settings (keys>=2, dual=1)" "$(has "$VER2_HDR" 'keys=[2-4]' && has "$VER2_HDR" 'dual=1')"

echo
echo "=== $PASS pass / $FAIL fail"
