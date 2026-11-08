#!/usr/bin/env python3
"""Task 495: measure audio reps, segment bytes, referer law, Lyra mpd shape, full Chione JSON."""
import json, re, ssl, urllib.request, urllib.parse

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
CTX = ssl.create_default_context()

def get(url, timeout=32, referer=True, rng=None):
    h = {'User-Agent': UA, 'Accept': '*/*', 'Accept-Language': 'en-US,en;q=0.9'}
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

def mpd_parts(txt):
    """Extract BaseURL, video+audio rep summaries, template attrs."""
    base = re.search(r'<BaseURL>([^<]+)</BaseURL>', txt)
    dur = re.search(r'mediaPresentationDuration="([^"]+)"', txt)
    sets = []
    for aset in re.finditer(r'<AdaptationSet ([^>]*)>(.*?)</AdaptationSet>', txt, re.S):
        ah = aset.group(1); body = aset.group(2)
        ct = re.search(r'contentType="([^"]+)"', ah)
        lang = re.search(r'lang="([^"]+)"', ah)
        reps = []
        for rp in re.finditer(r'<Representation ([^>]*?)(?:/>|>)', body):
            rh = dict(re.findall(r'(\w+)="([^"]*)"', rp.group(1)))
            reps.append(rh)
        tmpl = re.search(r'<SegmentTemplate ([^>]*)>', body)
        tattr = dict(re.findall(r'(\w+)="([^"]*)"', tmpl.group(1))) if tmpl else {}
        sets.append({'contentType': ct.group(1) if ct else '?', 'lang': lang.group(1) if lang else '',
                     'reps': [{k: r2.get(k) for k in ('id', 'codecs', 'bandwidth', 'width', 'height', 'audioSamplingRate')} for r2 in reps],
                     'template': {k: (v[:60] + '…' if len(v) > 60 else v) for k, v in tattr.items() if k in ('timescale', 'duration', 'startNumber', 'initialization', 'media') if k in tattr}})
    return base.group(1) if base else '', dur.group(1) if dur else '', sets

def iso8601_s(s):
    m = re.match(r'PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?', s or '')
    if not m: return None
    h, mi, se = (float(x) if x else 0.0 for x in m.groups())
    return h * 3600 + mi * 60 + se

# --- 1) Chione Iron Man original mpd: full structure
st, hd, body = get('https://dash.hls.lol/1082cd6f1c79ff34d75c925c/index.mpd')
txt = body.decode('utf-8', 'replace')
base, dur, sets = mpd_parts(txt)
print('== CHIONE mpd:', st, 'base:', base, 'dur:', dur, '=', iso8601_s(dur), 's → segs@5s:', int(iso8601_s(dur) / 5) + 1)
for s in sets:
    print('  set:', s['contentType'], 'lang:', s['lang'])
    for r in s['reps']: print('    rep:', r)
    print('    tmpl:', s['template'])

# --- 2) init + first chunk bytes WITH referer
tmpl = sets[0]['template']
init_t = None; media_t = None
full = re.findall(r'<SegmentTemplate ([^>]*)>', txt)
if full:
    ta = dict(re.findall(r'(\w+)="([^"]*)"', full[0]))
    init_t = ta.get('initialization'); media_t = ta.get('media')
init_url = base + init_t.replace('$RepresentationID$', '0')
media_url = base + media_t.replace('$RepresentationID$', '0').replace('$Number%05d$', '00001')
st, hd, b = get(init_url, rng='bytes=0-64')
print(f'== init WITH referer: {st} ct={hd.get("Content-Type")} len={len(b)} head={b[:16].hex()}')
st2, hd2, b2 = get(media_url, rng='bytes=0-64')
print(f'== chunk1 WITH referer: {st2} ct={hd2.get("Content-Type")} len={len(b2)} head={b2[:16].hex()}')
# without referer (header law)
st3, hd3, b3 = get(init_url, referer=False, rng='bytes=0-64')
print(f'== init NO referer: {st3} ct={hd3.get("Content-Type")} head={(b3[:16].hex() if isinstance(b3, bytes) else str(b3)[:40])}')
st4, hd4, b4 = get(media_url, referer=False, rng='bytes=0-64')
print(f'== chunk1 NO referer: {st4} head={(b4[:16].hex() if isinstance(b4, bytes) else str(b4)[:40])}')

# --- 3) Lyra mbox/mpd?q&s — same mpd shape?
st, hd, body = get('https://stream.hls.lol/mbox?tmdbId=1726&type=movie')
j = json.loads(body)
t0 = j['tracks'][0]
st5, hd5, b5 = get(t0['url'])
print(f'== LYRA mbox/mpd: {st} ct={hd5.get("Content-Type")} len={len(b5)}')
t5 = b5.decode('utf-8', 'replace')
lbase, ldur, lsets = mpd_parts(t5)
print('   base:', lbase, 'dur:', ldur)
for s in lsets:
    print('   set:', s['contentType'], 'lang:', s['lang'], 'reps:', [(r.get('id'), r.get('codecs'), r.get('width'), r.get('bandwidth')) for r in s['reps']])

# --- 4) Chione full resolve JSON (subtitles key?)
q = urllib.parse.urlencode({'type': 'movie', 'tmdbId': '1726', 'title': 'Iron Man', 'year': '2008'})
st, hd, body = get(f'https://dash.hls.lol/resolve?{q}')
j = json.loads(body)
print('== CHIONE resolve keys:', list(j.keys()), 'ntracks:', len(j.get('tracks', [])))

# --- 5) audio-only chunk check from the audio adaptation set (set idx 1)
if len(sets) >= 2:
    fulla = re.findall(r'<SegmentTemplate ([^>]*)>', txt)
    if len(fulla) > 1:
        taa = dict(re.findall(r'(\w+)="([^"]*)"', fulla[1]))
        ainit = base + taa.get('initialization', '').replace('$RepresentationID$', '0')
        st6, hd6, b6 = get(ainit, rng='bytes=0-48')
        print(f'== AUDIO init: {st6} ct={hd6.get("Content-Type")} head={b6[:16].hex()}')
