#!/usr/bin/env python3
"""Task 495d: dub-track mpd internals (audio lang, seg bytes) + Chione retry + GoT tv shape."""
import html, json, re, ssl, time, urllib.request, urllib.parse

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
CTX = ssl.create_default_context()

def get(url, timeout=32, rng=None):
    h = {'User-Agent': UA, 'Accept': '*/*', 'Origin': 'https://atlantic.bz', 'Referer': 'https://atlantic.bz/'}
    if rng: h['Range'] = rng
    req = urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()
    except Exception as e:
        return None, {}, str(e).encode()

def mpd_info(txt):
    base = re.search(r'<BaseURL>([^<]+)</BaseURL>', txt)
    dur = re.search(r'mediaPresentationDuration="([^"]+)"', txt)
    sets = []
    for aset in re.finditer(r'<AdaptationSet ([^>]*)>(.*?)</AdaptationSet>', txt, re.S):
        ah = aset.group(1); body = aset.group(2)
        ct = re.search(r'contentType="([^"]+)"', ah); lang = re.search(r'lang="([^"]+)"', ah)
        reps = [dict(re.findall(r'(\w+)="([^"]*)"', m.group(1))) for m in re.finditer(r'<Representation ([^>]*?)(?:/>|>)', body)]
        sets.append((ct.group(1) if ct else '?', lang.group(1) if lang else '', reps, body))
    return (base.group(1) if base else ''), (dur.group(1) if dur else ''), sets

# Lyra Frieren — fetch dub track mpd (English) + probe its init/chunk bytes
st, hd, body = get('https://stream.hls.lol/mbox?tmdbId=209867&type=tv&seasonId=1&episodeId=1')
print('== LYRA Frieren resolve:', st, 'tracks:', len(json.loads(body).get('tracks', [])))
j = json.loads(body)
for t in j['tracks']:
    print('   ', t.get('kind'), t.get('quality'), repr(t.get('lang')), t.get('mode'))
eng = next((t for t in j['tracks'] if t.get('mode') == 'dub'), j['tracks'][0])
print('   probing track:', repr(eng.get('lang')), eng.get('mode'))
st, hd, body = get(eng['url'])
print('== Frieren EN-dub mpd:', st, hd.get('Content-Type'))
base, dur, sets = mpd_info(body.decode('utf-8', 'replace'))
print('   base:', base, 'dur:', dur)
for ct, lang, reps, body2 in sets:
    print(f'   {ct} lang={lang} reps={[(r.get("id"), r.get("codecs"), r.get("width"), r.get("bandwidth")) for r in reps]}')
# probe init + chunk1 of the dub's video rep0 + audio rep
tmpls = [html.unescape(dict(re.findall(r'(\w+)="([^"]*)"', m)).get('media', '')) for m in re.findall(r'<SegmentTemplate ([^>]*)>', body.decode('utf-8', 'replace'))]
inits = [html.unescape(dict(re.findall(r'(\w+)="([^"]*)"', m)).get('initialization', '')) for m in re.findall(r'<SegmentTemplate ([^>]*)>', body.decode('utf-8', 'replace'))]
vid_set = next(s for s in sets if s[0] == 'video')
aud_set = next(s for s in sets if s[0] == 'audio')
for (ct, lang, reps, _), init_t, media_t in [(vid_set, inits[0], tmpls[0]), (aud_set, inits[1], tmpls[1])]:
    rep = reps[0]['id']
    iu = init_t.replace('$RepresentationID$', rep); iu = iu if iu.startswith('http') else base + iu
    mu = media_t.replace('$RepresentationID$', rep).replace('$Number%05d$', '00001'); mu = mu if mu.startswith('http') else base + mu
    s1, h1, b1 = get(iu, rng='bytes=0-16')
    s2, h2, b2 = get(mu, rng='bytes=0-16')
    print(f'   {ct}[{rep}] init: {s1} {b1[:8].hex()} | chunk1: {s2} {b2[:8].hex()}')

# Chione retry (Frieren was 502)
for attempt in range(2):
    q = urllib.parse.urlencode({'type': 'tv', 'tmdbId': '209867', 'title': 'Frieren: Beyond Journey\'s End', 'year': '2023', 'season': '1', 'episode': '1'})
    st, hd, body = get(f'https://dash.hls.lol/resolve?{q}')
    print(f'== CHIONE Frieren try{attempt + 1}: {st}')
    if st == 200: break
    time.sleep(3)
if st == 200:
    j = json.loads(body)
    for t in j.get('tracks', []):
        print('   ', t.get('kind'), t.get('quality'), repr(t.get('lang')), t.get('mode'))

# GoT tv on Chione (tv shape + 4K face?)
q = urllib.parse.urlencode({'type': 'tv', 'tmdbId': '1396', 'title': 'Game of Thrones', 'year': '2011', 'season': '1', 'episode': '1'})
st, hd, body = get(f'https://dash.hls.lol/resolve?{q}')
print('== CHIONE GoT:', st)
if st == 200:
    j = json.loads(body)
    for t in j.get('tracks', [])[:8]:
        print('   ', t.get('kind'), t.get('quality'), repr(t.get('lang')), t.get('mode'))
