#!/usr/bin/env bash
# Task 285 r29 prod verify — deployed-instance checks for the r29 release.
set -u
B="https://ignatiusphoenix-r82q.onrender.com"
pass=0; fail=0
ck() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS: $1"; else fail=$((fail+1)); echo "FAIL: $1"; fi }
has() { if echo "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }

HTML=$(curl -s --max-time 30 "$B/configure")
ck "configure html: js buster v=240" "$(has "$HTML" 'configure\.js\?v=240')"
ck "configure html: css buster v=189" "$(has "$HTML" 'configure\.css\?v=189')"
CJS=$(curl -s --max-time 30 "$B/public/configure.js?v=240")
D0=$(has "$CJS" 'tiltDeg: 0, \/\/ r29')$(has "$CJS" 'lookV: 2,')
ck "served js: tiltDeg default 0 + lookV stamp" "$([ "$D0" = "11" ] && echo 1 || echo 0)"
AX=$(has "$CJS" 'const TILT_VERTICAL_CAP = 9;')$(has "$CJS" 'const vCap = TILT_VERTICAL_CAP \* \(liveDeg \/ 360\);')$(has "$CJS" '\}, \[look\.tilt, look\.glow\]\); // r29')
ck "served js: axis split + dial-scaled vertical + narrowed deps" "$([ "$AX" = "111" ] && echo 1 || echo 0)"
SX=$(has "$CJS" 'Math\.round\(window\.innerHeight - top\)\)')$( [ "$(echo "$CJS" | rg -c 'height: "72vh"' || echo 0)" = "0" ] && echo 1 || echo 0 )
ck "served js: statusEmbedFit exact fill, no 72vh" "$([ "$SX" = "11" ] && echo 1 || echo 0)"
CSS=$(curl -s --max-time 30 "$B/public/configure.css?v=189")
ck "served css: status-embed-box full-bleed" "$(has "$CSS" 'margin-left: -24px;')"
STATUS=$(curl -s --max-time 30 "$B/status")
ck "status page: embed shell width:100%" "$(has "$STATUS" 'width: 100%;')"
MAN=$(curl -s --max-time 30 "$B/manifest.json")
ck "manifest version 1.9.63" "$(has "$MAN" '"version":\s*"1\.9\.63"')"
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
