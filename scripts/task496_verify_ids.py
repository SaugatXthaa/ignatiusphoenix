#!/usr/bin/env python3
"""Task 496: verify anime TMDB ids via Cinemeta search before any Chione sampling.
Never guess ids — each candidate is matched by normalized title + year window."""
import json, re, sys, urllib.parse, urllib.request

CANDIDATES = [
    ("Frieren: Beyond Journey's End", 2023, 209867),  # pre-verified in task495
    ("Solo Leveling", 2024, 127532),                  # pre-verified in task495
    ("Jujutsu Kaisen", 2020, None),
    ("Demon Slayer: Kimetsu no Yaiba", 2019, None),
    ("Spy x Family", 2022, None),
    ("One Punch Man", 2015, None),
    ("Attack on Titan", 2013, None),
    ("Dan Da Dan", 2024, None),
    ("Oshi no Ko", 2023, None),
    ("Vinland Saga", 2019, None),
    ("Chainsaw Man", 2022, None),
    ("Re:Zero - Starting Life in Another World", 2016, None),
    ("Mushoku Tensei: Jobless Reincarnation", 2020, None),
    ("My Hero Academia", 2016, None),
]

def norm(s):
    s = s.lower()
    s = re.sub(r'[^a-z0-9]+', '', s)
    return s

def get(u):
    req = urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)

def search(q):
    url = 'https://v3-cinemeta.strem.io/catalog/series/top/search=' + urllib.parse.quote(q) + '.json'
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r).get('metas', [])

out = []
for title, year, known in CANDIDATES:
    if known:
        out.append({'title': title, 'year': year, 'tmdb': known, 'source': 'task495-verified'})
        print(f"OK   {title} ({year}) tmdb={known} [task495-verified]")
        continue
    try:
        metas = search(title)
    except Exception as e:
        print(f"ERR  {title}: {e}")
        out.append({'title': title, 'year': year, 'tmdb': None, 'error': str(e)})
        continue
    nt = norm(title)
    best = None
    for m in metas[:8]:
        mn = norm(str(m.get('name', '')))
        my = m.get('releaseInfo') or m.get('year') or ''
        myy = None
        m2 = re.match(r'(\d{4})', str(my))
        if m2:
            myy = int(m2.group(1))
        score = 0
        if mn == nt:
            score += 10
        elif nt in mn or mn in nt:
            score += 5
        if myy and abs(myy - year) <= 1:
            score += 3
        if score > 0 and m.get('id'):
            if not best or score > best[0]:
                best = (score, m, myy)
    if best:
        _, m, myy = best
        # Cinemeta search results lack moviedb_id — the FULL meta by imdb carries it.
        try:
            full = get('https://v3-cinemeta.strem.io/meta/series/%s.json' % m['id'])['meta']
            tmdb = full.get('moviedb_id')
        except Exception as e:
            print(f"ERR  {title}: meta fetch {e}")
            out.append({'title': title, 'year': year, 'tmdb': None, 'error': str(e)})
            continue
        if tmdb:
            out.append({'title': title, 'year': year, 'tmdb': int(tmdb),
                        'cinemetaName': full.get('name'), 'cinemetaYear': str(full.get('releaseInfo') or ''),
                        'imdb': m.get('id'), 'source': 'cinemeta-meta-moviedb_id'})
            print(f"OK   {title} ({year}) tmdb={tmdb} cinemeta='{full.get('name')}' rel={full.get('releaseInfo')} imdb={m.get('id')}")
        else:
            out.append({'title': title, 'year': year, 'tmdb': None})
            print(f"MISS {title} ({year}) — meta has no moviedb_id (imdb={m.get('id')})")
    else:
        out.append({'title': title, 'year': year, 'tmdb': None})
        print(f"MISS {title} ({year}) — top: " + '; '.join(f"{m.get('name')}|{m.get('releaseInfo')}|tmdb={m.get('moviedb_id')}" for m in metas[:3]))

with open('/tmp/task496_ids.json', 'w') as f:
    json.dump(out, f, indent=1)
print('\nsaved /tmp/task496_ids.json')
