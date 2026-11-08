#!/usr/bin/env python3
"""Task 495c: anime probes (Frieren/Solo Leveling) + Lyra first-fetch body + Lyra mpd audio."""
import html, json, re, ssl, urllib.request, urllib.parse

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

def mpd_summary(txt, tag):
    base = re.search(r'<BaseURL>([^<]+)</BaseURL>', txt)
    dur = re.search(r'mediaPresentationDuration="([^"]+)"', txt)
    print(f'  {tag}: base={base.group(1) if base else None} dur={dur.group(1) if dur else None}')
    for aset in re.finditer(r'<AdaptationSet ([^>]*)>(.*?)</AdaptationSet>', txt, re.S):
        ah = aset.group(1); body = aset.group(2)
        ct = re.search(r'contentType="([^"]+)"', ah); lang = re.search(r'lang="([^"]+)"', ah)
        reps = [dict(re.findall(r'(\w+)="([^"]*)"', m.group(1))) for m in re.finditer(r'<Representation ([^>]*?)(?:/>|>)', body)]
        print(f'    {ct.group(1) if ct else "?"} lang={lang.group(1) if lang else "-"} reps={[(r.get("id"), r.get("codecs"), r.get("width"), r.get("bandwidth")) for r in reps]}')

# --- Frieren tmdb:209867 S1E1 (anime, has EN dub on most sites)
q = urllib.parse.urlencode({'type': 'tv', 'tmdbId': '209867', 'title': 'Frieren: Beyond Journey\'s End', 'year': '2023', 'season': '1', 'episode': '1'})
st, hd, body = get(f'https://dash.hls.lol/resolve?{q}')
print('== CHIONE Frieren S1E1:', st)
try:
    j = json.loads(body)
    for t in j.get('tracks', []):
        print('   ', t.get('kind'), t.get('quality'), repr(t.get('lang')), t.get('mode'), t.get('url', '')[:80])
except Exception as e:
    print('  parse fail:', body[:200])

st, hd, body = get('https://stream.hls.lol/mbox?tmdbId=209867&type=tv&seasonId=1&episodeId=1')
print('== LYRA Frieren S1E1:', st)
try:
    j = json.loads(body)
    print('   server:', j.get('server'), 'subs:', len(j.get('subtitles', [])))
    for t in j.get('tracks', []):
        print('   ', t.get('kind'), t.get('quality'), repr(t.get('lang')), t.get('mode'))
    tracks = j.get('tracks', [])
    if tracks:
        # first fetch body of track 0
        st2, hd2, b2 = get(tracks[0]['url'])
        print('   track0 first-fetch:', st2, hd2.get('Content-Type'), 'len', len(b2))
        if b2[:1] == b'{':
            print('   JSON body:', b2[:200])
        else:
            mpd_summary(b2.decode('utf-8', 'replace'), 'track0 mpd')
except Exception as e:
    print('  parse fail:', e, body[:200])

# --- Solo Leveling tmdb:127532 S1E1 (dub availability check)
st, hd, body = get('https://stream.hls.lol/mbox?tmdbId=127532&type=tv&seasonId=1&episodeId=1')
print('== LYRA Solo Leveling S1E1:', st)
try:
    j = json.loads(body)
    for t in j.get('tracks', []):
        print('   ', t.get('kind'), t.get('quality'), repr(t.get('lang')), t.get('mode'))
except Exception as e:
    print('  parse fail:', body[:200])

# --- Lyra Iron Man mpd full summary (audio lang)
st, hd, body = get('https://stream.hls.lol/mbox?tmdbId=1726&type=movie')
j = json.loads(body)
st3, hd3, b3 = get(j['tracks'][0]['url'])
print('== LYRA IronMan track0 mpd:', st3, hd3.get('Content-Type'))
if b3[:1] == b'<' : mpd_summary(b3.decode('utf-8', 'replace'), 'ironman t0')
else: print('   JSON:', b3[:200])
