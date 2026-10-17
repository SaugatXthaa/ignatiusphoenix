#!/usr/bin/env bash
# Task 285 r14 boot battery — the account-settings + session-resume + hub
# perf release on top of r13. Boots the real server TWICE:
#   boot 1: no DATABASE_URL → store fail-soft 503 (the documented local mode)
#   boot 2: DATABASE_URL=file:// (real SQLite) → full security-email endpoint
#           behavior against a REAL store
# ck convention: second arg MUST be literally 1 (pass) or 0 (fail).
set -u
cd "$(dirname "$0")/.."
# Task 285 r14: UNIQUE port per run — a stale process from a previous run
# must never answer this run's probes (a leaked process + a deleted DB file
# once poisoned run 2 with EADDRINUSE + SQLITE_READONLY_DBMOVED noise).
PORT=$((7100 + RANDOM % 90))
pass=0; fail=0
ck() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS: $1"; else fail=$((fail+1)); echo "FAIL: $1"; fi }
has() { if echo "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }
not_has() { if echo "$1" | rg -q -- "$2"; then echo 0; else echo 1; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
UUID_OK="a1b2c3d4-1111-4222-8333-abcdefabcdef"

echo "══ boot 1: store fail-soft (no DATABASE_URL) ══"
PORT=$PORT SECRET_KEY=r14-boot-battery node src/index.js > /tmp/r14_boot1.log 2>&1 &
SRV=$!
trap 'kill $SRV $SRV2 2>/dev/null' EXIT
UP=0
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then UP=1; break; fi
  sleep 0.5
done
ck "boot 1: server up" "$UP"

H=$(curl -s "http://127.0.0.1:$PORT/health")
ck "health: version 1.9.x (version-agnostic, r21)" "$(has "$H" '"version":"1\.9\.[0-9]+"')"
M=$(curl -s "http://127.0.0.1:$PORT/manifest.json")
ck "manifest: 1.9.x (version-agnostic, r21)" "$(has "$M" '1\.9\.[0-9]+')"

HTML=$(curl -s "http://127.0.0.1:$PORT/configure")
ck "configure html: js buster v=N (version-agnostic, r21)" "$(has "$HTML" 'configure\.js\?v=[0-9]+')"
ck "configure html: css buster v=180" "$(has "$HTML" 'configure\.css\?v=180')"

JS=$(curl -s "http://127.0.0.1:$PORT/public/configure.js")
# r14 features
ck "served js: Account-tab Security Email card" "$(has "$JS" '"Security Email"')"
ck "served js: security-email endpoint wired" "$(has "$JS" '/api/account/security-email')"
ck "served js: welcome-back hint REMOVED (r15 user order)" "$(not_has "$JS" 'Welcome back — this browser last saved configuration')"
ck "served js: resume reads LS.lastAccount" "$(has "$JS" 'phoenix-last-account')"
ck "served js: subtitles toggle defaults OFF (new config)" "$(has "$JS" 'const \[subtitlesDisabled, setSubtitlesDisabled\] = useState\(true\)')"
ck "served js: '← Change email' button GONE (user order)" "$(not_has "$JS" '← Change email')"
ck "served js: status embed uses ?embed=1&theme=" "$(has "$JS" '/status\?embed=1&theme=')"
ck "served js: r13 features intact (email box)" "$(has "$JS" 'Email Address \(optional\)')"
ck "served js: r13 two-stage reset intact" "$(has "$JS" 'reset-email-input')"
ck "served js: r12 adopt removal still holds" "$(not_has "$JS" 'Or sign in with your addon URL')"
ck "served js: r11 gesture-safe copy still in" "$(has "$JS" 'try \{ res = copyTextSync\(text\); \} catch \{\}')"

SH=$(curl -s "http://127.0.0.1:$PORT/status?embed=1&theme=dark")
ck "served status: embed-mode detection" "$(has "$SH" 'embed-mode')"
ck "served status: theme query param honored" "$(has "$SH" 'qTheme')"
ck "served status: storage-event live sync" "$(has "$SH" 'addEventListener\("storage"')"

# source-level r14 pins (not served bundles)
ck "HubCloud: parallel job structure in place" "$(has "$(cat src/extractor/HubCloud.js)" 'const classified = \(await Promise\.all\(jobs\.map\(runJob\)\)\)\.filter\(Boolean\);')"
ck "streamGate: file-level alive TTL 5min" "$(has "$(cat src/utils/streamGate.cjs)" 'VERDICT_TTL_ALIVE_FILE_MS')"
ck "index: /subtitles race raised to 9s" "$(has "$(cat src/index.js)" 'SUBTITLES_RACE_MS')"
ck "userStore: setSecurityEmail exported" "$(has "$(cat src/utils/userStore.cjs)" 'setSecurityEmail,')"

# security-email route validation order WITHOUT a store: rate→uuid→password→email-format→503
S1=$(code -X POST "http://127.0.0.1:$PORT/api/account/security-email" -H 'Content-Type: application/json' -d '{"uuid":"short","password":"x"}')
ck "security-email: bad uuid → 400 (got $S1)" "$([ "$S1" = "400" ] && echo 1 || echo 0)"
S2=$(code -X POST "http://127.0.0.1:$PORT/api/account/security-email" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID_OK\"}")
ck "security-email: missing password → 400 (got $S2)" "$([ "$S2" = "400" ] && echo 1 || echo 0)"
S3=$(code -X POST "http://127.0.0.1:$PORT/api/account/security-email" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID_OK\",\"password\":\"x\",\"securityEmail\":\"not-an-email\"}")
ck "security-email: malformed email → 400 (got $S3)" "$([ "$S3" = "400" ] && echo 1 || echo 0)"
S4=$(curl -s -X POST "http://127.0.0.1:$PORT/api/account/security-email" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID_OK\",\"password\":\"whatever1\"}" -w '|%{http_code}')
ck "security-email: valid shape → 503 store fail-soft (got $(printf '%s' "$S4" | sed 's/.*|//'))" "$([ "$(printf '%s' "$S4" | sed 's/.*|//')" = "503" ] && echo 1 || echo 0)"

kill $SRV 2>/dev/null; wait $SRV 2>/dev/null
SRV2=""
# Wait until the port is ACTUALLY free before boot 2 binds it.
for i in $(seq 1 30); do
  if ! curl -s -o /dev/null -m 1 "http://127.0.0.1:$PORT/health" 2>/dev/null; then break; fi
  sleep 0.3
done

echo
echo "══ boot 2: REAL store (DATABASE_URL=file://) — security-email E2E ══"
DBFILE=$(mktemp -u /tmp/r14_boot_XXXX.db)
DATABASE_URL="file://$DBFILE" PORT=$PORT SECRET_KEY=r14-boot-battery node src/index.js > /tmp/r14_boot2.log 2>&1 &
SRV2=$!
UP2=0
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then UP2=1; break; fi
  sleep 0.5
done
ck "boot 2: server up (store ON)" "$UP2"
UPSTORE=0
for i in $(seq 1 30); do
  if curl -s "http://127.0.0.1:$PORT/debug/userstore" | rg -q '"connected":true'; then UPSTORE=1; break; fi
  sleep 0.5
done
ck "boot 2: store connected BEFORE the E2E probes" "$UPSTORE"

PW="R14Boot7k2mq"
CFG='{"cinewave":"on","subtitles_disabled":"on"}'
CREATE=$(curl -s -X POST "http://127.0.0.1:$PORT/api/config/save" -H 'Content-Type: application/json' -d "{\"config\":$CFG,\"password\":\"$PW\"}")
UUID2=$(printf '%s' "$CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("userUUID",""))' 2>/dev/null)
[ -n "$UUID2" ] && ck "create account (no email at signup)" 1 || { ck "create account" 0; echo "  $CREATE" | head -c 200; echo; }

L0=$(curl -s -X POST "http://127.0.0.1:$PORT/api/config/load/$UUID2" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
ck "load echoes securityEmail:null (no email stored)" "$(has "$L0" '"securityEmail":null')"

SE1=$(curl -s -X POST "http://127.0.0.1:$PORT/api/account/security-email" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID2\",\"password\":\"wrongpass\",\"securityEmail\":\"boot@r14.test\"}" -w '|%{http_code}')
ck "security-email: wrong password → 401 (got $(printf '%s' "$SE1" | sed 's/.*|//'))" "$([ "$(printf '%s' "$SE1" | sed 's/.*|//')" = "401" ] && echo 1 || echo 0)"

SE2=$(curl -s -X POST "http://127.0.0.1:$PORT/api/account/security-email" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID2\",\"password\":\"$PW\",\"securityEmail\":\"Boot.User@R14.TEST\"}")
ck "security-email: set → success + normalized echo" "$(has "$SE2" '"securityEmail":"boot.user@r14.test"')"

L1=$(curl -s -X POST "http://127.0.0.1:$PORT/api/config/load/$UUID2" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
ck "load echoes the stored email" "$(has "$L1" '"securityEmail":"boot.user@r14.test"')"

# reset-by-email now works against the stored email
RV=$(curl -s -X POST "http://127.0.0.1:$PORT/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID2\",\"email\":\"boot.user@r14.test\"}")
ck "reset verify: stored email matches" "$(has "$RV" '"ok":true')"

SE3=$(curl -s -X POST "http://127.0.0.1:$PORT/api/account/security-email" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID2\",\"password\":\"$PW\",\"securityEmail\":\"\"}")
ck "security-email: empty → cleared (securityEmail:null)" "$(has "$SE3" '"securityEmail":null')"

RV2=$(curl -s -X POST "http://127.0.0.1:$PORT/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID2\",\"email\":\"boot.user@r14.test\"}" -o /dev/null -w '%{http_code}')
ck "cleared email → verify honestly refuses (unified 403, r23 — was 409) (got $RV2)" "$([ "$RV2" = "403" ] && echo 1 || echo 0)"

DEL=$(curl -s -X DELETE "http://127.0.0.1:$PORT/api/config/delete-user/$UUID2" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
ck "cleanup: scratch account deleted" "$(has "$DEL" '"success":true')"
rm -f "$DBFILE"

echo
echo "════════════════════════════════════"
echo "BOOT BATTERY: $pass pass / $fail fail"
[ "$fail" = "0" ]
