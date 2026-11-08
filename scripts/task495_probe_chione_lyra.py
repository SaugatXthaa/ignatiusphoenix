#!/usr/bin/env python3
"""Task 495: probe Chione (dash.hls.lol/resolve) + Lyra (stream.hls.lol/mbox) live."""
import json, ssl, sys, urllib.request, urllib.parse

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
CTX = ssl.create_default_context()

def get(url, timeout=32, extra=None):
    h = {'User-Agent': UA, 'Accept': 'application/json, */*',
         'Origin': 'https://atlantic.bz', 'Referer': 'https://atlantic.bz/',
         'Accept-Language': 'en-US,en;q=0.9', 'Sec-Fetch-Dest': 'empty',
         'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'cross-site'}
    if extra: h.update(extra)
    req = urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()
    except Exception as e:
        return None, {}, str(e).encode()

def show(tag, st, hd, body, cap=1400):
    print(f'== {tag}: HTTP {st}')
    ct = hd.get('Content-Type') if isinstance(hd, dict) else ''
    print('   ct:', ct)
    if body and st == 200:
        try:
            j = json.loads(body)
            print(json.dumps(j, indent=1)[:cap])
        except Exception:
            print(body[:cap])
    else:
        print((body or b'')[:300])

# Iron Man tmdb:1726 (2008)
q = urllib.parse.urlencode({'type': 'movie', 'tmdbId': '1726', 'title': 'Iron Man', 'year': '2008'})
st, hd, body = get(f'https://dash.hls.lol/resolve?{q}')
show('CHIONE Iron Man', st, hd, body)

st, hd, body = get('https://stream.hls.lol/mbox?tmdbId=1726&type=movie')
show('LYRA Iron Man', st, hd, body)

# GoT tmdb:1396 tv
q = urllib.parse.urlencode({'type': 'tv', 'tmdbId': '1396', 'title': 'Game of Thrones', 'year': '2011', 'season': '1', 'episode': '1'})
st, hd, body = get(f'https://dash.hls.lol/resolve?{q}')
show('CHIONE GoT S1E1', st, hd, body)

st, hd, body = get('https://stream.hls.lol/mbox?tmdbId=1396&type=tv&seasonId=1&episodeId=1')
show('LYRA GoT S1E1', st, hd, body)
