#!/usr/bin/env python3
"""Task 495: re-derive the exact Chione/Lyra request shapes from the atlantic.bz player bundle."""
import re, ssl, sys, urllib.request

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
CTX = ssl.create_default_context()

def get(url, timeout=25, headers=None):
    h = {'User-Agent': UA, 'Accept': '*/*'}
    if headers: h.update(headers)
    req = urllib.request.Request(url, headers=h)
    with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
        return r.status, r.read()

# 1) find the bundle URL from the atlantic.bz page
st, page = get('https://atlantic.bz/', headers={'Referer': 'https://atlantic.bz/'})
print('atlantic.bz page:', st, len(page))
html = page.decode('utf-8', 'replace')
m = re.findall(r'(?:src|href)="(/assets/index-[A-Za-z0-9_-]+\.js)"', html)
print('bundles:', m[:5])

bundle_url = 'https://atlantic.bz' + m[0]
st, bundle = get(bundle_url, timeout=30)
print('bundle:', st, len(bundle))
b = bundle.decode('utf-8', 'replace')
open('/tmp/atl_bundle.js', 'w').write(b)

# 2) grep for chione / mbox / dash.hls.lol / resolve call shapes
for kw in ['chione', 'Chione', 'mbox', 'dash.hls.lol', 'sacdn', 'hakunaymatata', 'schooling', 'mpd']:
    idxs = [mm.start() for mm in re.finditer(re.escape(kw), b)][:6]
    print(f'--- {kw}: {len(idxs)} hits')
    for i in idxs[:3]:
        print('   ', b[max(0,i-260):i+320].replace('\n', ' ')[:560])
