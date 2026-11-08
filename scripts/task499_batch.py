#!/usr/bin/env python3
"""Task 499: queued-batch re-verification on live 1.9.302 (labels-only formatter law,
Atlantic/Nexa ship status, Antarctica >100 count bar, fresh 14-title anime-slate re-sample).

Zero code change expected — this is the Task-425-style stale-queued-note re-verify pass.
All probes are read-only production measurements.

Subcommands:
  labels      merged /stream Iron Man round -> card names (provider-first law) + Audio faces
  atlwalk     walk a saved atlantic card URL through prod /proxy (master->variant->segment)
  nexa        isolated /debug/source/nexa probes (movie + anibridge anime) + monitor rows
  count A|B|C Antarctica count sweep (Task-492 vector set), chunks A/B/C
  playcheck   direct 206 playability on 14 collected pixeldrain urls
  roster A|B  fresh site rosters (chione/lyra) for the 14-title slate, chunks A/B
  render A|B|C  3 x /debug/source/atlantic rounds per title, chunks A/B/C
  faces T1,T2 merged /stream rounds for anime titles -> atlantic dash-card faces
"""
import json, re, ssl, sys, time, urllib.parse, urllib.request

BASE = 'https://ignatiusphoenix-7u20.onrender.com'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
CTX = ssl.create_default_context()

sys.path.insert(0, '/home/z/my-project/phoenix-analysis/scripts')
import task496_chione_dub_sample as T496  # the 14-title table + samplers

ROSTER_F = '/tmp/task499_site_roster.json'
RENDER_F = '/tmp/task499_render_rounds.jsonl'
COUNT_F = '/tmp/task499_count.jsonl'
LABELS_F = '/tmp/task499_labels.json'
FACES_F = '/tmp/task499_faces.jsonl'

# Task-492 Antarctica vector set (the exact classes the 112-count measured)
OP_SPREAD = [(1, e) for e in (1, 8, 15, 22, 31, 40, 50)] + \
            [(s, 1) for s in (2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 19, 20, 21)] + [(22, 3), (13, 5), (5, 5), (18, 1)]
HOTD = [(3, e) for e in range(1, 9)]
GOT = [(1, e) for e in range(1, 6)]
SOLO = [(1, e) for e in range(1, 5)]
MOVIES = [(1726, 'movie'), (27205, 'movie')]  # Iron Man (16-count), Inception (7-count)

CHUNKS = {
    'A': [(37854, s, e) for (s, e) in OP_SPREAD],
    'B': [(94997, s, e) for (s, e) in HOTD] + [(1399, s, e) for (s, e) in GOT] + [(127532, s, e) for (s, e) in SOLO],
    'C': MOVIES,
    # breadth extension to the Task-492 sweep size (62+ probes): more OP spread
    # vectors + HOTD S1/S2 + the 492-class movie vectors (Dark Knight, Interstellar)
    'D': [(37854, s, e) for (s, e) in ((1, 10), (1, 30), (1, 45), (1, 60), (1, 70), (1, 80),
                                       (2, 5), (3, 5), (4, 5), (5, 1), (6, 5), (9, 5), (10, 5),
                                       (14, 5), (20, 5), (21, 1))]
          + [(94997, 1, 1), (94997, 2, 1), (155, None, None), (157336, None, None), (272, None, None)],
}

T496.ROSTER_F = ROSTER_F
T496.RENDER_F = RENDER_F


