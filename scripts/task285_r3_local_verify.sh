#!/usr/bin/env bash
# Task 285 r3 local verify — merged pixeldrain 302 + HEAD short-circuit on
# latest main, plus boot sanity. Boot on :7163, curl the /range-proxy cases,
# kill. Single bash call (background processes don't survive between calls).
set -u
cd /home/z/my-project/phoenix-analysis
PORT=7163
BASE="http://127.0.0.1:$PORT"
LOG=/tmp/task285_r3_boot.log
PASS=0; FAIL=0
# $2 is a shell test exit code: 0 = pass, non-zero = fail
check() { if [ "$2" = "0" ]; then PASS=$((PASS+1)); echo "  OK $1"; else FAIL=$((FAIL+1)); echo "  FAIL $1 :: $3"; fi }

rm -f "$LOG"
PORT=$PORT node src/index.js >"$LOG" 2>&1 &
BOOT_PID=$!
# wait for boot (manifest 200, up to 40s)
UP=0
for i in $(seq 1 40); do
  sleep 1
  if curl -sf "$BASE/manifest.json" -o /tmp/task285_r3_manifest.json 2>/dev/null; then UP=1; break; fi
done
check "boot manifest 200" "$([ "$UP" = "1" ]; echo $?)" "$(tail -5 "$LOG")"
V=$(python3 -c "import json;print(json.load(open('/tmp/task285_r3_manifest.json')).get('version',''))" 2>/dev/null)
check "manifest version 1.9.33" "$([ "$V" = "1.9.33" ]; echo $?)" "got $V"

if [ "$UP" = "1" ]; then
  # 1. pixeldrain bypass mirror + official fallback param → 302 to official API
  R=$(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" "$BASE/range-proxy?url=https%3A%2F%2Fcdn.pixeldrain.eu.cc%2FbHfvUQQA&fallback=https%3A%2F%2Fpixeldrain.com%2Fapi%2Ffile%2FbHfvUQQA" --max-time 15)
  CODE=${R%% *}; LOC=${R#* }
  check "bypass+fallback → 302 official" "$([ "$CODE" = "302" ] && [[ "$LOC" == "https://pixeldrain.com/api/file/bHfvUQQA" ]]; echo $?)" "got $R"

  # 2. derived form (no fallback param) → 302 derived from path id
  R=$(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" "$BASE/range-proxy?url=https%3A%2F%2Fcdn.pixeldrain.eu.cc%2FbHfvUQQA" --max-time 15)
  CODE=${R%% *}; LOC=${R#* }
  check "bypass alone → 302 derived official" "$([ "$CODE" = "302" ] && [[ "$LOC" == "https://pixeldrain.com/api/file/bHfvUQQA" ]]; echo $?)" "got $R"

  # 3. /u/<id> page form → 302 official
  R=$(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" "$BASE/range-proxy?url=https%3A%2F%2Fpixeldrain.com%2Fu%2FbHfvUQQA" --max-time 15)
  CODE=${R%% *}; LOC=${R#* }
  check "page-form /u/<id> → 302 official" "$([ "$CODE" = "302" ] && [[ "$LOC" == "https://pixeldrain.com/api/file/bHfvUQQA" ]]; echo $?)" "got $R"

  # 4. official API itself is NOT re-redirected (loop guard) — flows to proxy
  #    (probing the real upstream would stream GBs; use HEAD: official honors
  #    Range, our HEAD short-circuit mirrors and ends instantly)
  T0=$(date +%s%N)
  H=$(curl -s -o /dev/null -w "%{http_code}" -I "$BASE/range-proxy?url=https%3A%2F%2Fpixeldrain.com%2Fapi%2Ffile%2FbHfvUQQA" --max-time 25)
  T1=$(date +%s%N)
  MS=$(( (T1 - T0) / 1000000 ))
  check "official API HEAD → proxied status 200/206, fast (HEAD short-circuit)" "$([ "$H" = "200" ] || [ "$H" = "206" ]; echo $?)" "got $H in ${MS}ms"

  # 5. google-family 302 unchanged
  R=$(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" "$BASE/range-proxy?url=https%3A%2F%2Fvideo-downloads.googleusercontent.com%2Fxyz" --max-time 15)
  CODE=${R%% *}
  check "google-family → 302 direct (unchanged)" "$([ "$CODE" = "302" ]; echo $?)" "got $R"

  # 6. non-pixeldrain host with weird path still 400s on missing params / flows to proxy
  C=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/range-proxy?url=https%3A%2F%2Fpixeldrain.eu.cc%2Ffavicon.ico" --max-time 25)
  check "pixeldrain-family non-id path falls through to proxy (no 302)" "$([ "$C" != "302" ]; echo $?)" "got $C (expected upstream attempt status)"

  # 7. HEAD on a generic stall-prone target ends immediately (never pipes EOF)
  #    Use a known-small public file: the addon's own manifest via its public host
  C=$(curl -s -o /dev/null -w "%{http_code}" -I "$BASE/range-proxy?url=https%3A%2F%2Fignatiusphoenix-r82q.onrender.com%2Fmanifest.json" --max-time 25)
  check "HEAD generic host mirrors + ends (upstream status surfaced)" "$([ -n "$C" ] && [ "$C" != "000" ]; echo $?)" "got $C"

  # 8. bad params still 400
  C=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/range-proxy" --max-time 10)
  check "missing url → 400 intact" "$([ "$C" = "400" ]; echo $?)" "got $C"
  C=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/range-proxy?url=https%3A%2F%2F127.0.0.1%2Fx" --max-time 10)
  check "private target → 400 intact" "$([ "$C" = "400" ]; echo $?)" "got $C"

  # 9. /subtitles route debug header present (account-less probe → keys=0)
  H=$(curl -s -D - -o /dev/null "$BASE/subtitles/movie/tt1375666.json" --max-time 40 | grep -i "x-phoenix-subs-debug" | head -1)
  check "X-Phoenix-Subs-Debug header live" "$([ -n "$H" ]; echo $?)" "header missing"
  echo "    $H"
fi

kill $BOOT_PID 2>/dev/null
wait $BOOT_PID 2>/dev/null
echo ""
echo "RESULT: $PASS pass / $FAIL fail"
[ "$FAIL" = "0" ]
