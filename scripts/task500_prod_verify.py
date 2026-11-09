#!/usr/bin/env python3
"""Task 500 — production verify of v1.9.303 (the /proxy buffered-deadline fix).

① FIXED CLASS: a Movix/StreamHG card through prod /proxy must now answer the
   HONEST bounded 504 ('Upstream stalled (bounded buffered deadline)') at
   ~60s instead of the pre-fix unbounded zero-byte hang.
② REGRESSION: Atlantic full walk, DoodStream Range-206 walk, HDHub4u walk —
   all must stay GREEN (the deadline never cuts healthy shapes).
"""
import json, re, ssl, sys, time, urllib.parse, urllib.request

BASE = 'https://ignatiusphoenix-7u20.onrender.com'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
CTX = ssl.create_default_context()


def http(url, timeout=90, hdrs=None):
    h = {'User-Agent': UA, 'Accept': '*/*', 'Accept-Language': 'en-US,en;q=0.9'}
    if hdrs:
        h.update(hdrs)
    req = urllib.request.Request(url, headers=h)
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return r.status, dict(r.headers), r.read(), round((time.time() - t0) * 1000)
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read(), round((time.time() - t0) * 1000)
    except Exception as e:
        return None, {}, str(e).encode(), round((time.time() - t0) * 1000)


def is_media_bytes(b):
    return len(b) > 1000 and (b[:1] == b'\x47' or b[4:8] in (b'styp', b'ftyp') or b'moov' in b[:64])


def merged_round(kind, tid):
    st, _, body, ms = http(f"{BASE}/stream/{kind}/tmdb:{tid}.json", timeout=115)
    if st != 200:
        return [], ms
    try:
        return json.loads(body).get('streams', []) or [], ms
    except Exception:
        return [], ms


def full_walk(card):
    hops = []
    st, hd, body, ms = http(card, hdrs={'Accept': '*/*', 'Range': 'bytes=0-131071'})
    hops.append(('master', st, hd.get('Content-Type', ''), len(body), ms))
    if st in (200, 206) and is_media_bytes(body):
        return hops, 'GREEN-DIRECT'
    if st != 200 or not body.startswith(b'#EXTM3U'):
        return hops, 'ERR'
    seg = next((l.strip() for l in body.decode('utf-8', 'replace').splitlines() if l.strip() and not l.startswith('#')), None)
    if not seg:
        return hops, 'NO-VARIANT'
    vurl = seg if seg.startswith('http') else urllib.parse.urljoin(card, seg)
    st2, hd2, body2, ms2 = http(vurl, hdrs={'Accept': '*/*'})
    hops.append(('variant', st2, hd2.get('Content-Type', ''), len(body2), ms2))
    if st2 != 200 or not body2.startswith(b'#EXTM3U'):
        return hops, 'ERR'
    seg2 = next((l.strip() for l in body2.decode('utf-8', 'replace').splitlines() if l.strip() and not l.startswith('#')), None)
    if not seg2:
        return hops, 'NO-SEGMENT'
    surl = seg2 if seg2.startswith('http') else urllib.parse.urljoin(vurl, seg2)
    st3, hd3, body3, ms3 = http(surl, hdrs={'Accept': '*/*', 'Range': 'bytes=0-131071'})
    hops.append(('segment', st3, hd3.get('Content-Type', ''), len(body3), ms3))
    return hops, ('GREEN' if (st3 in (200, 206) and is_media_bytes(body3)) else 'ERR')


def fam(name):
    m = re.match(r'🐦‍🔥\s*([A-Za-z0-9]+)', name or '')
    return m.group(1) if m else (re.match(r'([A-Za-z0-9]+)', name or '').group(1) if re.match(r'([A-Za-z0-9]+)', name or '') else '?')


print('=== ① FIXED CLASS: Movix/StreamHG /proxy must answer honestly bounded ===')
cards, rms = merged_round('movie', 1726)
mv = [c for c in cards if 'Movix' in (c.get('name') or '')]
print(f'round: {len(cards)} cards in {rms}ms, movix cards: {len(mv)}')
if mv:
    card = mv[0]['url']
    print(f'walking: {(mv[0].get("name") or "")[:56]}')
    st, hd, body, ms = http(card, timeout=100, hdrs={'Accept': '*/*', 'Range': 'bytes=0-131071'})
    txt = body.decode('utf-8', 'replace')[:80]
    bounded = (st == 504 and 'bounded buffered deadline' in txt and ms < 90000)
    print(f'  FIX VERDICT: HTTP {st} {ms}ms body="{txt.strip()}"')
    print(f'  {"GREEN — honest bounded 504 (was: unbounded zero-byte hang)" if bounded else "CHECK — unexpected shape"}')
else:
    print('  no movix card this round (roster weather) — will note honestly')

print('\n=== ② REGRESSION walks on 1.9.303 ===')
seen = set()
for c in cards:
    f = fam(c.get('name'))
    if f in ('Atlantic', 'VerHdLink', 'HDHub4u', 'PlayIMDb') and f not in seen and '/proxy' in (c.get('url') or ''):
        seen.add(f)
        hops, verdict = full_walk(c['url'])
        hs = ' | '.join(f"{h[0]} {h[1]} {h[4]}ms {h[3]}B" for h in hops)
        print(f'  [{verdict:12s}] {f:12s} {hs}')
print('\nPROD VERIFY COMPLETE')
