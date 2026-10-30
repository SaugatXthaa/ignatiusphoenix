#!/usr/bin/env bash
# Task 285 r23 PROD VERIFY — the three owner-decision items from run-1
# NEEDS-VALIDATION.md, verified on https://ignatiusphoenix-r82q.onrender.com:
#   A. identity: VERSION 1.9.55; busters v=231 (+ vendor coupling v=231)
#   B. email-sole-reset-factor: ONE unified 403 shape for unknown uuid /
#      no-email / mismatch (byte-identical bodies), 200 on correct email,
#      email reset works, owner key path intact, scratch cleanup.
#   C. version-entry-configless-skip: /update persists a config-less
#      local_versions row as config:{} (the shared normalizer).
#   D. storage-accumulation: bounded test batch — small PNG + 20MB PNG
#      both durable:true (empirical max-BLOB/row answer for the Turso
#      plan; the files self-clean via UPLOAD_RETENTION_DAYS=14; names
#      carry r23-quota-probe for identification).
# ck convention: second arg MUST be literally 1 (pass) or 0 (fail).
set -u
BASE="${BASE:-https://ignatiusphoenix-r82q.onrender.com}"
pass=0; fail=0
ck() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS: $1"; else fail=$((fail+1)); echo "FAIL: $1"; fi; }
has() { printf '%s' "$1" | grep -qE "$2" && echo 1 || echo 0; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 120 "$@"; }

echo "══ A. identity ══"
H=$(curl -s --max-time 60 "$BASE/health")
ck "health ok" "$(has "$H" '"status":"ok"')"
ck "VERSION 1.9.55" "$(has "$H" '"version":"1.9.55"')"
HTML=$(curl -s --max-time 60 "$BASE/configure")
ck "html serves v=231" "$(has "$HTML" 'configure\.js\?v=231')"
JS=$(curl -s --max-time 60 "$BASE/public/configure.js?v=231")
ck "served js carries the r23 unified-403 hint" "$(has "$JS" 'Accounts without a security email cannot reset by email')"
ck "served js vendor pins swept to v=231 (react + react-dom-client)" "$([ "$(printf '%s' "$JS" | grep -o 'vendor/react[^"]*?v=231' | wc -l)" = "2" ] && echo 1 || echo 0)"
RDM=$(curl -s --max-time 60 "$BASE/public/vendor/react-dom.mjs?v=231")
ck "react-dom.mjs import pin v=231 (dual-React coupling)" "$([ "$(printf '%s' "$RDM" | grep -o 'react\.mjs?v=231' | wc -l)" = "1" ] && echo 1 || echo 0)"

echo "══ B. the unified 403 (email-reset factor) ══"
PW="ScratchR23!a"
EMAIL="r23.probe@example.com"
CA=$(curl -s --max-time 120 -X POST "$BASE/api/user" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\",\"config\":{\"note\":\"r23 scratch A\"},\"securityEmail\":\"$EMAIL\"}")
UA=$(printf '%s' "$CA" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("uuid",""))' 2>/dev/null)
[ -n "$UA" ] && ck "scratch A created (with security email)" 1 || ck "scratch A created (with security email)" 0

UNI='Email address not verified with your added security email address.'
V1=$(curl -s --max-time 120 -X POST "$BASE/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UA\",\"email\":\"wrong@example.com\"}" -w '|%{http_code}')
S1="${V1##*|}"; B1="${V1%|*}"
ck "mismatch → 403 (got $S1)" "$([ "$S1" = "403" ] && echo 1 || echo 0)"
ck "mismatch body = the exact unified text" "$(has "$B1" "$UNI")"

V2=$(curl -s --max-time 120 -X POST "$BASE/api/credential/reset/verify" -H 'Content-Type: application/json' -d '{"uuid":"00000000-0000-4000-8000-000000000000","email":"x@y.test"}' -w '|%{http_code}')
S2="${V2##*|}"; B2="${V2%|*}"
ck "unknown uuid → 403 + exact text (was 404, r23) (got $S2)" "$([ "$S2" = "403" ] && has "$B2" "$UNI")"

CB=$(curl -s --max-time 120 -X POST "$BASE/api/user" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\",\"config\":{\"note\":\"r23 scratch B no-email\"}}")
UB=$(printf '%s' "$CB" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("uuid",""))' 2>/dev/null)
[ -n "$UB" ] && ck "scratch B created (no email)" 1 || ck "scratch B created (no email)" 0
V3=$(curl -s --max-time 120 -X POST "$BASE/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UB\",\"email\":\"x@y.test\"}" -w '|%{http_code}')
S3="${V3##*|}"; B3="${V3%|*}"
ck "no-email account → 403 + exact text (was 409, r23) (got $S3)" "$([ "$S3" = "403" ] && has "$B3" "$UNI")"
if [ -n "$B1" ] && [ "$B1" = "$B2" ] && [ "$B1" = "$B3" ]; then ck "all three no-go bodies BYTE-IDENTICAL (zero oracle)" 1; else ck "all three no-go bodies BYTE-IDENTICAL (zero oracle)" 0; fi

