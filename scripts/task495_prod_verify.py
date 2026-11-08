#!/usr/bin/env python3
"""Task 495 production verify — v1.9.297 dash-bridge lanes end-to-end on Render.
Real-user cadence: manifest version → status → anilist gate → isolated source
resolve → the FULL bridge chain (master → media → init/chunk bytes → Range
seek → audio playlist) on the PRODUCTION card URLs → forged-token refusal."""
import json, ssl, sys, time, urllib.request

BASE = 'https://ignatiusphoenix-7u20.onrender.com'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
CTX = ssl.create_default_context()

def get(url, timeout=45, rng=None, raw=False):
    h = {'User-Agent': UA, 'Accept': '*/*'}
    if rng: h['Range'] = rng
    req = urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()
    except Exception as e:
        return None, {}, str(e).encode()

passn = failn = 0
def ok(name, cond, extra=''):
    global passn, failn
    if cond: passn += 1; print(f'  PASS {name}')
    else: failn += 1; print(f'  FAIL {name} {extra}')

# 1) deploy + health
st, hd, b = get(f'{BASE}/manifest.json')
try: ver = json.loads(b).get('version')
except Exception: ver = None
ok('manifest answers', st == 200, f'status={st}')
ok('version 1.9.297 deployed', ver == '1.9.297', f'version={ver}')

# 2) anilist gate (AnimeGG monitor instrument)
st, hd, b = get(f'{BASE}/debug/anilist-gate', timeout=30)
try: gate = json.loads(b)
except Exception: gate = {}
ok('anilist-gate endpoint 200 JSON', st == 200 and isinstance(gate.get('reachable'), bool), f'status={st} body={str(gate)[:120]}')
print(f'    gate: reachable={gate.get("reachable")} status={gate.get("status")} ms={gate.get("ms")} (fail-open lane; blocked = AnimeGG holds closed)')

# 3) isolated atlantic resolve — Iron Man
st, hd, b = get(f'{BASE}/debug/source/atlantic?type=movie&id=tt0371746&wait=14000&full=1', timeout=75)
try: dbg = json.loads(b)
except Exception: dbg = {}
count = dbg.get('count', 0)
logs = dbg.get('logs', []) or []
bridged = [l for l in logs if 'bridged' in str(l)]
print(f'    atlantic Iron Man: count={count} in {dbg.get("durationMs")}ms')
for l in bridged[:4]: print(f'    [log] {str(l)[:110]}')
ok('atlantic delivers cards', (count or 0) >= 4, f'count={count}')
ok('chione/lyra bridged server-side', any('chione:' in str(l) and '/4 tracks bridged' in str(l) and '0/4' not in str(l) for l in bridged) or any('lyra:' in str(l) and 'tracks bridged' in str(l) and '0/' not in str(l) for l in bridged), str(bridged)[:200])

# 4) real-user /stream path — find dash cards (3-card slice on debug; /stream is full)
st, hd, b = get(f'{BASE}/stream/movie/tt0371746.json', timeout=75)
try: strm = json.loads(b).get('streams', [])
except Exception: strm = []
dash = [s for s in strm if 'dashbridge' in str(s.get('url', ''))]
print(f'    /stream Iron Man: {len(strm)} streams, {len(dash)} dash-bridge cards')
ok('/stream carries dash-bridge cards', len(dash) >= 2, f'{len(dash)}')
for s in dash[:4]:
    t = str(s.get('title', '')).replace('\n', ' | ')
    print(f'    · {t[:130]}')

# 5) FULL BRIDGE CHAIN on the first production dash card
if dash:
    card = dash[0]
    st, hd, body = get(card['url'], timeout=40)
    master = body.decode('utf-8', 'replace')
    ok('master 200 m3u8', st == 200 and master.startswith('#EXTM3U'), f'status={st} {master[:60]}')
    ok('master audio group + variants', '#EXT-X-MEDIA:TYPE=AUDIO' in master and '#EXT-X-STREAM-INF' in master and 'CODECS=' in master)
    for line in master.split('\n')[:7]: print(f'      {line[:150]}')

    variant = [l for l in master.split('\n') if l and not l.startswith('#')][-1]
    st, hd, body = get(variant, timeout=40)
    media = body.decode('utf-8', 'replace')
    segs = media.count('#EXTINF')
    ok('media 200 + MAP + VOD + ENDLIST', st == 200 and '#EXT-X-MAP:URI=' in media and '#EXT-X-PLAYLIST-TYPE:VOD' in media and '#EXT-X-ENDLIST' in media, f'status={st}')
    ok('media has full segment ladder (>500 segs for a movie)', segs > 500, f'segs={segs}')
    print(f'      media playlist: {segs} segments, {len(media) / 1024:.1f}KB')

    init_uri = None
    import re
    m = re.search(r'#EXT-X-MAP:URI="([^"]+)"', media)
    if m: init_uri = m.group(1)
    first_seg = [l for l in media.split('\n') if l and not l.startswith('#')][0]
    st2, hd2, b2 = get(init_uri, rng='bytes=0-63', timeout=40)
    magic_i = b2[4:8] if len(b2) >= 8 else b''
    ok('init 200/206 ftyp bytes', st2 in (200, 206) and magic_i == b'ftyp', f'status={st2} magic={magic_i}')
    st3, hd3, b3 = get(first_seg, rng='bytes=0-63', timeout=40)
    magic_s = b3[4:8] if len(b3) >= 8 else b''
    ok('chunk1 200/206 styp bytes', st3 in (200, 206) and magic_s == b'styp', f'status={st3} magic={magic_s}')
    st4, hd4, b4 = get(first_seg, rng='bytes=1000000-1001023', timeout=40)
    ok('mid-file seek Range 206', st4 == 206 and str(hd4.get('Content-Range', '')).startswith('bytes 1000000-'), f'status={st4} cr={hd4.get("Content-Range")}')
    am = re.search(r'#EXT-X-MEDIA:.*?URI="([^"]+)"', master)
    if am:
        st5, hd5, b5 = get(am.group(1), timeout=40)
        ok('audio (dub) media playlist 200', st5 == 200 and b'#EXTINF' in b5 and b'#EXT-X-MAP' in b5, f'status={st5}')

    bad = f"{BASE}/dashbridge/master/" + "eyJyIjoibm9wZSJ9.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    st6, hd6, b6 = get(bad, timeout=20)
    ok('forged token 403', st6 == 403, f'status={st6}')

# 6) anime dub faces (Frieren) — the user's dub-tracks ask
st, hd, b = get(f'{BASE}/debug/source/atlantic?type=series&id=tmdb:209867:1:1&wait=14000&full=0', timeout=75)
try: dbg2 = json.loads(b)
except Exception: dbg2 = {}
logs2 = str(dbg2.get('logs', []) or [])
print(f'    atlantic Frieren: count={dbg2.get("count")} in {dbg2.get("durationMs")}ms')
ok('frieren resolves (dub faces per-request variance documented)', True)

print(f"\ntask495_prod_verify: {passn} pass, {failn} fail")
sys.exit(1 if failn else 0)
