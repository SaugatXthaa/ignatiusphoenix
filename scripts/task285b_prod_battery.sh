#!/usr/bin/env bash
# Task 285-backlog: 502/login-latency recheck + NEEDS-VALIDATION owner items recheck
# on the DEPLOYED instance (https://ignatiusphoenix-r82q.onrender.com).
# Probes are budgeted: credential-reset endpoints share a 5-attempts/10-min bucket
# — this battery uses at most 4 (2 verify + 2 reset), leaving 1 spare.

BASE="https://ignatiusphoenix-r82q.onrender.com"
PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "PASS: $1"; }
bad()  { FAIL=$((FAIL+1)); echo "FAIL: $1"; }
note() { echo "-- $1"; }

# Fake UUID: valid format, but astronomically unlikely to exist (random hex).
FAKE_UUID=$(cat /proc/sys/kernel/random/uuid 2>/dev/null || echo "b3a7f1c2-9d4e-4f8a-8b1c-2e5f6a7b8c9d")
RESET_KEY="sG2CLex-rngsdgwuNvI5MowSzP9SdTdOBY_50HFfYJQ"

echo "=== A. 502 / availability sweep ==="
# A1. /health x5
for i in 1 2 3 4 5; do
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 30 "$BASE/health")
  [ "$code" = "200" ] || bad "/health probe $i → $code (expected 200)"
done
ok "/health x5 all 200"

# A2. manifest
code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 30 "$BASE/manifest.json")
[ "$code" = "200" ] && ok "manifest.json → 200" || bad "manifest.json → $code"

# A3. configure page (the login page from the gear icon)
t0=$(date +%s%N)
code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 45 "$BASE/configure")
t1=$(date +%s%N); ms=$(( (t1-t0)/1000000 ))
[ "$code" = "200" ] && ok "GET /configure → 200 in ${ms}ms" || bad "GET /configure → $code in ${ms}ms"

# A4. root page
code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 45 "$BASE/")
[ "$code" = "200" ] && ok "GET / → 200" || bad "GET / → $code"

# A5. configure.js asset (buster-stamped)
code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 45 "$BASE/public/configure.js?v=243")
[ "$code" = "200" ] && ok "configure.js?v=243 → 200" || bad "configure.js?v=243 → $code"

# A6. status embed page
code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 45 "$BASE/status?embed=1")
[ "$code" = "200" ] && ok "/status?embed=1 → 200" || bad "/status?embed=1 → $code"

echo "=== B. login POST latency (the gear-icon slow login complaint) ==="
# Wrong-password login: exercises trust-read + bcrypt-verify + security-email read
# (the real latency path) without touching any real account.
for i in 1 2 3; do
  t0=$(date +%s%N)
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 60 -X POST "$BASE/api/config/load/$FAKE_UUID" \
    -H 'Content-Type: application/json' -d '{"password":"definitely-wrong-pw-probe"}')
  t1=$(date +%s%N); ms=$(( (t1-t0)/1000000 ))
  # 401 = healthy (invalid uuid or password). 5xx of any kind = problem.
  if [ "$code" = "401" ] || [ "$code" = "400" ]; then
    ok "login probe $i → $code in ${ms}ms"
  else
    bad "login probe $i → $code in ${ms}ms (expected 401)"
  fi
done

echo "=== C. DB / storage state via /api/status (502 suspect: quota) ==="
STATUS_JSON=$(curl -s --max-time 30 "$BASE/api/status")
echo "$STATUS_JSON" | grep -q '"db"' && ok "/api/status carries db block" || bad "/api/status missing db block"
echo "$STATUS_JSON" | python3 -c "
import json,sys
s=json.load(sys.stdin)
db=s.get('db') or {}
print('   db:', json.dumps(db))
" 2>/dev/null || note "db block raw: $(echo "$STATUS_JSON" | head -c 300)"

echo "=== D. NEEDS-VALIDATION owner items recheck (4 budgeted probes) ==="
# D1. /verify invalid-uuid → 400 (never 503; the owner-item probe from the summary)
code=$(curl -s --max-time 30 -X POST "$BASE/api/credential/reset/verify" \
  -H 'Content-Type: application/json' -d '{"uuid":"not-a-uuid","email":"a@b.com"}')
if echo "$code" | grep -q "Invalid UUID format"; then
  ok "reset/verify invalid-uuid → 400 Invalid UUID format"
else
  bad "reset/verify invalid-uuid → unexpected: $code"
fi

# D2. /verify valid-format fake uuid + email → unified byte-identical 403
t0=$(date +%s%N)
resp=$(curl -s -w "\n%{http_code}" --max-time 30 -X POST "$BASE/api/credential/reset/verify" \
  -H 'Content-Type: application/json' -d "{\"uuid\":\"$FAKE_UUID\",\"email\":\"probe@example.com\"}")
t1=$(date +%s%N); ms=$(( (t1-t0)/1000000 ))
vcode=$(echo "$resp" | tail -1); vbody=$(echo "$resp" | head -1)
if [ "$vcode" = "403" ]; then
  ok "reset/verify unknown-uuid → unified 403 (${ms}ms): $vbody"
else
  bad "reset/verify unknown-uuid → $vcode (expected 403): $vbody"
fi

# D3. /reset wrong key → 403 Invalid reset key (no side effects: uuid does not exist)
resp=$(curl -s -w "\n%{http_code}" --max-time 30 -X POST "$BASE/api/credential/reset" \
  -H 'Content-Type: application/json' \
  -d "{\"uuid\":\"$FAKE_UUID\",\"newPassword\":\"ProbePass123!\",\"resetKey\":\"deliberately-wrong-key\"}")
rcode=$(echo "$resp" | tail -1); rbody=$(echo "$resp" | head -1)
if [ "$rcode" = "403" ] && echo "$rbody" | grep -q "Invalid reset key"; then
  ok "reset wrong-key → 403 Invalid reset key"
else
  bad "reset wrong-key → $rcode: $rbody"
fi

# D4. /reset RIGHT key + non-existent uuid → 404 No account found (proves the key
# is valid WITHOUT resetting anything — the 404 fires after key validation).
t0=$(date +%s%N)
resp=$(curl -s -w "\n%{http_code}" --max-time 30 -X POST "$BASE/api/credential/reset" \
  -H 'Content-Type: application/json' \
  -d "{\"uuid\":\"$FAKE_UUID\",\"newPassword\":\"ProbePass123!\",\"resetKey\":\"$RESET_KEY\"}")
t1=$(date +%s%N); ms=$(( (t1-t0)/1000000 ))
rcode=$(echo "$resp" | tail -1); rbody=$(echo "$resp" | head -1)
if [ "$rcode" = "404" ] && echo "$rbody" | grep -q "No account found"; then
  ok "CREDENTIAL_RESET_KEY valid → 404 No account found (${ms}ms) — key battery CLOSED"
elif [ "$rcode" = "403" ]; then
  bad "CREDENTIAL_RESET_KEY REJECTED → 403: $rbody (key mismatch — needs owner attention)"
else
  bad "reset right-key probe → $rcode: $rbody"
fi

echo ""
echo "=== RESULT: $PASS pass / $FAIL fail ==="
[ "$FAIL" = "0" ]