def http(url, timeout=32, hdrs=None, method=None):
    h = {'User-Agent': UA, 'Accept': 'application/json, */*',
         'Accept-Language': 'en-US,en;q=0.9'}
    if hdrs:
        h.update(hdrs)
    req = urllib.request.Request(url, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()
    except Exception as e:
        return None, {}, str(e).encode()


def stream_round(kind, tid, wait=0):
    u = f"{BASE}/stream/{kind}/tmdb:{tid}.json"
    st, hd, body = http(u, timeout=140)
    if st != 200:
        return {'status': st, 'cards': []}
    try:
        d = json.loads(body)
    except Exception:
        return {'status': st, 'cards': [], 'err': 'unparseable'}
    return {'status': st, 'cards': d.get('streams', []) or []}


def audio_face(title):
    if not title:
        return None
    m = re.search(r'Audio:([^·|]+)', title)
    return m.group(1).strip() if m else None


def cmd_labels():
    r = stream_round('movie', 1726)
    cards = r['cards']
    marked = [c for c in cards if '🐦‍🔥' in (c.get('name') or '')]
    bad_order = []
    for c in marked:
        toks = [t.strip() for t in (c.get('name') or '').split('·')]
        if not toks or '🐦‍🔥' not in toks[0] or toks[-1] != 'PhoeniX' \
           or any('PhoeniX' in t for t in toks[:-1]):
            bad_order.append(c.get('name'))
    fam = {}
    for c in cards:
        n = c.get('name') or ''
        m = re.match(r'🐦‍🔥\s*([A-Za-z0-9]+)', n)
        if m:
            fam.setdefault(m.group(1), []).append(c)
    audio_cards = {c.get('name'): audio_face(c.get('title')) for c in cards if audio_face(c.get('title'))}
    out = {
        'status': r['status'], 'total': len(cards), 'marked': len(marked),
        'badOrder': bad_order, 'families': {k: len(v) for k, v in fam.items()},
        'audioFaces': audio_cards,
        'samples': {k: [f"{c.get('name')} :: {(c.get('title') or '')[:120]}" for c in v[:3]] for k, v in fam.items()},
        'all': [{'name': c.get('name'), 'title': (c.get('title') or '')[:200], 'url': c.get('url')} for c in cards],
    }
    json.dump(out, open(LABELS_F, 'w'), indent=1)
    print(f"total={len(cards)} marked={len(marked)} badOrder={len(bad_order)}")
    print(f"families={json.dumps({k: len(v) for k, v in fam.items()})}")
    for n in bad_order[:8]:
        print(f"  BAD-ORDER: {n}")
    print(f"audioFaces({len(audio_cards)}):")
    for k, v in list(audio_cards.items())[:12]:
        print(f"  {k[:70]:70s} => {v}")


def cmd_atlwalk():
    d = json.load(open(LABELS_F))
    cand = [c for c in d['all'] if c['url'] and '/proxy' in c['url']
            and ('helios' in (c['name'] or '').lower() or 'moscow' in (c['name'] or '').lower()
                 or 'silvia' in (c['name'] or '').lower() or 'theia' in (c['name'] or '').lower())]
    if not cand:
        cand = [c for c in d['all'] if c['url'] and '/proxy' in c['url']
                and any(k in (c['name'] or '').lower() for k in ('aphrodite', 'vidbox', 'amnesty'))]
    if not cand:
        print('no atlantic /proxy card found in saved labels run')
        return
    c = cand[0]
    print(f"walking: {c['name']} :: {(c['title'] or '')[:90]}")
    print(f"  url: {c['url'][:110]}...")
    st, hd, body = http(c['url'], timeout=45, hdrs={'Accept': '*/*'})
    print(f"  master: {st} ct={hd.get('Content-Type', '')} bytes={len(body)}")
    if st != 200 or not body.startswith(b'#EXTM3U'):
        print(f"  master FAIL (first 80B: {body[:80]!r})")
        return
    seg = None
    for line in body.decode('utf-8', 'replace').splitlines():
        line = line.strip()
        if line and not line.startswith('#'):
            seg = line
            break
    if not seg:
        print('  master has no variant line?')
        return
    if seg.startswith('http'):
        vurl = seg
    else:
        from urllib.parse import urljoin
        vurl = urljoin(c['url'], seg)
    st2, hd2, body2 = http(vurl, timeout=45, hdrs={'Accept': '*/*'})
    print(f"  variant: {st2} ct={hd2.get('Content-Type', '')} bytes={len(body2)}")
    seg2 = None
    for line in body2.decode('utf-8', 'replace').splitlines():
        line = line.strip()
        if line and not line.startswith('#'):
            seg2 = line
            break
    if seg2:
        surl = seg2 if seg2.startswith('http') else urljoin(vurl, seg2)
        st3, hd3, body3 = http(surl, timeout=45, hdrs={'Accept': '*/*', 'Range': 'bytes=0-131071'})
        ct = hd3.get('Content-Type, ', '') or hd3.get('Content-Type', '')
        ts = (len(body3) > 1000 and (body3[:1] == b'\x47' or body3[4:8] in (b'styp', b'ftyp') or b'moov' in body3[:64]))
        print(f"  segment: {st3} ct={hd3.get('Content-Type', '')} bytes={len(body3)} media={ts}")
        print('  ATL WALK:', 'GREEN' if (st3 in (200, 206) and ts) else 'FAIL')
    else:
        print('  ATL WALK: variant had no segment line')


def cmd_atlprobe():
    # ship-status: isolated atlantic probe on the Iron Man movie vector + /proxy playback walk
    u = f"{BASE}/debug/source/atlantic?type=movie&id=tmdb:1726&wait=18000&full=0"
    st, _, body = http(u, timeout=90)
    print(f"atlantic probe tmdb:1726 -> HTTP {st}")
    if st != 200:
        print(f"  body: {body[:200]!r}")
        return
    try:
        d = json.loads(body)
    except Exception:
        print('  unparseable')
        return
    lanes = {}
    for r2 in d.get('results', []) or []:
        n = (r2.get('meta') or {}).get('title', '') or (r2.get('name') or '')
        m = re.match(r'([A-Za-z]+)', n)
        if m:
            lanes.setdefault(m.group(1), []).append(r2)
    print(f"  count={d.get('count')} lanes={ {k: len(v) for k, v in lanes.items()} }")
    for k, v in lanes.items():
        print(f"    {k}: {v[0].get('meta', {}).get('title', '')[:90]}")
    walkable = [r2 for r2 in (d.get('results') or []) if (r2.get('url') or '').startswith(BASE + '/proxy')]
    if not walkable:
        print('  no /proxy-url card to walk (lane may ship direct urls)')
        walkable = [r2 for r2 in (d.get('results') or []) if r2.get('url')]
    if not walkable:
        print('  NO CARDS — atlantic delivered zero')
        return
    c = walkable[0]
    print(f"  walking: {c.get('meta', {}).get('title', '')[:80]}")
    print(f"    url: {c['url'][:110]}")
    st2, hd2, body2 = http(c['url'], timeout=45, hdrs={'Accept': '*/*'})
    print(f"    hop1: {st2} ct={hd2.get('Content-Type', '')} bytes={len(body2)}")
    if st2 == 200 and body2.startswith(b'#EXTM3U'):
        seg = next((l.strip() for l in body2.decode('utf-8', 'replace').splitlines()
                    if l.strip() and not l.startswith('#')), None)
        if seg:
            vurl = seg if seg.startswith('http') else urllib.parse.urljoin(c['url'], seg)
            st3, hd3, body3 = http(vurl, timeout=45, hdrs={'Accept': '*/*'})
            print(f"    hop2: {st3} ct={hd3.get('Content-Type', '')} bytes={len(body3)}")
            seg2 = next((l.strip() for l in body3.decode('utf-8', 'replace').splitlines()
                         if l.strip() and not l.startswith('#')), None) if st3 == 200 and b'#EXTM3U' in body3 else None
            if seg2:
                surl = seg2 if seg2.startswith('http') else urllib.parse.urljoin(vurl, seg2)
                st4, hd4, body4 = http(surl, timeout=45, hdrs={'Accept': '*/*', 'Range': 'bytes=0-131071'})
                media = len(body4) > 1000 and (body4[:1] == b'\x47' or body4[4:8] in (b'styp', b'ftyp'))
                print(f"    hop3: {st4} ct={hd4.get('Content-Type', '')} bytes={len(body4)} media={media}")
                print('  ATL SHIP-STATUS:', 'GREEN (playable walk)' if (st4 in (200, 206) and media) else 'CHECK')


def cmd_nexa():
    for tid, kind in ((1726, 'movie'), (37854, 'series')):
        u = f"{BASE}/debug/source/nexa?type={kind}&id=tmdb:{tid}" + (':21:5' if kind == 'series' else '')
        st, _, body = http(u, timeout=90)
        n = None
        logs = []
        if st == 200:
            try:
                d = json.loads(body)
                n = d.get('count')
                logs = [str(x)[:160] for x in (d.get('logs') or []) if 'nexa' in str(x).lower()][:4]
            except Exception:
                pass
        print(f"nexa {kind} tmdb:{tid} -> HTTP {st} count={n}")
        for L in logs:
            print(f"    {L}")
        time.sleep(2)
    st, _, body = http(f"{BASE}/api/status", timeout=30)
    if st == 200:
        try:
            d = json.loads(body)
            srcs = d.get('sources') or d.get('providers') or []
            if isinstance(srcs, dict):
                srcs = [{'id': k, **v} for k, v in srcs.items()]
            for s in srcs:
                sid = str(s.get('id') or s.get('source') or '')
                if sid in ('nexa', 'atlantic', 'antarctica'):
                    print(f"monitor {sid}: up={s.get('up', s.get('status'))} uptime={s.get('uptime')} "
                          f"static={s.get('static')} lastCount={s.get('lastCount', s.get('n'))}")
        except Exception as e:
            print(f"/api/status parse: {e}")
    else:
        print(f"/api/status HTTP {st}")


def ant_probe(tid, kind, s=None, e=None):
    if kind == 'movie':
        u = f"{BASE}/debug/source/antarctica?type=movie&id=tmdb:{tid}&wait=16000&full=0"
    else:
        u = f"{BASE}/debug/source/antarctica?type=series&id=tmdb:{tid}:{s}:{e}&wait=16000&full=0"
    st, _, body = http(u, timeout=90)
    rec = {'tmdb': tid, 'kind': kind, 's': s, 'e': e, 'status': st, 'count': None, 'urls': [], 'timedOut': None}
    if st == 200:
        try:
            d = json.loads(body)
            rec['count'] = d.get('count')
            rec['timedOut'] = d.get('timedOut')
            for r2 in d.get('results', []) or []:
                if r2.get('url'):
                    rec['urls'].append(r2['url'])
        except Exception:
            rec['count'] = None
    return rec


def cmd_count(chunk):
    vecs = CHUNKS[chunk]
    recs = []
    try:
        recs = [json.loads(x) for x in open(COUNT_F) if x.strip()]
    except Exception:
        pass
    tot_before = sum(r.get('count') or 0 for r in recs)
    for vec in vecs:
        if len(vec) == 3:
            tid, s, e = vec
            kind = 'series'
        else:
            tid, kind = vec
            s = e = None
        label = f"tmdb:{tid}" + (f":{s}:{e}" if e else "")
        r = ant_probe(tid, kind, s, e)
        r['label'] = label
        recs.append(r)
        print(f"  {label:20s} count={r['count']} timedOut={r['timedOut']} urls+={len(r['urls'])}")
        with open(COUNT_F, 'w') as f:
            for x in recs:
                f.write(json.dumps(x) + '\n')
        time.sleep(1.2)
    tot = sum(r.get('count') or 0 for r in recs)
    print(f"chunk {chunk}: probes={len(vecs)} | running total={tot} (was {tot_before}) across {len(recs)} probes")


def cmd_playcheck():
    recs = [json.loads(x) for x in open(COUNT_F) if x.strip()]
    urls = []
    seen = set()
    for r in recs:
        for u in r.get('urls', []):
            if u not in seen:
                seen.add(u)
                urls.append(u)
    print(f"distinct urls collected: {len(urls)}")
    picks = urls[:14]
    ok = 0
    for u in picks:
        st, hd, body = http(u, timeout=30, hdrs={'Range': 'bytes=0-131071', 'Accept': '*/*'})
        ar = hd.get('Accept-Ranges', '')
        ct = hd.get('Content-Type', '')
        good = st in (200, 206) and len(body) > 1000
        ok += 1 if good else 0
        print(f"  {st} AR={ar or '-'} ct={ct[:30]} bytes={len(body)}  {u[:80]}")
    print(f"playcheck: {ok}/{len(picks)} direct-playable")


ROSTER_CHUNKS = {'A': list(range(0, 7)), 'B': list(range(7, 14))}
RENDER_CHUNKS = {'A': [0, 1, 2, 3, 4], 'B': [5, 6, 7, 8, 9], 'C': [10, 11, 12, 13]}


def cmd_roster(chunk):
    T496.ROSTER_F = ROSTER_F
    out = {}
    try:
        out = json.load(open(ROSTER_F))
    except Exception:
        pass
    for i in ROSTER_CHUNKS[chunk]:
        t = T496.TITLES[i]
        draws = []
        for _ in range(2):
            draws.append(T496.chione_resolve(t))
            time.sleep(1.0)
        best = max(draws, key=lambda d: d['dash'])
        out[str(i)] = {'title': t['title'], 'year': t['year'], 'tmdb': t['id'], 'draws': draws, 'roster': best}
        print(f"[{i:2d}] {t['title'][:40]:42s} status={best['status']} dash={best['dash']} "
              f"orig={best['original']} dubs={best['dubs']} hardsubs={best['hardsubs']}")
        json.dump(out, open(ROSTER_F, 'w'), indent=1)


def cmd_render(chunk):
    T496.RENDER_F = RENDER_F
    T496.render(RENDER_CHUNKS[chunk], rounds=3)


def cmd_faces(args):
    # args: comma-separated slate indices; merged /stream rounds -> atlantic-family faces
    idxs = [int(x) for x in args.split(',')]
    recs = []
    try:
        recs = [json.loads(x) for x in open(FACES_F) if x.strip()]
    except Exception:
        pass
    for i in idxs:
        t = T496.TITLES[i]
        r = stream_round('series', t['id'])
        fam = [c for c in r['cards'] if re.match(r'(Chione|Lyra|Moscow|Silvia|Theia|Aphrodite|Helios|Atlantic|AnimeGG|Vidbox|Abigail|Amnesty)', c.get('name') or '')]
        dash = [c for c in fam if '/dashbridge/' in (c.get('url') or '')]
        rec = {'idx': i, 'title': t['title'], 'total': len(r['cards']), 'atlFam': len(fam),
               'dash': len(dash), 'faces': [{'name': c.get('name'), 'title': (c.get('title') or '')[:160]} for c in fam[:10]]}
        recs.append(rec)
        with open(FACES_F, 'w') as f:
            for x in recs:
                f.write(json.dumps(x) + '\n')
        print(f"[{i:2d}] {t['title'][:36]:38s} total={rec['total']} atlFam={rec['atlFam']} dash={rec['dash']}")
        for f2 in rec['faces']:
            print(f"    {f2['name'][:60]:60s} :: {f2['title'][:110]}")


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    arg = sys.argv[2] if len(sys.argv) > 2 else None
    if cmd == 'labels':
        cmd_labels()
    elif cmd == 'atlwalk':
        cmd_atlwalk()
    elif cmd == 'atlprobe':
        cmd_atlprobe()
    elif cmd == 'nexa':
        cmd_nexa()
    elif cmd == 'count':
        cmd_count(arg or 'A')
    elif cmd == 'playcheck':
        cmd_playcheck()
    elif cmd == 'roster':
        cmd_roster(arg or 'A')
    elif cmd == 'render':
        cmd_render(arg or 'A')
    elif cmd == 'faces':
        cmd_faces(arg or '2,3')
    else:
        print(__doc__)
