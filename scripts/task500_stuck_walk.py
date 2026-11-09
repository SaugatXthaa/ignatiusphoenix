#!/usr/bin/env python3
"""Task 500: other-servers-stuck follow-ups — production /proxy walk on live 1.9.302.

The owner's stuck-on-loading family was root-caused + fixed across Tasks
486 (WAF-flap retry ladders), 488 (streaming re-issue), 493 (segment-kill CT
carve-out), 497 (resolver bridge wait). This walk re-verifies the USER path
today: fresh merged rounds -> walk /proxy cards from EVERY server family
(master -> variant -> segment) + the /dashbridge chain -> classify
GREEN / HONEST-ERR / STUCK with per-hop durations. Observation-only.

Run: python3 scripts/task500_stuck_walk.py
"""
import json, re, ssl, sys, time, urllib.parse, urllib.request

BASE = 'https://ignatiusphoenix-7u20.onrender.com'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
CTX = ssl.create_default_context()
HOP_BUDGET = 80  # beyond every bounded ladder (66-80s worst) = STUCK


def http(url, timeout=HOP_BUDGET, hdrs=None):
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


def merged_round(kind, tid):
    st, _, body, ms = http(f"{BASE}/stream/{kind}/tmdb:{tid}.json", timeout=115)
    if st != 200:
        return st, [], ms
    try:
        return st, json.loads(body).get('streams', []) or [], ms
    except Exception:
        return st, [], ms


def family(name):
    m = re.match(r'🐦‍🔥\s*([A-Za-z0-9]+)', name or '')
    if m:
        return m.group(1)
    m = re.match(r'([A-Za-z0-9]+)', name or '')
    return m.group(1) if m else '?'


def is_media_bytes(b):
    return len(b) > 1000 and (b[:1] == b'\x47' or b[4:8] in (b'styp', b'ftyp') or b'moov' in b[:64])


def walk_card(card):
    """master -> variant -> segment through prod /proxy, in the REAL PLAYER
    SHAPE: hop1 always carries Range (an mp4 card answers 206 + 128KB; an
    m3u8 master answers 200 + playlist). The un-ranged full-GET shape makes
    the probe ingest a whole mp4 at upstream throttle rate (~66s IncompleteRead)
    — an instrument artifact, NOT product behavior (players always Range).
    Returns hops + verdict."""
    hops = []
    url = card.get('url') or ''
    st, hd, body, ms = http(url, hdrs={'Accept': '*/*', 'Range': 'bytes=0-131071'})
    hops.append(('master', st, hd.get('Content-Type', ''), len(body), ms))
    if st in (200, 206) and is_media_bytes(body):
        return hops, 'GREEN-DIRECT'
    if st != 200 or not body.startswith(b'#EXTM3U'):
        return hops, ('HONEST-ERR' if (st is not None and ms < HOP_BUDGET * 1000) else 'STUCK')
    lines = [l.strip() for l in body.decode('utf-8', 'replace').splitlines()]
    seg = next((l for l in lines if l and not l.startswith('#')), None)
    if not seg:
        return hops, 'NO-VARIANT'
    vurl = seg if seg.startswith('http') else urllib.parse.urljoin(url, seg)
    st2, hd2, body2, ms2 = http(vurl, hdrs={'Accept': '*/*'})
    hops.append(('variant', st2, hd2.get('Content-Type', ''), len(body2), ms2))
    if st2 != 200 or not body2.startswith(b'#EXTM3U'):
        return hops, ('HONEST-ERR' if ms2 < HOP_BUDGET * 1000 else 'STUCK')
    lines2 = [l.strip() for l in body2.decode('utf-8', 'replace').splitlines()]
    seg2 = next((l for l in lines2 if l and not l.startswith('#')), None)
    if not seg2:
        return hops, 'NO-SEGMENT'
    surl = seg2 if seg2.startswith('http') else urllib.parse.urljoin(vurl, seg2)
    st3, hd3, body3, ms3 = http(surl, hdrs={'Accept': '*/*', 'Range': 'bytes=0-131071'})
    hops.append(('segment', st3, hd3.get('Content-Type', ''), len(body3), ms3))
    if st3 in (200, 206) and is_media_bytes(body3):
        return hops, 'GREEN'
    return hops, ('HONEST-ERR' if ms3 < HOP_BUDGET * 1000 else 'STUCK')


def main():
    # ── ① movie vector: Iron Man merged round → /proxy cards across families ──
    st, cards, ms = merged_round('movie', 1726)
    print(f"Iron Man merged round: HTTP {st} {len(cards)} cards in {ms}ms")
    proxy_cards = [c for c in cards if '/proxy' in (c.get('url') or '')]
    fams = {}
    for c in proxy_cards:
        fams.setdefault(family(c.get('name')), []).append(c)
    print(f"/proxy cards: {len(proxy_cards)} across families: {json.dumps({k: len(v) for k, v in fams.items()})}")

    picks = []
    for f, lst in fams.items():
        picks.extend(lst[:2])  # up to 2 per family
    picks = picks[:12]

    results = []
    for c in picks:
        hops, verdict = walk_card(c)
        results.append({'fam': family(c.get('name')), 'name': (c.get('name') or '')[:60],
                        'title': (c.get('title') or '')[:60], 'hops': hops, 'verdict': verdict})
        hs = ' | '.join(f"{h[0]} {h[1]} {h[4]}ms {h[3]}B" for h in hops)
        print(f"  [{verdict:12s}] {family(c.get('name')):14s} {hs}")
        time.sleep(0.5)

    # ── ② series vector: JJK → dashbridge chain through prod ──
    st2, cards2, ms2 = merged_round('series', 209867)
    print(f"\nJJK merged round: HTTP {st2} {len(cards2)} cards in {ms2}ms")
    dash_cards = [c for c in cards2 if '/dashbridge/' in (c.get('url') or '')]
    print(f"dashbridge cards: {len(dash_cards)}")
    for c in dash_cards[:2]:
        hops, verdict = walk_card(c)
        results.append({'fam': 'Chione(dashbridge)', 'name': (c.get('name') or '')[:60],
                        'title': (c.get('title') or '')[:60], 'hops': hops, 'verdict': verdict})
        hs = ' | '.join(f"{h[0]} {h[1]} {h[4]}ms {h[3]}B" for h in hops)
        print(f"  [{verdict:12s}] dashbridge    {((c.get('title') or '')[:48]):48s} {hs}")
        time.sleep(0.5)

    # ── verdict ──
    greens = sum(1 for r in results if r['verdict'] == 'GREEN')
    direct = sum(1 for r in results if r['verdict'] == 'GREEN-DIRECT')
    honest = sum(1 for r in results if r['verdict'] == 'HONEST-ERR')
    stuck = sum(1 for r in results if r['verdict'] == 'STUCK')
    slow = [(r['fam'], h) for r in results for h in r['hops'] if h[4] > 20000]
    print(f"\nWALK VERDICT: {greens} GREEN + {direct} GREEN-DIRECT + {honest} HONEST-ERR, "
          f"{stuck} STUCK, hops>20s: {len(slow)}")
    for f, h in slow:
        print(f"  slow hop: {f} {h[0]} {h[4]}ms")
    json.dump(results, open('/tmp/task500_stuck_walk.json', 'w'), indent=1)
    print("saved -> /tmp/task500_stuck_walk.json")


if __name__ == '__main__':
    main()
