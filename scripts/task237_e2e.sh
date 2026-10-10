#!/usr/bin/env bash
# Task 237 e2e — Import/Export + Danger Zone server contracts (local, no DB).
# Covers: bundle plumbing, the /api/proxy-config SSRF guard matrix, the
# delete-user route's pre-DB validation and the no-DB 503 degradation.
set -u
BASE="${BASE:-http://localhost:7161}"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $2"; fi; }
code() { curl -s -o /dev/null -w "%{http_code}" "$@" --max-time 20; }

# 0) health + bundle plumbing
[ "$(curl -s "$BASE/health" --max-time 15 | grep -o '"version":"[^"]*"' | cut -d'"' -f4)" = "1.8.3" ]; t $? "local boot serves 1.8.3"
html=$(curl -s "$BASE/configure" --max-time 15)
V=$(printf '%s' "$html" | grep -o 'configure.js?v=[0-9]*' | head -1 | cut -d= -f2)
[ -n "$V" ]; t $? "html references a versioned bundle (v=$V)"
js=$(curl -s "$BASE/public/configure.js?v=$V" --max-time 15)
echo "$js" | grep -q "exportConfigurationFile"; t $? "bundle carries the export machinery"
echo "$js" | grep -q "importConfigurationFromUrl"; t $? "bundle carries the URL import"
echo "$js" | grep -q '"Danger Zone"'; t $? "bundle carries the Danger Zone"
echo "$js" | grep -q "confirmDeleteAccountFinal"; t $? "bundle carries the delete flow"
echo "$js" | grep -q '"Import & Export"'; t $? "bundle carries the Import & Export section"

# 1) /api/proxy-config — SSRF guard matrix (every private class refused)
[ "$(code "$BASE/api/proxy-config")" = "400" ]; t $? "proxy: missing url → 400"
[ "$(code "$BASE/api/proxy-config?url=ftp://example.com/x.json")" = "400" ]; t $? "proxy: non-http(s) scheme → 400"
[ "$(code "$BASE/api/proxy-config?url=http://localhost:7161/health")" = "400" ]; t $? "proxy: localhost refused"
[ "$(code "$BASE/api/proxy-config?url=http://127.0.0.1:7161/health")" = "400" ]; t $? "proxy: loopback refused"
[ "$(code "$BASE/api/proxy-config?url=http://10.1.2.3/x")" = "400" ]; t $? "proxy: RFC1918 10/8 refused"
[ "$(code "$BASE/api/proxy-config?url=http://192.168.1.1/x")" = "400" ]; t $? "proxy: RFC1918 192.168 refused"
[ "$(code "$BASE/api/proxy-config?url=http://172.16.0.9/x")" = "400" ]; t $? "proxy: RFC1918 172.16 refused"
[ "$(code "$BASE/api/proxy-config?url=http://169.254.169.254/latest/meta-data")" = "400" ]; t $? "proxy: cloud metadata IP refused"
[ "$(code "$BASE/api/proxy-config?url=http://[::1]/x")" = "400" ]; t $? "proxy: IPv6 loopback refused"
[ "$(code "$BASE/api/proxy-config?url=http://169.254.169.254:80/latest/meta-data")" = "400" ]; t $? "proxy: metadata with port refused"
[ "$(code "$BASE/api/proxy-config?url=http://this-host-does-not-exist-237.invalid/x.json")" = "502" ]; t $? "proxy: unresolvable host → honest 502"

# 2) delete-user route — pre-DB validation order + no-DB degradation
[ "$(code -X DELETE "$BASE/api/config/delete-user/not-a-uuid" -H 'Content-Type: application/json' -d '{}')" = "400" ]; t $? "delete: malformed uuid → 400"
[ "$(code -X DELETE "$BASE/api/config/delete-user/2371a111-2222-4333-8444-5555666677aa" -H 'Content-Type: application/json' -d '{}')" = "400" ]; t $? "delete: missing password → 400"
[ "$(code -X DELETE "$BASE/api/config/delete-user/2371a111-2222-4333-8444-5555666677aa" -H 'Content-Type: application/json' -d '{"password":"x"}')" = "503" ]; t $? "delete: no database → honest 503 (degradation, never a crash)"

echo "task237_e2e: $pass pass / $fail fail"
exit $([ "$fail" = "0" ] && echo 0 || echo 1)
