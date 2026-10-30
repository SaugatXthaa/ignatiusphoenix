#!/usr/bin/env bash
# Task 285 r18 PROD verify — https://ignatiusphoenix-r82q.onrender.com @ 1.9.51
# Verifies: deployment identity (busters + splash + login-gate markers in the
# SERVED js/html), the optimized logo, zero-key /subtitles with a real Turso
# config (tracks + Dual + materialization, repo format), /stream cards carry
# the tracks, and the credential reset gate still armed.
set -u
BASE="https://ignatiusphoenix-r82q.onrender.com"
pass=0; fail=0
ck() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "  PASS: $1"; else fail=$((fail+1)); echo "  FAIL: $1"; fi }

H=$(curl -s --max-time 30 "$BASE/health")
ck "health ok + version 1.9.51" "$(echo "$H" | grep -q '"version":"1.9.51"' && echo 1 || echo 0)"

HTML=$(curl -s --max-time 30 "$BASE/configure")
ck "served html carries v=227 js buster" "$(echo "$HTML" | grep -q 'configure.js?v=227' && echo 1 || echo 0)"
ck "served html carries v=180 css buster" "$(echo "$HTML" | grep -q 'configure.css?v=180' && echo 1 || echo 0)"
ck "served html carries the boot splash (black-void fix)" "$(echo "$HTML" | grep -q 'boot-splash' && echo 1 || echo 0)"
ck "served html carries the 20s watchdog" "$(echo "$HTML" | grep -q '20000' && echo 1 || echo 0)"

JS=$(curl -s --max-time 30 "$BASE/public/configure.js?v=227")
ck "served js: session-resume auto-prompt REMOVED (r18 login-gate scope)" "$(echo "$JS" | grep -q 'LOGIN GATE SCOPE' && ! echo "$JS" | grep -q 'resumePromptedRef' && echo 1 || echo 0)"
ck "served js: uuid deep link is the ONLY auto-prompt" "$(echo "$JS" | grep -q 'if (!urlConfigUuid || urlLoginPromptedRef.current || !sourcesReady) return;' && echo 1 || echo 0)"
ck "served js: save gate removed (zero-key subtitles-ON saves valid)" "$(echo "$JS" | grep -q 'SUB_SAVE_GATE_MSG = ' && echo 0 || echo 1)"
ck "served js: Subtitles tab documents the built-in keyless layers" "$(echo "$JS" | grep -q 'Built-in keyless layers (always on)' && echo 1 || echo 0)"

LOGO_SZ=$(curl -s --max-time 30 -o /tmp/prod_logo.png -w "%{size_download}" "$BASE/public/logo.png")
ck "logo.png optimized on prod (${LOGO_SZ}B < 80KB)" "$([ "$LOGO_SZ" -lt 80000 ] && [ "$LOGO_SZ" -gt 20000 ] && echo 1 || echo 0)"
MAN_LOGO=$(curl -s --max-time 30 "$BASE/manifest.json" | python3 -c "import json,sys; print(json.load(sys.stdin).get('logo',''))" 2>/dev/null)
ck "manifest logo points at logo.png?v=1.9.51" "$(echo "$MAN_LOGO" | grep -q 'logo.png?v=1.9.51' && echo 1 || echo 0)"

# Zero-key subtitle search on prod (query config; real Turso store untouched)
Q="sub_langs_primary=en&sub_langs_secondary=ko&sub_dual=on"
SUB=$(curl -s --max-time 90 "$BASE/subtitles/movie/tt1375666.json?$Q")
TRACKS=$(echo "$SUB" | python3 -c "import json,sys; print(len(json.load(sys.stdin).get('subtitles',[])))" 2>/dev/null || echo 0)
ck "/subtitles zero-key answers ${TRACKS} tracks (>=8)" "$([ "$TRACKS" -ge 8 ] && echo 1 || echo 0)"
DUAL_URL=$(echo "$SUB" | python3 -c "
import json,sys
d=json.load(sys.stdin).get('subtitles',[])
for t in d:
    if 'Dual (' in (t.get('SubtitlesName') or t.get('label') or ''):
        print(t['url']); break" 2>/dev/null)
if [ -n "$DUAL_URL" ]; then
  VTT=$(curl -s --max-time 40 "$DUAL_URL")
  BOLD=$(printf '%s' "$VTT" | grep -c '<b>' || true)
  KOR=$(printf '%s' "$VTT" | python3 -c "import sys; print(1 if any('\uac00' <= c <= '\ud7af' for c in sys.stdin.read()) else 0)" 2>/dev/null || echo 0)
  SZ=${#VTT}
  ck "dual materializes on prod (${SZ}B, <b>x${BOLD})" "$([ "$SZ" -gt 2000 ] && [ "$BOLD" -gt 0 ] && echo 1 || echo 0)"
  ck "dual carries Korean secondary (repo format)" "$([ "$KOR" = "1" ] && echo 1 || echo 0)"
else
  ck "dual track listed on prod" 0
fi

# Reset gate still armed (invalid uuid → 400, not 503)
R=$(curl -s --max-time 30 -o /dev/null -w "%{http_code}" -X POST "$BASE/api/credential/reset/verify" -H "Content-Type: application/json" -d '{"uuid":"not-a-uuid","email":"probe@example.com"}')
ck "credential reset gate armed (malformed uuid → 400, got $R)" "$([ "$R" = "400" ] && echo 1 || echo 0)"
R2=$(curl -s --max-time 30 -o /dev/null -w "%{http_code}" -X POST "$BASE/api/credential/reset/verify" -H "Content-Type: application/json" -d '{"uuid":"f0000000-0000-4000-8000-000000000000","email":"probe@example.com"}')
ck "unknown uuid → unified 403 (r23, was 404) (got $R2)" "$([ "$R2" = "403" ] && echo 1 || echo 0)"

echo
echo "R18 PROD VERIFY: $pass pass / $fail fail"
[ "$fail" = "0" ] || exit 1
