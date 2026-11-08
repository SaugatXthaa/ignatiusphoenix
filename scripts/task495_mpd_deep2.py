#!/usr/bin/env python3
"""Task 495b: re-probe with XML-unescaped templates + inspect Lyra mbox/mpd JSON + 403 body."""
import html, json, re, ssl, urllib.request

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
CTX = ssl.create_default_context()

def get(url, timeout=32, referer=True, rng=None):
    h = {'User-Agent': UA, 'Accept': '*/*'}
    if referer:
        h['Origin'] = 'https://atlantic.bz'; h['Referer'] = 'https://atlantic.bz/'
    if rng: h['Range'] = rng
    req = urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()
    except Exception as e:
        return None, {}, str(e).encode()

st, hd, body = get('https://dash.hls.lol/1082cd6f1c79ff34d75c925c/index.mpd')
txt = body.decode('utf-8', 'replace')
base = re.search(r'<BaseURL>([^<]+)</BaseURL>', txt).group(1)
tmpls = [dict(re.findall(r'(\w+)="([^"]*)"', m)) for m in re.findall(r'<SegmentTemplate ([^>]*)>', txt)]
# unescape XML entities in the URL templates
for t in tmpls:
    for k in ('initialization', 'media'):
        if k in t: t[k] = html.unescape(t[k])

def build(tmpl, rep, num=None):
    u = tmpl['initialization'].replace('$RepresentationID$', rep) if num is None else \
        tmpl['media'].replace('$RepresentationID$', rep).replace('$Number%05d$', f'{num:05d}')
    if not u.startswith('http'): u = base + u
    return u

# init + chunk1 for video rep0 and audio rep3, WITH referer
for rep, tag in [('0', 'VIDEO rep0'), ('3', 'AUDIO rep3')]:
    st, hd, b = get(build(tmpls[0], rep), rng='bytes=0-64')
    print(f'== {tag} init (unescaped, referer): {st} ct={hd.get("Content-Type")} head={b[:16].hex() if isinstance(b, bytes) else str(b)[:60]}')
    st, hd, b = get(build(tmpls[0], rep, 1), rng='bytes=0-64')
    print(f'== {tag} chunk1 (unescaped, referer): {st} ct={hd.get("Content-Type")} head={b[:16].hex() if isinstance(b, bytes) else str(b)[:60]}')

# no-referer law re-check (unescaped now)
st, hd, b = get(build(tmpls[0], '0'), referer=False, rng='bytes=0-64')
print(f'== VIDEO rep0 init NO referer: {st} head={b[:16].hex() if isinstance(b, bytes) else str(b)[:60]}')

# full chunk (no range) for content-type + size sanity, first 300 bytes only read
st, hd, b = get(build(tmpls[0], '0', 2))
print(f'== VIDEO rep0 chunk2 FULL: {st} ct={hd.get("Content-Type")} clen={hd.get("Content-Length")} crange={hd.get("Content-Range")} len={len(b)} ftyp@0={b[4:8] if len(b) > 8 else "?"}')

# --- Lyra mbox/mpd?q&s body
st, hd, body = get('https://stream.hls.lol/mbox?tmdbId=1726&type=movie')
j = json.loads(body)
t0 = j['tracks'][0]
print('== LYRA track0 url host:', t0['url'].split('/')[2], 'path:', t0['url'].split('/')[3])
st, hd, b = get(t0['url'])
print(f'== LYRA mbox/mpd: {st} ct={hd.get("Content-Type")}')
print('   body:', b[:400])
