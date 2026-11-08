#!/usr/bin/env python3
"""Task 496: sample Chione dub delivery across anime titles.

Layer A (site roster) — direct dash.hls.lol/resolve from sandbox: what dub
faces the SITE has for each title's S1E1 (2 draws, 502/504 retried per lane
law). Layer B (Render delivery) — production /debug/source/atlantic probes:
per-round chione/lyra chosen/bridged counts + decoy flags from the probe's
own console capture, plus exact faces when dash cards land in the 5-slice.

Subcommands:
  siteroster              run layer A for all titles
  render IDS...           run layer B (3 rounds) for title indices
  report                  aggregate both layers into the mapping table
"""
import json, re, ssl, sys, time, urllib.parse, urllib.request

BASE = 'https://ignatiusphoenix-7u20.onrender.com'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
CTX = ssl.create_default_context()

TITLES = [
    {'id': 209867, 'title': "Frieren: Beyond Journey's End", 'year': 2023},
    {'id': 127532, 'title': 'Solo Leveling', 'year': 2024},
    {'id': 95479,  'title': 'Jujutsu Kaisen', 'year': 2020},
    {'id': 85937,  'title': 'Demon Slayer: Kimetsu no Yaiba', 'year': 2019},
    {'id': 120089, 'title': 'Spy x Family', 'year': 2022},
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

ROSTER_F = '/tmp/task496_site_roster.json'
RENDER_F = '/tmp/task496_render_rounds.jsonl'


def http(url, timeout=32, hdrs=None):
    h = {'User-Agent': UA, 'Accept': 'application/json, */*',
         'Origin': 'https://atlantic.bz', 'Referer': 'https://atlantic.bz/',
         'Accept-Language': 'en-US,en;q=0.9'}
    if hdrs:
        h.update(hdrs)
    req = urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()
    except Exception as e:
        return None, {}, str(e).encode()


def chione_resolve(t):
    q = urllib.parse.urlencode({'type': 'tv', 'tmdbId': str(t['id']), 'title': t['title'],
                                'year': str(t['year']), 'season': '1', 'episode': '1'})
    url = f'https://dash.hls.lol/resolve?{q}'
    st, hd, body = http(url)
    if st in (502, 504):  # the lane's own bounded-retry law
        time.sleep(0.4)
        st, hd, body = http(url)
    tracks = []
    if st == 200 and body and body[:1] == b'{':
        try:
            tracks = json.loads(body).get('tracks') or []
        except Exception:
            pass
    dubs = [str(t2.get('lang', '')) for t2 in tracks if t2.get('mode') == 'dub' and t2.get('kind') == 'dash']
    subs = [str(t2.get('lang', '')) for t2 in tracks if t2.get('mode') == 'sub' and t2.get('kind') == 'dash']
    orig = [t2 for t2 in tracks if t2.get('mode') == 'original' and t2.get('kind') == 'dash']
    return {'status': st, 'tracks': len(tracks), 'dash': len(orig) + len(dubs) + len(subs),
            'dubs': dubs, 'hardsubs': subs, 'original': len(orig)}


def siteroster():
    out = {}
    for i, t in enumerate(TITLES):
        draws = []
        for _ in range(2):
            draws.append(chione_resolve(t))
            time.sleep(1.0)
        # roster = the richest draw (site inventory; per-request flap tolerated)
        best = max(draws, key=lambda d: d['dash'])
        out[str(i)] = {'title': t['title'], 'year': t['year'], 'tmdb': t['id'], 'draws': draws, 'roster': best}
        print(f"[{i:2d}] {t['title'][:42]:44s} status={best['status']} dash={best['dash']} "
              f"orig={best['original']} dubs={best['dubs']} hardsubs={best['hardsubs']}")
        with open(ROSTER_F, 'w') as f:
            json.dump(out, f, indent=1)
    print(f"\nroster saved -> {ROSTER_F}")


BRIDGE_RE = re.compile(r'\[Atlantic\] (\w+): (\d+)/(\d+) tracks bridged')


def render_round(t):
    u = (f"{BASE}/debug/source/atlantic?type=series&id=tmdb:{t['id']}:1:1"
         f"&wait=14000&full=0")
    st, _, body = http(u, timeout=90, hdrs={'User-Agent': UA, 'Accept': 'application/json'})
    rec = {'status': st, 'count': None, 'durMs': None, 'timedOut': None,
           'chione': None, 'lyra': None, 'faces': [], 'raw': []}
    if st != 200:
        rec['raw'].append(f'probe HTTP {st}')
        return rec
    try:
        d = json.loads(body)
    except Exception:
        rec['raw'].append('probe body unparseable')
        return rec
    rec['count'] = d.get('count')
    rec['durMs'] = d.get('durationMs')
    rec['timedOut'] = d.get('timedOut')
    for L in d.get('logs', []) or []:
        ls = str(L)
        low = ls.lower()
        if ('chione' in low or 'lyra' in low) and ('fail' in low or 'decoy' in low or 'tracks bridged' in low or low.strip().endswith('ok')):
            rec['raw'].append(ls[:200])
        m = BRIDGE_RE.search(ls)
        if m:
            srv, x, y = m.group(1).lower(), int(m.group(2)), int(m.group(3))
            if srv in ('chione', 'lyra'):
                rec[srv] = {'bridged': x, 'chosen': y, 'decoy': 'decoy' in ls}
    for r in d.get('results', []) or []:
        t2 = (r.get('meta') or {}).get('title', '') or ''
        if t2.startswith(('Chione', 'Lyra')):
            rec['faces'].append(t2)
    return rec


def render(ids, rounds=3):
    seen = []
    if RENDER_F.endswith('.jsonl'):
        try:
            with open(RENDER_F) as f:
                seen = [json.loads(x) for x in f if x.strip()]
        except Exception:
            seen = []
    for i in ids:
        t = TITLES[i]
        for rd in range(rounds):
            rec = render_round(t)
            rec.update({'idx': i, 'title': t['title'], 'round': rd + 1, 'at': time.strftime('%H:%M:%S')})
            seen.append(rec)
            with open(RENDER_F, 'w') as f:
                for x in seen:
                    f.write(json.dumps(x) + '\n')
            c = rec['chione']
            cs = f"chione {c['bridged']}/{c['chosen']}" + (' decoy' if c['decoy'] else '') if c else 'chione —'
            ly = rec['lyra']
            ls = f"lyra {ly['bridged']}/{ly['chosen']}" + (' decoy' if ly['decoy'] else '') if ly else 'lyra —'
            print(f"[{i:2d} r{rd+1}] {t['title'][:34]:36s} count={rec['count']} {rec['durMs']}ms | {cs} | {ls} | faces={len(rec['faces'])}")
            time.sleep(2.0)
    print(f"\nrounds appended -> {RENDER_F} ({len(seen)} total)")


def report():
    roster = json.load(open(ROSTER_F)) if __import__('os').path.exists(ROSTER_F) else {}
    rounds = []
    try:
        with open(RENDER_F) as f:
            rounds = [json.loads(x) for x in f if x.strip()]
    except Exception:
        pass
    print(f"{'idx':>3s} {'title':36s} {'site roster (S1E1)':34s} {'chione rounds bridged':24s} verdict")
    for i, t in enumerate(TITLES):
        rr = [r for r in rounds if r.get('idx') == i]
        ros = roster.get(str(i), {}).get('roster', {})
        ros_s = f"dash={ros.get('dash','?')} dubs={','.join(ros.get('dubs', [])) or '-'}"
        cb = [f"{r['chione']['bridged']}/{r['chione']['chosen']}" if r.get('chione') else '—' for r in rr]
        faces = sorted({f for r in rr for f in r.get('faces', [])})
        print(f"{i:>3d} {t['title'][:36]:36s} {ros_s:34s} {','.join(cb):24s} faces={faces or '-'}")
    # per-round detail tail
    print('\nper-round raw (last 40):')
    for r in rounds[-40:]:
        print(f"  [{r.get('idx'):2d} r{r.get('round')}] {r.get('title','')[:30]:32s} count={r.get('count')} chione={r.get('chione')} lyra={r.get('lyra')} faces={r.get('faces') or '-'}")
        for x in (r.get('raw') or [])[:3]:
            print(f"        {x}")


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'report'
    if cmd == 'siteroster':
        siteroster()
    elif cmd == 'render':
        render([int(x) for x in sys.argv[2:]])
    else:
        report()
