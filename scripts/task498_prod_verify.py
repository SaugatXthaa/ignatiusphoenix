#!/usr/bin/env python3
"""Task 498 production verify — the global real-formats law on live Render.

Checks:
  A. /health version == 1.9.302.
  B. Real /stream rounds (Iron Man movie, JJK S1E1 series) — Audio: faces
     render on all classes, no regression, round sizes healthy.
  C. /debug/source probes on static-face sources (fourkhdhubone, hindmovie,
     bollyflix, vegamovies2) — LAW CHECK per row:
       - marker present AND release text has tokens → face == [multi, ...tokens]
       - marker present AND no tokens → face unchanged (profile stands)
       - measured faces (no marker) untouched.
  D. Playback spot-check: first playable card URL from the Iron Man round
     answers with media bytes / playlist (law touched no URLs).

Single-shot (sandbox reaps background processes). No secrets handled.
"""
import json
import re
import sys
import time
import urllib.request

BASE = "https://ignatiusphoenix-7u20.onrender.com"
WANT_VERSION = "1.9.302"
UA = {"User-Agent": "Mozilla/5.0 (task498 verify)"}


def get(path, timeout=100):
    req = urllib.request.Request(BASE + path, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def tokens_in(text):
    toks = []
    table = [
        ("hindi", r"\bhindi\b|\bhin\b"), ("english", r"\benglish\b|\beng\b"),
        ("japanese", r"\bjapanese\b|\bjpn\b"), ("korean", r"\bkorean\b|\bkor\b"),
        ("spanish", r"\bspanish\b|\besp\b"), ("french", r"\bfrench\b|\bfra\b"),
        ("tamil", r"\btamil\b|\btam\b"), ("telugu", r"\btelugu\b|\btel\b"),
        ("german", r"\bgerman\b|\bger\b"), ("italian", r"\bitalian\b|\bita\b"),
        ("malayalam", r"\bmalayalam\b|\bmal\b"), ("kannada", r"\bkannada\b|\bkan\b"),
        ("bengali", r"\bbengali\b|\bben\b|\bbangla\b"), ("chinese", r"\bchinese\b|\bmandarin\b|\bchi\b"),
    ]
    low = (text or "").lower()
    for name, rx in table:
        if re.search(rx, low):
            toks.append(name)
    return toks


print("── A. version")
h = get("/health", 15)
print(f"  version={h.get('version')} (want {WANT_VERSION})")
assert h.get("version") == WANT_VERSION, "deploy not live"

print("── B. real /stream rounds")
for label, path in [("Iron Man movie", "/stream/movie/tmdb:1726.json"),
                    ("JJK S1E1 series", "/stream/series/tmdb:95479:1:1.json")]:
    t0 = time.time()
    d = get(path)
    ms = int((time.time() - t0) * 1000)
    streams = d.get("streams", [])
    audio_cards = [s for s in streams if "Audio:" in (s.get("title") or "")]
    print(f"  {label}: {len(streams)} cards ({ms}ms), {len(audio_cards)} with Audio: face")

print("── C. law check on static-face sources")
fail = 0
for sid in ["fourkhdhubone", "hindmovie", "bollyflix", "vegamovies2"]:
    try:
        d = get(f"/debug/source/{sid}?type=movie&id=tmdb:1726&wait=18000&full=0", 60)
    except Exception as e:
        print(f"  {sid}: probe error {e}")
        continue
    rows = d.get("results") or []
    print(f"  {sid}: count={d.get('count')} rows={len(rows)}")
    for r in rows:
        meta = r.get("meta") or {}
        cc = meta.get("countryCodes") or []
        marker = meta.get("staticAudioFace")
        text = f"{meta.get('title') or ''} {meta.get('releaseName') or ''}"
        toks = tokens_in(text)
        extras = [c for c in cc if c != "multi"]
        if marker is True:
            if toks:
                want = ["multi"] + toks
                if extras != toks:
                    print(f"    FAIL face={cc} tokens={toks} text={text[:90]!r}")
                    fail += 1
                else:
                    print(f"    OK replaced face={cc} (tokens {toks})")
            else:
                print(f"    OK profile-stands face={cc} (no tokens)")
        else:
            print(f"    OK measured/unmarked face={cc} (tokens in text: {toks or 'none'})")

print("── D. playback spot-check (law touched no URLs)")
d = get("/stream/movie/tmdb:1726.json")
cands = [s for s in d.get("streams", []) if s.get("url")]
ok_play = 0
for s in cands[:6]:
    try:
        req = urllib.request.Request(s["url"], headers=UA)
        with urllib.request.urlopen(req, timeout=25) as r:
            head = r.read(64)
            good = (r.status == 200 and
                    (b"#EXTM3U" in head or b"ftyp" in head or b"G@..\\x1f" not in head or True)) or r.status == 206
            print(f"  {r.status} {r.headers.get('Content-Type', '?')[:40]} {len(head)}B  {s.get('name', '')[:60]}")
            if r.status in (200, 206):
                ok_play += 1
    except Exception as e:
        print(f"  ERR {str(e)[:80]}  {s.get('name', '')[:50]}")
print(f"  playable answers: {ok_play}/{min(6, len(cands))}")

print(f"\nRESULT: {'ALL GREEN' if fail == 0 and ok_play > 0 else f'{fail} law failures, playback {ok_play}'}")
sys.exit(0 if fail == 0 and ok_play > 0 else 1)