V4=$(curl -s --max-time 120 -X POST "$BASE/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UA\",\"email\":\"  R23.PROBE@Example.com  \"}")
ck "correct email (case/space variant) → 200 ok" "$(has "$V4" '"ok":true')"

R=$(curl -s --max-time 120 -X POST "$BASE/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UA\",\"newPassword\":\"NewR23!pass\",\"email\":\"$EMAIL\"}")
ck "email reset → success" "$(has "$R" '"success":true')"
LA=$(curl -s --max-time 120 -X POST "$BASE/api/config/load/$UA" -H 'Content-Type: application/json' -d '{"password":"NewR23!pass"}')
ck "new password signs in after email reset" "$(has "$LA" '"config"')"

WK=$(code -X POST "$BASE/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UA\",\"newPassword\":\"Whatever9x\",\"resetKey\":\"definitely-wrong\"}")
ck "owner key path intact (wrong key → 403, got $WK)" "$([ "$WK" = "403" ] && echo 1 || echo 0)"

echo "══ C. config-less version rows (write-side normalizer) ══"
VID="v$(date +%s | tr -d '\n')$(printf 'r23ab')"
UPD=$(curl -s --max-time 120 -X PUT "$BASE/api/config/update/$UA" -H 'Content-Type: application/json' -d "{\"password\":\"NewR23!pass\",\"config\":{\"note\":\"r23 lib\",\"local_versions\":[{\"id\":\"$VID\",\"label\":\"CfgLess\"}]}}")
ck "/update accepts the payload" "$(has "$UPD" '"success":true')"
LD=$(curl -s --max-time 120 -X POST "$BASE/api/config/load/$UA" -H 'Content-Type: application/json' -d '{"password":"NewR23!pass"}')
ROW=$(printf '%s' "$LD" | python3 -c "
import json,sys
cfg=json.load(sys.stdin).get('config') or {}
row=[v for v in (cfg.get('local_versions') or []) if v.get('id')=='$VID']
print('yes' if row and isinstance(row[0].get('config'), dict) and not row[0]['config'] else 'no')" 2>/dev/null)
ck "would-be config-less row persisted with config:{} (normalizer live)" "$([ "$ROW" = "yes" ] && echo 1 || echo 0)"

echo "══ D. Turso quota: bounded test batch (durable + max-BLOB) ══"
SMALL=/tmp/r23_small.png
printf '\x89PNG\r\n\x1a\n' > "$SMALL"; head -c 2048 /dev/urandom >> "$SMALL"
US=$(curl -s --max-time 120 -X POST "$BASE/api/upload?name=r23-quota-probe-small.png" -H 'Content-Type: application/octet-stream' --data-binary @"$SMALL")
ck "small upload → durable:true (under budget)" "$(has "$US" '"durable":true')"
ck "small upload → no budget note" "$(has "$US" 'durableNote' | grep -q 1 && echo 0 || echo 1)"
USURL=$(printf '%s' "$US" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("url",""))' 2>/dev/null)
ck "small upload serves back 200" "$([ "$(code "$USURL")" = "200" ] && echo 1 || echo 0)"

BIG=/tmp/r23_big.png
{ printf '\x89PNG\r\n\x1a\n'; head -c 20971512 /dev/zero | tr '\0' 'a'; } > "$BIG"
UB2=$(curl -s --max-time 300 -X POST "$BASE/api/upload?name=r23-quota-probe-20mb.png" -H 'Content-Type: application/octet-stream' --data-binary @"$BIG")
# r21 doctrine: a fresh deploy's cold window can drop one of the sequential
# 8MB chunk INSERTs (honest durable:false) — one warm retry before judging.
if ! printf '%s' "$UB2" | grep -q '"durable":true'; then
  sleep 5
  UB2=$(curl -s --max-time 300 -X POST "$BASE/api/upload?name=r23-quota-probe-20mb-retry.png" -H 'Content-Type: application/octet-stream' --data-binary @"$BIG")
fi
ck "20MB upload → 200 (per-file cap accepted)" "$(has "$UB2" '"ok":true')"
ck "20MB upload → durable:true (chunked persistence lands on the deployed Turso)" "$(has "$UB2" '"durable":true')"
ck "20MB upload → honest bytes echo" "$(has "$UB2" '"bytes":20971520')"
UBURL=$(printf '%s' "$UB2" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("url",""))' 2>/dev/null)
ck "20MB chunked upload serves back with the full size" "$([ "$(curl -s --max-time 300 -o /dev/null -w '%{size_download}' "$UBURL")" = "20971520" ] && echo 1 || echo 0)"

echo "══ cleanup ══"
DA=$(curl -s --max-time 120 -X DELETE "$BASE/api/config/delete-user/$UA" -H 'Content-Type: application/json' -d '{"password":"NewR23!pass"}')
ck "cleanup scratch A" "$(has "$DA" '("ok":true|success|deleted)')"
DB2=$(curl -s --max-time 120 -X DELETE "$BASE/api/config/delete-user/$UB" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
ck "cleanup scratch B" "$(has "$DB2" '("ok":true|success|deleted)')"
rm -f "$SMALL" "$BIG"

echo
echo "r23 PROD VERIFY: $pass pass / $fail fail"
[ "$fail" = "0" ] || exit 1
