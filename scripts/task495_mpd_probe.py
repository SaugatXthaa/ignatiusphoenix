#!/usr/bin/env python3
"""Task 495: fetch + inspect the actual DASH mpd manifests (DRM, SegmentTemplate, audio)."""
import json, re, ssl, sys, urllib.request, urllib.parse

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
CTX = ssl.create_default_context()

def get(url, timeout=32, rng=None):
    h = {'User-Agent': UA, 'Accept': '*/*',
         'Origin': 'https://atlantic.bz', 'Referer': 'https://atlantic.bz/',
         'Accept-Language': 'en-US,en;q=0.9'}
    if rng: h['Range'] = rng
    req = urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()
    except Exception as e:
        return None, {}, str(e).encode()

# 1) full Lyra JSON (Iron Man) — see tracks[] too
st, hd, body = get('https://stream.hls.lol/mbox?tmdbId=1726&type=movie')
print('== LYRA Iron Man full:', st)
try:
    j = json.loads(body)
    print(json.dumps({k: (v if k not in ('subtitles',) else f'<{len(v)} subs>') for k, v in j.items()}, indent=1)[:2500])
    lyra_tracks = j.get('tracks') or []
    for t in lyra_tracks:
        print('  LYRA track:', t.get('kind'), t.get('quality'), t.get('lang'), t.get('mode'), t.get('url', '')[:110])
except Exception as e:
    print('parse fail', e, body[:400])

# 2) Chione original + Hindi dub mpds for Iron Man
for tid, tag in [('1082cd6f1c79ff34d75c925c', 'CHIONE original'), ('4fdb5872c7eadcc1c1b9d722', 'CHIONE Hindi dub')]:
    st, hd, body = get(f'https://dash.hls.lol/{tid}/index.mpd')
    print(f'== {tag} mpd: HTTP {st} ct={hd.get("Content-Type")} len={len(body)}')
    txt = body.decode('utf-8', 'replace')
    print(txt[:3200])
    print('   ...DRM mentions:', re.findall(r'ContentProtection[^>]*', txt)[:4])
    print('   ...SegmentTemplate:', re.findall(r'<SegmentTemplate[^>]*>', txt)[:3])
    print('   ...AdaptationSets:', re.findall(r'<AdaptationSet[^>]*>', txt)[:5])
    print()
