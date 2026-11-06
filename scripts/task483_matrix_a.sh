#!/usr/bin/env bash
# Task 483 probe matrix A: animotvslash wp-json shapes (same moment, one query)
# + anisnatch raw /home and api/search shapes. curl only, no adapter code.
set -u
ANIMO_URL="https://animotvslash.org/wp-json/wp/v2/search?search=Bleach&per_page=20&_fields=title,url"
UA131='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

echo "===== animotvslash wp-json search (Bleach) — shape matrix ====="
echo -n "s1 curl-default-UA           : "; curl -sS -o /tmp/a1.json -w '%{http_code}\n' --max-time 12 "$ANIMO_URL"
echo -n "s2 adapter-UA                : "; curl -sS -o /tmp/a2.json -w '%{http_code}\n' --max-time 12 -A "$UA131" "$ANIMO_URL"
echo -n "s3 adapter-UA+Accept-json    : "; curl -sS -o /tmp/a3.json -w '%{http_code}\n' --max-time 12 -A "$UA131" -H 'Accept: application/json' "$ANIMO_URL"
echo -n "s4 +browser headers          : "; curl -sS -o /tmp/a4.json -w '%{http_code}\n' --max-time 12 -A "$UA131" \
  -H 'Accept: application/json' -H 'Accept-Language: en-US,en;q=0.9' \
  -H 'Referer: https://animotvslash.org/' -H 'Origin: https://animotvslash.org' "$ANIMO_URL"
echo -n "s5 adapter-UA query=Inception: "; curl -sS -o /tmp/a5.json -w '%{http_code}\n' --max-time 12 -A "$UA131" \
  "https://animotvslash.org/wp-json/wp/v2/search?search=Inception&per_page=20&_fields=title,url"
echo -n "s6 plain-UA (python-style)   : "; curl -sS -o /tmp/a6.json -w '%{http_code}\n' --max-time 12 \
  -A 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36' "$ANIMO_URL"
for f in /tmp/a1.json /tmp/a2.json /tmp/a3.json /tmp/a4.json /tmp/a5.json /tmp/a6.json; do
  printf "   %s head: " "$f"; head -c 130 "$f" 2>/dev/null | tr '\n' ' '; echo ""
done

echo ""
echo "===== anisnatch /home + api/search raw ====="
echo -n "GET /home (browser UA)       : "; curl -sS -o /tmp/an_home.html -w '%{http_code} %{size_download}B\n' --max-time 15 -A "$UA131" --compressed "https://anisnatch.top/home"
grep -o 'configToken' /tmp/an_home.html | head -1
echo -n "POST /api/search (no session): "; curl -sS -o /tmp/an_search.json -w '%{http_code}\n' --max-time 15 -A "$UA131" --compressed \
  -H 'Content-Type: application/json' -H 'Accept: application/json' -H 'Referer: https://anisnatch.top/home' \
  --data '{"keyword":"suzume","page":1}' "https://anisnatch.top/api/search"
printf "   body head: "; head -c 200 /tmp/an_search.json 2>/dev/null | tr '\n' ' '; echo ""
echo -n "GET /api/search?keyword=suzume: "; curl -sS -o /tmp/an_search2.json -w '%{http_code}\n' --max-time 15 -A "$UA131" --compressed \
  -H 'Accept: application/json' -H 'Referer: https://anisnatch.top/home' "https://anisnatch.top/api/search?keyword=suzume&page=1"
printf "   body head: "; head -c 200 /tmp/an_search2.json 2>/dev/null | tr '\n' ' '; echo ""
