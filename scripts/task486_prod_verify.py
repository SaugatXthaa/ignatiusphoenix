#!/usr/bin/env python3
"""Task 486 post-deploy production verification (v1.9.281) — real-user flow.
A) r3 on PROD: One Piece S21E5 via /debug/source/nexa → anilist lanes.
B) Real /stream movie (Iron Man) → convergence + NEW name format on nexa cards.
C) /proxy walk of a prod nexa card (master→variant→segment) with retry ladders live.
D) Atlantic resolve + walk.
E) /configure + /manifest sanity.
"""
import json, time, urllib.request, urllib.error, urllib.parse, ssl

PROD = "https://ignatiusphoenix-7u20.onrender.com"
OUT = "/tmp/task486_prod_verify.json"
CTX = ssl.create_default_context()
R = {}

def get(url, timeout=75, headers=None, rng=None, read=65536):
    h = {"Accept": "application/json", "User-Agent": "Mozilla/5.0"}
    if headers: h.update(headers)
    if rng: h["Range"] = rng
    req = urllib.request.Request(url, headers=h)
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return {"http": r.status, "ct": r.headers.get("content-type", ""), "ms": round((time.time()-t0)*1000), "body": r.read(read)}
    except urllib.error.HTTPError as e:
        return {"http": e.code, "ct": e.headers.get("content-type", ""), "ms": round((time.time()-t0)*1000), "body": e.read(read)}
    except Exception as e:
        return {"http": -1, "ct": "", "ms": round((time.time()-t0)*1000), "body": str(e)[:200].encode()}

def kind(r):
    b = r.get("body") or b""
    if b[:7] == b"#EXTM3U": return "m3u8"
    if b[:15] == b"<!DOCTYPE html>" or b[:5] == b"<html" or b[:2] == b"<!": return "html"
    if b[:1] == b"\x47": return "mpegts"
    if b[:8] == b"\x89PNG\r\n\x1a\n": return "png-disguised"
    if not b: return "empty"
    return f"other({r.get('ct','')})"

def dbg(sid, typ, rawid, wait=30000):
    r = get(f"{PROD}/debug/source/{sid}?type={typ}&id={rawid}&wait={wait}&full=1", timeout=95)
    try:
        d = json.loads((r["body"] or b"{}").decode("utf-8", "replace"))
        cards = []
        for s in (d.get("results") or []):
            m = s.get("meta", {})
            cards.append({"title": m.get("title", ""), "server": m.get("serverName", ""),
                          "url": s.get("url", ""), "desc": m.get("description", "")[:80]})
        return {"count": d.get("count"), "err": d.get("error"), "dur": d.get("durationMs"), "cards": cards}
    except Exception as e:
        return {"parse": str(e)[:150], "head": (r.get("body") or b"")[:200].decode("utf-8", "replace")}

# ---- A) r3 on PROD: One Piece S21E5 ----
print("=== A) One Piece S21E5 (r3 anibridge on prod) ===")
op = dbg("nexa", "series", "tmdb:37854:21:5")
print(f"count={op.get('count')} dur={op.get('dur')}ms")
for c in op.get("cards", [])[:10]:
    print(f"  [{c['server']}] {c['title'][:70]} | {c['desc'][:60]}")
R["op_s21e5"] = op
anime_lanes = [c for c in op.get("cards", []) if any(s in (c["server"] or "").lower() for s in ("kyoto", "tokyo", "hokkaido", "fuji"))]
print(f"anilist lanes: {len(anime_lanes)} -> {[c['server'] for c in anime_lanes]}")
R["r3_lanes"] = len(anime_lanes)

# ---- C) walk a prod nexa card (kyoto if present, else first) ----
print("=== C) prod /proxy walk (nexa card) ===")
target = anime_lanes[0] if anime_lanes else (op.get("cards") or [{}])[0]
walk = {}
if target.get("url"):
    m = get(target["url"], timeout=60)
    walk["master"] = {"http": m["http"], "kind": kind(m), "ms": m["ms"]}
    print(f"  master: {m['http']}/{kind(m)} {m['ms']}ms")
    if kind(m) == "m3u8":
        body = (m["body"] or b"").decode("utf-8", "replace")
        line = next((l.strip() for l in body.splitlines() if l.strip() and not l.startswith("#")), "")
        if line:
            vurl = urllib.parse.urljoin(PROD + "/", line) if line.startswith("/") else line
            v = get(vurl, timeout=60)
            walk["variant"] = {"http": v["http"], "kind": kind(v), "ms": v["ms"]}
            print(f"  variant: {v['http']}/{kind(v)} {v['ms']}ms")
            if kind(v) == "m3u8":
                vb = (v["body"] or b"").decode("utf-8", "replace")
                seg = next((l.strip() for l in vb.splitlines() if l.strip() and not l.startswith("#")), "")
                if seg:
                    surl = seg if seg.startswith("http") else urllib.parse.urljoin(vurl, seg)
                    s = get(surl, timeout=70, rng="bytes=0-2047")
                    walk["segment"] = {"http": s["http"], "kind": kind(s), "ms": s["ms"], "len": len(s.get("body") or b"")}
                    print(f"  segment: {s['http']}/{kind(s)} {s['ms']}ms len={len(s.get('body') or b'')}")
R["walk"] = walk

# ---- B) real /stream movie (Iron Man) ----
print("=== B) real /stream movie tt0371746 ===")
r = get(f"{PROD}/stream/movie/tt0371746.json", timeout=75)
try:
    d = json.loads((r["body"] or b"{}").decode("utf-8", "replace"))
    cards = d.get("streams", [])
    nexa_cards = [s for s in cards if "nexa" in json.dumps(s).lower()]
    print(f"  cards={len(r['http'] and len(cards))} nexa={len(nexa_cards)}")
    for s in nexa_cards[:4]:
        print(f"    name={s.get('name','')[:60]}")
    R["movie"] = {"http": r["http"], "cards": len(cards), "nexa": len(nexa_cards),
                  "nexa_names": [s.get("name", "")[:60] for s in nexa_cards[:6]]}
except Exception as e:
    R["movie"] = {"parse": str(e)[:150]}

# ---- D) Atlantic ----
print("=== D) Atlantic Iron Man ===")
atl = dbg("atlantic", "movie", "tt0371746")
print(f"count={atl.get('count')} dur={atl.get('dur')}ms")
for c in atl.get("cards", [])[:3]:
    print(f"  [{c['server'] or '?'}] {c['title'][:60]}")
R["atlantic"] = atl
if atl.get("cards"):
    m = get(atl["cards"][0]["url"], timeout=60)
    print(f"  walk master: {m['http']}/{kind(m)} {m['ms']}ms")
    R["atlantic_walk"] = {"http": m["http"], "kind": kind(m)}

# ---- E) sanity ----
cfg = get(f"{PROD}/configure", timeout=30)
man = get(f"{PROD}/manifest.json", timeout=30)
print(f"=== E) /configure {cfg['http']} | /manifest {man['http']} ===")
R["sanity"] = {"configure": cfg["http"], "manifest": man["http"]}

json.dump(R, open(OUT, "w"), indent=1)
print(f"\nsaved -> {OUT}")
