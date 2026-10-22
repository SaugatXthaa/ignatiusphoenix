#!/usr/bin/env bash
# Task 285 r19 PROD VERIFY — https://ignatiusphoenix-r82q.onrender.com @ 1.9.51
# Proves: deployment identity (busters v=227, new toggle copy + P0 removal in
# the SERVED bundle, watchdog empty-root, security headers, compression),
# the NEW toggle semantics end-to-end on REAL upstreams (toggle OFF + zero
# keys STILL returns keyless tracks incl. Dual), movieblast registration,
# reset gate armed, /debug/userstore scrub, rate-limit headers, and a full
# scratch-account security-email E2E on the real Turso store (self-cleaning).
set -u
BASE="https://ignatiusphoenix-r82q.onrender.com"
P=0; F=0
ck() { if [ "$2" = "1" ]; then P=$((P+1)); echo "PASS: $1"; else F=$((F+1)); echo "FAIL: $1"; fi; }
has() { echo "$1" | grep -qF "$2"; }

echo "── A. deployment identity ──"
H=$(curl -s -m 15 "$BASE/health")
# r20: version-agnostic (r12 rule) — the pin went stale the moment 1.9.52 deployed.
ck "/health version >= 1.9.51" "$([ "$(echo "$H" | python3 -c 'import json,sys;v=str(json.load(sys.stdin).get("version",""));print(1 if tuple(int(x) for x in v.split("."))>=tuple(int(x) for x in "1.9.51".split(".")) else 0)' 2>/dev/null)" = "1" ] && echo 1 || echo 0)"

JS=$(curl -s -m 20 "$BASE/public/configure.js?v=227")
ck "served js v=227 resolves (non-empty, 200-class)" "$([ ${#JS} -gt 100000 ] && echo 1 || echo 0)"
ck "served js: P0 setResumeLogin call GONE" "$([ "$(echo "$JS" | grep -cF 'setResumeLogin(false)')" -eq 0 ] && echo 1 || echo 0)"
ck "served js: NEW toggle copy present (API-key providers on/off)" "$(has "$JS" 'API-key providers on/off' && echo 1 || echo 0)"
ck "served js: keyless note present, stale blocker gone" "$([ "$(echo "$JS" | grep -cF 'sub-keys-note')" -ge 1 ] && [ "$(echo "$JS" | grep -cF 'sub-keys-warning')" -eq 0 ] && echo 1 || echo 0)"
ck "served js: keysDisabled wiring present" "$(has "$JS" 'Built-in keyless layers are ALWAYS on' && echo 1 || echo 0)"

HTML=$(curl -s -m 15 "$BASE/public/configure.html")
# r20: buster-agnostic — any configure.js?v=<n> at or above 227.
ck "served html: buster >= v=227" "$(echo "$HTML" | python3 -c 'import sys,re; m=re.search(r"configure.js\?v=(\d+)",sys.stdin.read()); print(1 if m and int(m.group(1))>=227 else 0)' )"
ck "served html: watchdog covers empty-root crash" "$(has "$HTML" 'childElementCount === 0' && echo 1 || echo 0)"

HOMEH=$(curl -s -m 15 -D - -o /dev/null "$BASE/")
ck "security: nosniff on /" "$(echo "$HOMEH" | grep -qi 'x-content-type-options: nosniff' && echo 1 || echo 0)"
ck "security: CSP frame-ancestors on /" "$(echo "$HOMEH" | grep -qi "frame-ancestors 'self'" && echo 1 || echo 0)"
ck "security: x-powered-by GONE" "$(! echo "$HOMEH" | grep -qi 'x-powered-by' && echo 1 || echo 0)"
ck "perf: compression on the js bundle" "$(curl -s -m 20 -o /dev/null -D - -H 'Accept-Encoding: gzip' "$BASE/public/configure.js?v=227" | grep -qi 'content-encoding: gzip' && echo 1 || echo 0)"

