#!/bin/bash
# Task 446 — sweep several animesalt pages: collect player.php data blobs,
# decode them, list language->embed maps per page.
UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36"
for page in "movies/demon-slayer-kimetsu-no-yaiba-infinity-castle" "movies/chainsaw-man-the-movie-reze-arc" "movies/dragon-ball-super-super-hero" "movies/suzume"; do
  echo "=== $page ==="
  curl -sL -m 25 -A "$UA" "https://animesalt.cx/$page/" -o /tmp/as_p.html
  python3 - "$page" <<'PYEOF'
import re, base64, sys, urllib.parse
html = open('/tmp/as_p.html', encoding='utf-8', errors='replace').read()
blobs = re.findall(r'plyr/player\.php\?data=([^"\']+)', html)
print('player.php blobs:', len(blobs))
seen = set()
for b in blobs:
    try:
        dec = base64.b64decode(urllib.parse.unquote(b)).decode('utf-8', 'replace')
        if dec in seen: continue
        seen.add(dec)
        print('  blob:', dec[:400])
    except Exception as e:
        print('  decode fail:', e, b[:60])
iframes = re.findall(r'<iframe[^>]+src="(https?://(?!animesalt)[^"]+)"', html)
print('other iframes:', iframes[:6])
PYEOF
done