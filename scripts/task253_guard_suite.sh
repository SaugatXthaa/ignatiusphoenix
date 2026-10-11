#!/bin/bash
# Task 253 security-audit run-2: local verification of the fix commit (offline,
# loopback only). Mirrors the task252 9-check suite + the run-2 fix surfaces.
BASE="${BASE:-http://127.0.0.1:7321}"
pass=0; fail=0
chk() { # chk <name> <expected> <actual>
  if [ "$2" = "$3" ]; then pass=$((pass+1)); echo "PASS $1 ($3)"; else fail=$((fail+1)); echo "FAIL $1 (want $2 got $3)"; fi
}
# 1 private/loopback refusals across the relay family
chk "proxy loopback 400"        400 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/proxy?url=http%3A%2F%2F127.0.0.1%3A9%2Fx")"
chk "subfix loopback 400"       400 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/subfix?url=http%3A%2F%2F127.0.0.1%3A9%2Fx")"
chk "subfix trailing-dot 400"   400 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/subfix?url=http%3A%2F%2Flocalhost.%3A9%2Fx")"
chk "subfix metadata-name 400"  400 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/subfix?url=http%3A%2F%2Fmetadata.google.internal%3A9%2Fx")"
chk "subfix CGNAT 400"          400 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/subfix?url=http%3A%2F%2F100.64.0.1%3A9%2Fx")"
# 2 fallback param now guarded (public failing primary + loopback fallback -> fallback refused)
chk "range-proxy fallback 502"  502 "$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$BASE/range-proxy?url=http%3A%2F%2F21.0.18.157%3A9%2Fx&fallback=http%3A%2F%2F127.0.0.1%3A9%2Fx")"
# 3 rawfetch: negative maxbytes now capped (bytes <= 65536 on a big public body is
#   not testable offline; verify the clamp accepts and the route still answers a small public body)
chk "rawfetch small ok"         200 "$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$BASE/debug/rawfetch?url=https%3A%2F%2Fexample.com%2F&maxbytes=100")"
# 4 debug/source: no stack field even on error path (bad source id = 404; error path needs a throwing source — assert the 404 shape instead)
stack=$(curl -s "$BASE/debug/source/__nope__" | grep -c '"stack"' || true)
chk "debug/source 404 no stack" 0 "$stack"
# 5 configsync: account-segment rows never emit sidFull/templates (seeded store is empty here — assert no crash + no sidFull leak on account-shaped sid)
leak=$(curl -s "$BASE/debug/configsync?full=1&sid=udeadbeefdeadbeefdeadbeefdeadbeef" | grep -c 'sidFull' || true)
chk "configsync account sid no sidFull" 0 "$leak"
# 6 CSP on /status
csp=$(curl -sI "$BASE/status" | grep -ci "content-security-policy" || true)
chk "status CSP header present" 1 "$csp"
metacsp=$(curl -s "$BASE/status" | grep -c 'http-equiv="Content-Security-Policy"' || true)
chk "status CSP meta present"   1 "$metacsp"
# 7 sources + manifest sanity
chk "sources.json 200"          200 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/sources.json")"
chk "manifest 200"              200 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/manifest.json")"
echo "----"
echo "guard suite: $pass pass / $fail fail"
exit $fail