echo "── B. NEW TOGGLE SEMANTICS on prod (real upstreams, zero keys) ──"
QON="sub_langs_primary=en&sub_langs_secondary=ko&sub_dual=on"
QOFF="${QON}&subtitles_disabled=on"
SUB_OFF=$(curl -s -m 60 "$BASE/subtitles/movie/tt1375666.json?$QOFF")
TRACKS_OFF=$(echo "$SUB_OFF" | python3 -c 'import json,sys;print(len((json.load(sys.stdin).get("subtitles") or [])))' 2>/dev/null)
ck "toggle OFF: /subtitles STILL returns keyless tracks (>=3, got $TRACKS_OFF)" "$([ "${TRACKS_OFF:-0}" -ge 3 ] && echo 1 || echo 0)"
DUAL_URL=$(echo "$SUB_OFF" | python3 -c '
import json,sys
for t in (json.load(sys.stdin).get("subtitles") or []):
    if "Dual (" in (t.get("label") or ""):
        print(t.get("url","")); break' 2>/dev/null)
ck "toggle OFF: a Dual (ENG+KOR) track is listed" "$([ -n "$DUAL_URL" ] && echo 1 || echo 0)"
if [ -n "$DUAL_URL" ]; then
  VTT=$(curl -s -m 30 --retry 2 --retry-delay 2 "$DUAL_URL")
  KOR=$(echo "$VTT" | python3 -c 'import sys;print(int(any("\uac00"<=c<="\ud7af" for c in sys.stdin.read())))' 2>/dev/null)
  ck "toggle OFF: dual materializes ${#VTT}B with Korean secondary" "$([ ${#VTT} -gt 2000 ] && [ "$KOR" = "1" ] && echo 1 || echo 0)"
else
  ck "toggle OFF: dual materializes (no dual URL)", 0
fi
DBG=$(curl -s -m 60 -D - -o /dev/null "$BASE/subtitles/movie/tt1375666.json?$QOFF" 2>/dev/null | grep -i 'x-phoenix-subs-debug' | head -1)
ck "toggle OFF: subs-debug header shows dual=1" "$(echo "$DBG" | grep -q 'dual=1' && echo 1 || echo 0)"

echo "── C. movieblast registration + debug/userstore scrub ──"
MB=$(curl -s -m 45 "$BASE/debug/source/movieblast")
ck "movieblast /debug/source answers without registration-class error" "$([ "$(echo "$MB" | python3 -c 'import json,sys;d=json.load(sys.stdin);print(int("error" not in d))' 2>/dev/null)" = "1" ] && echo 1 || echo 0)"
US=$(curl -s -m 15 "$BASE/debug/userstore")
ck "/debug/userstore: endpointHost redacted" "$([ "$(echo "$US" | python3 -c 'import json,sys;d=json.load(sys.stdin);print(int(d.get("endpointHost") in (None,"(redacted)")))' 2>/dev/null)" = "1" ] && echo 1 || echo 0)"
ck "/debug/userstore: database redacted" "$([ "$(echo "$US" | python3 -c 'import json,sys;d=json.load(sys.stdin);print(int(d.get("database") in (None,"(redacted)")))' 2>/dev/null)" = "1" ] && echo 1 || echo 0)"

echo "── D. reset gate + rate-limit headers ──"
R1=$(curl -s -m 15 -X POST "$BASE/api/credential/reset" -H 'Content-Type: application/json' -d '{"uuid":"not-a-uuid","newPassword":"xxxxxxxxxx"}' -o /dev/null -w '%{http_code}')
ck "reset gate: malformed uuid -> 400 (got $R1)" "$([ "$R1" = "400" ] && echo 1 || echo 0)"
R2=$(curl -s -m 15 -X POST "$BASE/api/credential/reset" -H 'Content-Type: application/json' -d '{"uuid":"a5ec923f-302e-4c7e-9343-c6db5c18cd1c","newPassword":"xxxxxxxxxx"}' -o /dev/null -w '%{http_code}')
# r19 note: with NO reset factor (no key, no email) the route answers the
# factor-validation 400 BEFORE the existence lookup — reaching the 404 class
# requires burning the owner key + the shared 10/15min window, so routine
# batteries assert the 400 and the r18 key battery owns the 404 proof.
ck "reset gate: unknown uuid without a factor -> factor 400 (got $R2)" "$([ "$R2" = "400" ] && echo 1 || echo 0)"
RL=$(curl -s -m 15 -D - -o /dev/null "$BASE/debug/userstore" 2>/dev/null)
ck "rate-limit machinery: draft-7 headers on the tiered /debug mount" "$(echo "$RL" | grep -qi 'ratelimit-policy' && echo 1 || echo 0)"

echo "── E. security-email E2E on the REAL store (self-cleaning scratch account) ──"
RU=$(python3 -c 'import uuid;print(uuid.uuid4())')
EMAIL="r19scratch-$(date +%s)@protonmail.com"
CREATE=$(curl -s -m 30 -X POST "$BASE/api/user" -H 'Content-Type: application/json' -d "{\"password\":\"ScratchR19!x\",\"config\":{\"subtitles_disabled\":\"on\",\"sub_langs_primary\":\"en\"},\"securityEmail\":\"$EMAIL\"}")
NEW_UUID=$(echo "$CREATE" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("uuid",""))' 2>/dev/null)
ck "scratch account created (uuid minted)" "$([ -n "$NEW_UUID" ] && echo 1 || echo 0)"
if [ -n "$NEW_UUID" ]; then
  LOAD=$(curl -s -m 30 -X POST "$BASE/api/config/load/$NEW_UUID" -H 'Content-Type: application/json' -d '{"password":"ScratchR19!x"}')
  ck "login works (v2 peppered hash verify)" "$(has "$LOAD" '"success"' && echo 1 || echo 0)"
  ck "load echoes the security email" "$(has "$LOAD" "$EMAIL" && echo 1 || echo 0)"
  ck "load echoes subtitles_disabled=on (toggle OFF saved verbatim)" "$(has "$LOAD" '"subtitles_disabled":"on"' && echo 1 || echo 0)"
  RV=$(curl -s -m 30 -X POST "$BASE/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$NEW_UUID\",\"email\":\"$EMAIL\"}" -o /dev/null -w '%{http_code}')
  ck "reset verify: correct email accepted (200, got $RV)" "$([ "$RV" = "200" ] && echo 1 || echo 0)"
  RV2=$(curl -s -m 30 -X POST "$BASE/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$NEW_UUID\",\"email\":\"wrong@example.com\"}" -o /dev/null -w '%{http_code}')
  ck "reset verify: wrong email 403'd (got $RV2)" "$([ "$RV2" = "403" ] && echo 1 || echo 0)"
  LIB=$(curl -s -m 30 -X PUT "$BASE/api/config/library/$NEW_UUID" -H 'Content-Type: application/json' -d "{\"local_versions\":[],\"baseVersion\":1,\"password\":\"ScratchR19!x\"}" -o /dev/null -w '%{http_code}')
  ck "library baseVersion guard accepts a fresh base (200, got $LIB)" "$([ "$LIB" = "200" ] && echo 1 || echo 0)"
  DEL=$(curl -s -m 30 -X DELETE "$BASE/api/config/delete-user/$NEW_UUID" -H 'Content-Type: application/json' -d '{"password":"ScratchR19!x"}')
  ck "scratch account deleted (cleanup)" "$(has "$DEL" '"success"' && echo 1 || echo 0)"
else
  for t in "login works" "load echoes email" "toggle saved verbatim" "reset verify ok" "wrong email 403" "library guard" "scratch deleted"; do ck "$t" 0; done
fi

echo "════════════════════════════════════"
echo "r19 PROD VERIFY: $P pass / $F fail  (@ $BASE, $(curl -s -m 10 "$BASE/health" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("version","?"))' 2>/dev/null))"
exit $([ "$F" = "0" ] && echo 0 || echo 1)
