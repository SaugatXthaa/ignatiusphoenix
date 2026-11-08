#!/usr/bin/env python3
"""Task 496b: (a) re-draw failed rosters incl. a cache-buster draw to split
CF-error-cache vs origin per-title failure; (b) full track objects for the
bridged titles so dashTrackPick can be replicated for exact face names."""
import json, ssl, sys, time, urllib.parse, urllib.request

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
CTX = ssl.create_default_context()

ALL = [
    {'id': 209867, 'title': "Frieren: Beyond Journey's End", 'year': 2023},
    {'id': 127532, 'title': 'Solo Leveling', 'year': 2024},
    {'id': 95479,  'title': 'Jujutsu Kaisen', 'year': 2020},
    {'id': 85937,  'title': 'Demon Slayer: Kimetsu no Yaiba', 'year': 2019},
    {'id': 120089, 'title': 'SPY x FAMILY', 'year': 2022},
    {'id': 63926,  'title': 'One Punch Man', 'year': 2015},
    {'id': 1429,   'title': 'Attack on Titan', 'year': 2013},
    {'id': 240411, 'title': 'Dan Da Dan', 'year': 2024},
    {'id': 203737, 'title': 'Oshi no Ko', 'year': 2023},
    {'id': 88803,  'title': 'Vinland Saga', 'year': 2019},
    {'id': 114410, 'title': 'Chainsaw Man', 'year': 2022},
    {'id': 65942,  'title': 'Re:Zero - Starting Life in Another World', 'year': 2016},
    {'id': 94664,  'title': 'Mushoku Tensei: Jobless Reincarnation', 'year': 2021},
    {'id': 65930,  'title': 'My Hero Academia', 'year': 2016},
]
FAILED = [0, 1, 4, 5, 7, 8, 12]   # titles whose roster draws 502'd twice
BRIDGED = [2, 3, 6, 9, 10, 11]    # titles that bridged tracks from Render


def get(url, timeout=32):
    h = {'User-Agent': UA, 'Accept': 'application/json, */*',
         'Origin': 'https://atlantic.bz', 'Referer': 'https://atlantic.bz/',
         'Accept-Language': 'en-US,en;q=0.9'}
    req = urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()
    except Exception as e:
        return None, {}, str(e).encode()


def q_for(t, bust=False):
    q = urllib.parse.urlencode({'type': 'tv', 'tmdbId': str(t['id']), 'title': t['title'],
                                'year': str(t['year']), 'season': '1', 'episode': '1'})
    if bust:
        q += '&cb=' + str(int(time.time() * 1000))
    return f'https://dash.hls.lol/resolve?{q}'


def tracks_of(body):
    try:
        return json.loads(body).get('tracks') or []
    except Exception:
        return []


mode = sys.argv[1] if len(sys.argv) > 1 else 'all'

if mode in ('failed', 'all'):
    print('== A) failed-title re-draws (2 plain + 1 cache-busted) ==')
    res = {}
    for i in FAILED:
        t = ALL[i]
        draws = []
        for bust in (False, False, True):
            st, hd, body = get(q_for(t, bust=bust))
            if st in (502, 504):
                time.sleep(0.4)
                st2, hd, body = get(q_for(t, bust=bust))
                draws.append({'bust': bust, 's1': st, 's2': st2, 'tracks': len(tracks_of(body))})
            else:
                draws.append({'bust': bust, 's1': st, 's2': None, 'tracks': len(tracks_of(body))})
            time.sleep(1.2)
        res[i] = draws
        print(f"[{i:2d}] {t['title'][:38]:40s} " + ' | '.join(
            f"bust={int(d['bust'])} {d['s1']}{('/' + str(d['s2'])) if d['s2'] else ''} t={d['tracks']}" for d in draws))
        time.sleep(1.0)
    json.dump(res, open('/tmp/task496_failed_redraw.json', 'w'), indent=1)

if mode in ('full', 'all'):
    print('\n== B) full track objects for bridged titles ==')
    out = {}
    for i in BRIDGED:
        t = ALL[i]
        got = None
        for attempt in range(4):
            st, hd, body = get(q_for(t))
            if st in (502, 504):
                time.sleep(0.4)
                st, hd, body = get(q_for(t))
            tr = tracks_of(body)
            if st == 200 and tr:
                got = tr
                break
            time.sleep(1.5)
        if got is None:
            print(f"[{i:2d}] {t['title'][:38]:40s} could not draw roster ({st})")
            continue
        out[i] = {'title': t['title'], 'tracks': [
            {'mode': x.get('mode'), 'lang': x.get('lang'), 'quality': x.get('quality'), 'kind': x.get('kind')}
            for x in got]}
        print(f"[{i:2d}] {t['title'][:38]:40s} tracks={len(got)}")
        for x in got:
            print(f"      {x.get('mode'):8s} {str(x.get('lang')):18s} q={x.get('quality')}")
        time.sleep(1.2)
    json.dump(out, open('/tmp/task496_full_tracks.json', 'w'), indent=1)
    print('\nsaved /tmp/task496_failed_redraw.json + /tmp/task496_full_tracks.json')
