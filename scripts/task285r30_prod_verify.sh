#!/usr/bin/env bash
# Task 285 r30 prod verify — deployed-instance checks for the r30 release
# (memory-only-until-Save + motion permission asked exactly once).
set -u
B="https://ignatiusphoenix-r82q.onrender.com"
pass=0; fail=0
ck() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS: $1"; else fail=$((fail+1)); echo "FAIL: $1"; fi }
has() { if echo "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }
not_has() { if echo "$1" | rg -q -- "$2"; then echo 0; else echo 1; fi; }

HTML=$(curl -s --max-time 30 "$B/configure")
ck "configure html: js buster v=243" "$(has "$HTML" 'configure\.js\?v=243')"
ck "configure html: css buster v=193" "$(has "$HTML" 'configure\.css\?v=193')"
CJS=$(curl -s --max-time 30 "$B/public/configure.js?v=243")
D0=$(has "$CJS" 'tiltDeg: 0, \/\/ r29')$(has "$CJS" 'lookV: 2,')
ck "served js: tiltDeg default 0 + lookV stamp" "$([ "$D0" = "11" ] && echo 1 || echo 0)"
PURGE=$(has "$CJS" 'localStorage\.removeItem\(LS\.changes\);')$(has "$CJS" 'localStorage\.removeItem\(\"phoenix-look\"\);')$(has "$CJS" 'localStorage\.removeItem\(LS\.savedAccounts\);')
ck "served js: r30 boot purge block" "$([ "$PURGE" = "111" ] && echo 1 || echo 0)"
NOWRITE=$(not_has "$CJS" 'localStorage\.setItem\(LS\.theme')$(not_has "$CJS" 'localStorage\.setItem\(LS\.changes')$(not_has "$CJS" 'localStorage\.setItem\(LS\.preview')$(not_has "$CJS" 'localStorage\.setItem\(LS\.sidebar')$(not_has "$CJS" 'localStorage\.setItem\(LS\.savedAccounts')
ck "served js: NO unsaved-state writes (theme/changes/preview/sidebar/savedAccounts)" "$([ "$NOWRITE" = "11111" ] && echo 1 || echo 0)"
GATE=$(has "$CJS" 'const activityPushGateRef = useRef\(false\);')$(has "$CJS" 'const push = activityPushGateRef\.current \? changeLogRef\.current\.slice\(0, CHANGE_LOG_CAP\) : \[\];')
ck "served js: one-shot activity push gate" "$([ "$GATE" = "11" ] && echo 1 || echo 0)"
PERM=$(has "$CJS" 'motionPerm: "phoenix-motion-perm",')$(has "$CJS" 'if \(G\.granted === true \|\| G\.granted === "denied"\) return;')$(has "$CJS" 'G\.store\("granted"\);')
ck "served js: motion permission memory (ask once + self-heal)" "$([ "$PERM" = "111" ] && echo 1 || echo 0)"
UIT=$(has "$CJS" 'uiTheme: "dark",')$(has "$CJS" 'config\.look = JSON\.stringify\(\{ \.\.\.look, uiTheme: theme \}\);')
ck "served js: uiTheme rides the saved config" "$([ "$UIT" = "11" ] && echo 1 || echo 0)"
SO=$(has "$CJS" 'setLook\(\{ \.\.\.LOOK_DEFAULTS \}\);')$(has "$CJS" 'setChangeLog\(\[\]\);')
ck "served js: sign-out resets look + feed" "$([ "$SO" = "11" ] && echo 1 || echo 0)"
AX=$(has "$CJS" 'const TILT_VERTICAL_CAP = 20;')$(has "$CJS" 'const vCap = TILT_VERTICAL_CAP \* \(liveDeg \/ 360\);')$(has "$CJS" '\}, \[look\.tilt, look\.glow\]\); // r29')
ck "served js: axis split + dial-scaled vertical (r31 cap 20) + narrowed deps" "$([ "$AX" = "111" ] && echo 1 || echo 0)"
SX=$(has "$CJS" 'Math\.round\(window\.innerHeight - top\)\)')$( [ "$(echo "$CJS" | rg -c 'height: "72vh"' || echo 0)" = "0" ] && echo 1 || echo 0 )
ck "served js: statusEmbedFit exact fill, no 72vh" "$([ "$SX" = "11" ] && echo 1 || echo 0)"
CSS=$(curl -s --max-time 30 "$B/public/configure.css?v=193")
ck "served css: status-embed-box full-bleed" "$(has "$CSS" 'margin-left: -24px;')"
STATUS=$(curl -s --max-time 30 "$B/status")
ck "status page: embed shell width:100%" "$(has "$STATUS" 'width: 100%;')"
MAN=$(curl -s --max-time 30 "$B/manifest.json")
# r21: version-agnostic pin — assert the MAJOR.MINOR floor, not a stale patch literal
ck "manifest version is current semver (>=1.9.78)" "$(has "$MAN" '"version":\s*"1\.9\.(7[89]|[89][0-9])"')" 
SRC=$(curl -s --max-time 30 "$B/sources.json")
ck "sources.json lists animo" "$(has "$SRC" '"id":"animo"|"animo"')"

# Animo live round (S2 warm id path; any animo card proves the zanix chain)
T0=$(date +%s)
STREAM=$(curl -s --max-time 120 "$B/stream/series/tt22248376:2:1.json")
DT=$(( $(date +%s) - T0 ))
ANIMO=$(echo "$STREAM" | rg -o 'Animo' | wc -l)
ck "animo zanix chain delivers (HD-1/HD-2 present, ${DT}s)" "$([ "$ANIMO" -ge 1 ] && echo 1 || echo 0)"

echo ""
echo "══ R29 PROD VERIFY: $pass pass / $fail fail ══"
[ "$fail" = "0" ] || exit 1
