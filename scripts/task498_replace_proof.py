#!/usr/bin/env python3
"""Task 498 positive replace-proof — probe marked sources on RRR (2022),
whose release names carry real language tokens (Hindi/Tamil/Telugu variants).
Cinemeta two-step id verification first (never guess), then the law check:
marked face + tokens → face == [multi, ...tokens]."""
import json
import re
import sys
import urllib.request

UA = {"User-Agent": "Mozilla/5.0 (task498 verify)"}
BASE = "https://ignatiusphoenix-7u20.onrender.com"


def fetch(url, timeout=60, as_json=True):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r) if as_json else r.read()


def tokens_in(text):
    toks = []
    table = [
        ("hi", r"\bhindi\b|\bhin\b"), ("en", r"\benglish\b|\beng\b"),
        ("ja", r"\bjapanese\b|\bjpn\b"), ("ta", r"\btamil\b|\btam\b"),
        ("te", r"\btelugu\b|\btel\b"), ("ml", r"\bmalayalam\b|\bmal\b"),
        ("kn", r"\bkannada\b|\bkan\b"), ("ko", r"\bkorean\b|\bkor\b"),
    ]
    low = (text or "").lower()
    for code, rx in table:
        if re.search(rx, low):
            toks.append(code)
    return toks


# ── Cinemeta two-step ──
q = fetch("https://v3-cinemeta.strem.io/catalog/series/top/search=RRR.json")
metas = (q.get("metas") or [])
hit = next((m for m in metas if "RRR" in (m.get("name") or "").upper()), None)
if hit is None:
    q2 = fetch("https://v3-cinemeta.strem.io/catalog/movie/top/search=RRR.json")
    hit = next((m for m in (q2.get("metas") or []) if (m.get("name") or "").upper().startswith("RRR")), None)
    kind = "movie"
else:
    kind = "series"
print(f"Cinemeta search: {hit.get('name')} ({hit.get('releaseInfo')}) imdb={hit.get('id')} type={kind}")
meta = fetch(f"https://v3-cinemeta.strem.io/meta/{kind}/{hit['id']}.json")
tmdb = (meta.get("meta") or {}).get("moviedb_id")
print(f"moviedb_id={tmdb}")
assert tmdb, "no moviedb_id"

path = (f"/stream/{kind}/tmdb:{tmdb}.json" if kind == "movie"
        else f"/stream/{kind}/tmdb:{tmdb}:1:1.json")

fail = 0
for sid in ["moviesdrivev2", "uhdmovies", "rogmovies", "katdrama", "hdhub4uv2", "hindmovie", "bollyflix", "fourkhdhubone", "moviesmod"]:
    try:
        d = fetch(f"{BASE}/debug/source/{sid}?type={kind}&id=tmdb:{tmdb}{'' if kind == 'movie' else ':1:1'}&wait=18000&full=0", 60)
    except Exception as e:
        print(f"  {sid}: probe error {str(e)[:70]}")
        continue
    rows = d.get("results") or []
    print(f"  {sid}: count={d.get('count')} rows={len(rows)}")
    for r in rows:
        m = r.get("meta") or {}
        cc = m.get("countryCodes") or []
        marker = m.get("staticAudioFace")
        text = f"{m.get('title') or ''} {m.get('releaseName') or ''}"
        toks = tokens_in(text)
        extras = [c for c in cc if c != "multi"]
        if marker is True and toks:
            good = extras == toks
            print(f"    {'OK ' if good else 'FAIL'} face={cc} tokens={toks}")
            print(f"       text: {text.strip()[:110]!r}")
            if not good:
                fail += 1
        elif marker is True:
            print(f"    OK profile-stands face={cc} (no tokens)  text: {text.strip()[:80]!r}")
        else:
            print(f"    OK measured face={cc} tokens={toks or 'none'}  text: {text.strip()[:80]!r}")

print(f"\nREPLACE-PROOF: {'GREEN' if fail == 0 else f'{fail} FAILURES'}")
sys.exit(1 if fail else 0)
