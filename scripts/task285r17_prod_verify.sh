#!/usr/bin/env bash
# Task 285 r17 PROD verify — https://ignatiusphoenix-r82q.onrender.com
# The user's img_5173 report: "Only English as i selected on primary and i
# have selected korean as secondary but secondary subtitles are not showing
# no matter what, and dual subtitles are also not showing."
# r17 fix: keyless granite layer in the subtitle engine — this battery proves
# a ZERO-KEY install on PROD now resolves secondary-language singles + dual
# pairs through the REAL Turso-backed account + install-URL path.
# Sections:
#   A. deployment identity (1.9.51, busters v=227/179 unchanged — server-only)
#   B. keyless subtitle E2E (scratch account: en primary + ko secondary +
#      dual on, NO provider keys → /subtitles must answer Korean singles +
#      a Dual (ENG+KOR) track; materialize both → clean VTT)
#   C. /stream cards carry the same tracks through the install URL
#   Self-cleaning: the scratch account is deleted at the end.
set -u
B="https://ignatiusphoenix-r82q.onrender.com"
PASS=0; FAIL=0
ck() { if [ "$2" = "1" ]; then PASS=$((PASS+1)); echo "PASS: $1"; else FAIL=$((FAIL+1)); echo "FAIL: $1"; fi }
has() { if printf '%s' "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }

echo "══ A. deployment identity ══"
ST=$(curl -s -m 30 "$B/api/status")
ck "api/status: version 1.9.51" "$(has "$ST" '"version":"1.9.51"')"
HTML=$(curl -s -m 30 "$B/configure")
ck "html: js buster v=227 (server-only release)" "$(has "$HTML" 'configure\.js\?v=227')"
ck "html: css buster v=180" "$(has "$HTML" 'configure\.css\?v=180')"

echo "══ B. keyless subtitle E2E (real Turso account, zero keys) ══"
PW="R17Prod7k4nq2"
CFG='{"cinewave":"on","sub_langs_primary":"en","sub_langs_secondary":"ko","sub_dual":"on"}'
CREATE=$(curl -s -X POST "$B/api/config/save" -H 'Content-Type: application/json' -d "{\"config\":$CFG,\"password\":\"$PW\"}")
UUID=$(printf '%s' "$CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("userUUID",""))' 2>/dev/null)
[ -n "$UUID" ] && ck "scratch account created (uuid ${UUID:0:8}…)" 1 || { ck "scratch account created" 0; echo "$CREATE" | head -c 300; echo; exit 1; }
cleanup() {
  [ -n "${UUID:-}" ] && curl -s -X DELETE "$B/api/config/delete-user/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" > /dev/null 2>&1
  true
}
trap cleanup EXIT
SV=$(printf '%s' "$CREATE" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("subtitleState",{}).get("secondary") or d.get("subtitleState",{}).get("secondaryLangs") or "")' 2>/dev/null)
ck "save echoes subtitleState secondary" "$([ -n "$SV" ] && echo 1 || echo 0)"

SUBS=""
SUBS_DEBUG=""
OK_TRACKS=0
for i in 1 2 3 4 5; do
  SUBS=$(curl -s -m 40 -D /tmp/r17_subs_h.txt "$B/stremio/$UUID/subtitles/movie/tt1375666.json")
  SUBS_DEBUG=$(grep -i 'x-phoenix-subs-debug' /tmp/r17_subs_h.txt | sed 's/^[Xx]-[Pp]hoenix-[Ss]ubs-[Dd]ebug: //' | tr -d '\r')
  if printf '%s' "$SUBS" | rg -q '"lang":"ko"' && printf '%s' "$SUBS" | rg -q 'Dual \(ENG\+KOR\)'; then OK_TRACKS=1; break; fi
  sleep 3
done
ck "debug header keys=0 (zero-key install)" "$([ "$(printf '%s' "$SUBS_DEBUG" | rg -o 'keys=[0-9]+' | head -1)" = "keys=0" ] && echo 1 || echo 0)"
ck "debug header raceTimeout=0" "$([ "$(printf '%s' "$SUBS_DEBUG" | rg -o 'raceTimeout=[0-9]+' | head -1)" = "raceTimeout=0" ] && echo 1 || echo 0)"
ck "debug header dualTracks>=1" "$(printf '%s' "$SUBS_DEBUG" | rg -q 'dualTracks=[1-9]' && echo 1 || echo 0)"
ck "Korean SINGLE track in picker payload" "$(printf '%s' "$SUBS" | rg -q '"lang":"ko"' && echo 1 || echo 0)"
ck "Dual (ENG+KOR) track in picker payload (repo label format)" "$(printf '%s' "$SUBS" | rg -q 'Dual \(ENG\+KOR\) - English \+ Korean' && echo 1 || echo 0)"
ck "English singles still ship" "$(printf '%s' "$SUBS" | rg -q '"lang":"en"' && echo 1 || echo 0)"
echo "    (subs debug: $SUBS_DEBUG)"

KO_URL=$(printf '%s' "$SUBS" | python3 -c 'import json,sys; d=json.load(sys.stdin); t=[s for s in d.get("subtitles",[]) if s.get("lang")=="ko"]; print(t[0]["url"] if t else "")' 2>/dev/null)
DUAL_URL=$(printf '%s' "$SUBS" | python3 -c 'import json,sys; d=json.load(sys.stdin); t=[s for s in d.get("subtitles",[]) if "+" in str(s.get("lang",""))]; print(t[0]["url"] if t else "")' 2>/dev/null)
[ -n "$KO_URL" ] && ck "ko track url present" 1 || ck "ko track url present" 0
if [ -n "$KO_URL" ]; then
  KOV=$(curl -s -m 60 -w '|%{http_code}' "$KO_URL")
  KO_BODY="${KOV%|*}"; KO_CODE="${KOV##*|}"
  ck "Korean single materializes 200 (got $KO_CODE)" "$([ "$KO_CODE" = "200" ] && echo 1 || echo 0)"
  ck "Korean body is WEBVTT" "$(has "$KO_BODY" '^WEBVTT')"
  ck "Korean body has real cues (>=50)" "$([ "$(printf '%s' "$KO_BODY" | grep -c ' --> ')" -ge 50 ] && echo 1 || echo 0)"
  ck "Korean body ZERO hoofoot ad-spam" "$([ "$(printf '%s' "$KO_BODY" | grep -c hoofoot)" = "0" ] && echo 1 || echo 0)"
  ck "Korean body ZERO nbsp padding" "$([ "$(printf '%s' "$KO_BODY" | grep -c '&nbsp;')" = "0" ] && echo 1 || echo 0)"
else
  for c in "Korean single materializes 200" "Korean body is WEBVTT" "Korean body has real cues (>=50)" "Korean body ZERO hoofoot ad-spam" "Korean body ZERO nbsp padding"; do ck "$c" 0; done
fi
if [ -n "$DUAL_URL" ]; then
  # The dual materialization downloads BOTH sides (retry-absorbed by alts +
  # the 12s route race) — a cold 0.1-CPU instance can exceed the window once;
  # a real player simply re-requests. Retry ≤3 before declaring failure.
  DV=""
  for i in 1 2 3; do
    DV=$(curl -s -m 90 -w '|%{http_code}' "$DUAL_URL")
    [ "${DV##*|}" = "200" ] && break
    sleep 3
  done
  DV_BODY="${DV%|*}"; DV_CODE="${DV##*|}"
  ck "Dual track materializes 200 (got $DV_CODE)" "$([ "$DV_CODE" = "200" ] && echo 1 || echo 0)"
  ck "Dual body is WEBVTT" "$(has "$DV_BODY" '^WEBVTT')"
  ck "Dual body has bold primary lines" "$(has "$DV_BODY" '<b>')"
  ck "Dual body has Korean secondary lines" "$(printf '%s' "$DV_BODY" | rg -q '[가-힣]' && echo 1 || echo 0)"
  ck "Dual body ZERO hoofoot ad-spam" "$([ "$(printf '%s' "$DV_BODY" | grep -c hoofoot)" = "0" ] && echo 1 || echo 0)"
else
  for c in "Dual track materializes 200" "Dual body is WEBVTT" "Dual body has bold primary lines" "Dual body has Korean secondary lines" "Dual body ZERO hoofoot ad-spam"; do ck "$c" 0; done
fi

echo "══ C. /stream cards carry the tracks (install URL) ══"
STREAM=$(curl -s -m 120 "$B/stremio/$UUID/stream/movie/tt1375666.json")
ck "stream answered cards" "$(printf '%s' "$STREAM" | rg -q '"streams":\[' && echo 1 || echo 0)"
ck "stream cards carry subtitle arrays" "$(printf '%s' "$STREAM" | rg -q '"subtitles":\[' && echo 1 || echo 0)"
ck "stream cards carry the Korean track" "$(printf '%s' "$STREAM" | rg -q 'Korean \(granite\)' && echo 1 || echo 0)"
ck "stream cards carry the Dual (ENG+KOR) track" "$(printf '%s' "$STREAM" | rg -q 'Dual \(ENG\+KOR\)' && echo 1 || echo 0)"

echo "══ D. cleanup ══"
DEL=$(curl -s -X DELETE "$B/api/config/delete-user/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" -w '|%{http_code}')
DEL_CODE=$(printf '%s' "$DEL" | sed 's/.*|//')
ck "scratch account deleted (got $DEL_CODE)" "$([ "$DEL_CODE" = "200" ] || [ "$DEL_CODE" = "404" ] && echo 1 || echo 0)"
UUID=""
trap - EXIT

echo
echo "════════════════════════════════════"
echo "r17 PROD VERIFY: $PASS pass / $FAIL fail"
[ "$FAIL" = "0" ] || exit 1
