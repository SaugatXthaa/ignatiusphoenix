#!/usr/bin/env python3
"""Task 486 r1 reproduction: owner reports 403 (CF 'disable Warp VPN' page) on
Atlantic + Nexa/Nova playback and 'other servers stuck buffering'. NO CODE
CHANGES — reproduce exactly what the player experiences:
  resolve cards on prod -> walk card /proxy URL (master->variant->segment)
  -> compare prod plain-undici rung (/debug/rawfetch) + sandbox direct fetch.
"""
import json, time, re, urllib.request, urllib.error, urllib.parse, ssl

PROD = "https://ignatiusphoenix-7u20.onrender.com"
OUT = "/tmp/task486_repro.json"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
CTX = ssl.create_default_context()
results = {}

def get(url, timeout=75, headers=None, rng=None):
    h = {"Accept": "application/json", "User-Agent": UA}
    if headers: h.update(headers)
    if rng: h["Range"] = rng
    req = urllib.request.Request(url, headers=h)
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            body = r.read(65536)
            return {"http": r.status, "ct": r.headers.get("content-type", ""),
                    "ms": round((time.time()-t0)*1000), "body": body}
    except urllib.error.HTTPError as e:
        return {"http": e.code, "ct": e.headers.get("content-type", ""),
                "ms": round((time.time()-t0)*1000), "body": e.read(65536)}
    except Exception as e:
        return {"http": -1, "ct": "", "ms": round((time.time()-t0)*1000), "body": str(e)[:300].encode()}

def head_of(r, n=220):
    b = r.get("body") or b""
    try: s = b[:n].decode("utf-8", "replace")
    except Exception: s = repr(b[:n])
    return s.replace("\n", "\\n")

def classify(r):
    b = r.get("body") or b""
    if b[:7] == b"#EXTM3U": return "m3u8"
    if b[:15] == b"<!DOCTYPE html>" or b[:5] == b"<html" or b[:2] == b"<!": return "html"
    if b[:1] in (b"{", b"["): return "json"
    if b[:4] == b"\x47\x40\x00\x11" or b[:1] == b"\x47": return "mpegts"
    if r.get("ct", "").startswith("video/") or r.get("ct", "") == "application/octet-stream": return "media"
    if r.get("ct", "").startswith("image/"): return "image-disguised"
    return f"other({r.get('ct','')})"

def parse_debug_source(sid, typ, rawid, wait=26000):
    u = f"{PROD}/debug/source/{sid}?type={typ}&id={rawid}&wait={wait}&full=1"
    r = get(u, timeout=90)
    out = {"http": r["http"], "ms": r["ms"]}
    try:
        d = json.loads((r["body"] or b"{}").decode("utf-8", "replace"))
        out["count"] = d.get("count"); out["error"] = d.get("error"); out["dur"] = d.get("durationMs")
        cards = []
        for s in (d.get("results") or [])[:6]:
            url = s.get("url") or ""
            q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            raw = (q.get("url") or [""])[0]
            cards.append({"title": s.get("title", "")[:80], "cardUrl": url,
                          "rawUrl": raw, "rawHost": urllib.parse.urlparse(raw).netloc,
                          "q_referer": (q.get("referer") or [""])[0], "q_hls": (q.get("hls") or [""])[0],
                          "desc": s.get("description", "")[:90]})
        out["cards"] = cards
    except Exception as e:
        out["parse_err"] = str(e)[:200]; out["raw_head"] = head_of(r, 400)
    return out

def walk_card(name, card):
    """Walk the EXACT card URL (prod /proxy) like the player: master->variant->segment."""
    walk = {"name": name, "rawHost": card["rawHost"]}
    m = get(card["cardUrl"], timeout=30)
    walk["master"] = {"http": m["http"], "ct": m["ct"], "kind": classify(m), "head": head_of(m)}
    if walk["master"]["kind"] != "m3u8":
        return walk
    body = (m["body"] or b"").decode("utf-8", "replace")
    # child URLs in a rewritten tree are absolute /proxy URLs already
    var_uri = next((l.strip() for l in body.splitlines() if l.strip() and not l.startswith("#")), "")
    if not var_uri: return walk
    var_url = urllib.parse.urljoin(PROD + "/", var_uri) if var_uri.startswith("/") else var_uri
    v = get(var_url, timeout=30)
    walk["variant"] = {"http": v["http"], "ct": v["ct"], "kind": classify(v), "head": head_of(v), "url": var_url[:140]}
    if walk["variant"]["kind"] != "m3u8":
        return walk
    vbody = (v["body"] or b"").decode("utf-8", "replace")
    seg_uri = next((l.strip() for l in vbody.splitlines() if l.strip() and not l.startswith("#")), "")
    if not seg_uri: return walk
    seg_url = urllib.parse.urljoin(var_url, seg_uri) if not seg_uri.startswith("http") else seg_uri
    s = get(seg_url, timeout=30, rng="bytes=0-2047")
    walk["segment"] = {"http": s["http"], "ct": s["ct"], "kind": classify(s), "head": head_of(s, 120), "url": seg_url[:140]}
    return walk

def rawfetch_prod(raw, referer):
    u = f"{PROD}/debug/rawfetch?maxbytes=4096&referer={urllib.parse.quote(referer)}&url={urllib.parse.quote(raw)}"
    r = get(u, timeout=40)
    out = {"http": r["http"], "kind": "json", "head": ""}
    try:
        d = json.loads((r["body"] or b"{}").decode("utf-8", "replace"))
        out["status"] = d.get("status"); out["ct"] = d.get("contentType") or d.get("content-type")
        out["head"] = head_of({"body": (d.get("body") or d.get("text") or "").encode()}, 200)
        out["keys"] = list(d.keys())
    except Exception as e:
        out["parse"] = str(e)[:150]; out["head"] = head_of(r, 300)
    return out

# ---- 1. nexa resolve (F1 2025) ----
print("=== nexa F1 (tmdb:911430) ===")
nexa = parse_debug_source("nexa", "movie", "tmdb:911430")
print(f"count={nexa.get('count')} err={nexa.get('error')} dur={nexa.get('dur')}ms cards={len(nexa.get('cards', []))}")
for c in nexa.get("cards", []):
    print(f"  card: {c['title'][:60]} | rawHost={c['rawHost']} | hls={c['q_hls']} ref={c['q_referer'][:22]}")
results["nexa_f1"] = nexa

nexa_walks = []
for c in nexa.get("cards", [])[:2]:
    w = walk_card(c["title"][:40], c)
    nexa_walks.append(w)
    print(f"  WALK [{w['name']}] master={w['master']['http']}/{w['master']['kind']}", end="")
    if "variant" in w: print(f" variant={w['variant']['http']}/{w['variant']['kind']}", end="")
    if "segment" in w: print(f" segment={w['segment']['http']}/{w['segment']['kind']}", end="")
    print()
    if w["master"]["kind"] == "html": print(f"    master head: {w['master']['head'][:180]}")
    if "variant" in w and w["variant"]["kind"] == "html": print(f"    variant head: {w['variant']['head'][:180]}")
    if "segment" in w and w["segment"]["kind"] not in ("mpegts", "media", "image-disguised"):
        print(f"    segment head: {w['segment']['head'][:180]}")
results["nexa_walks"] = nexa_walks

# ---- 2. prod plain-undici rung on the first raw master ----
if nexa.get("cards"):
    c0 = nexa["cards"][0]
    print(f"=== prod rawfetch (plain undici) raw master {c0['rawHost']} ===")
    rf = rawfetch_prod(c0["rawUrl"], c0["q_referer"] or "https://nexa.mov/")
    print(f"  status={rf.get('status')} ct={rf.get('ct')} head={rf.get('head', '')[:160]}")
    results["nexa_rawfetch_prod"] = rf
    # ---- 3. sandbox direct (different IP class, plain urllib) ----
    print("=== sandbox direct plain fetch of raw master ===")
    sd = get(c0["rawUrl"], timeout=25, headers={"Referer": c0["q_referer"] or "https://nexa.mov/", "Accept": "*/*"})
    print(f"  http={sd['http']} kind={classify(sd)} ct={sd['ct']} head={head_of(sd)[:160]}")
    results["nexa_sandbox_direct"] = {"http": sd["http"], "kind": classify(sd), "ct": sd["ct"], "head": head_of(sd)}

# ---- 4. atlantic resolve + walk (Iron Man) ----
print("=== atlantic Iron Man (tt0371746) ===")
atl = parse_debug_source("atlantic", "movie", "tt0371746")
print(f"count={atl.get('count')} err={atl.get('error')} dur={atl.get('dur')}ms cards={len(atl.get('cards', []))}")
for c in atl.get("cards", [])[:4]:
    print(f"  card: {c['title'][:60]} | rawHost={c['rawHost']} | hls={c['q_hls']} ref={c['q_referer'][:30]}")
results["atlantic_im"] = atl
atl_walks = []
for c in atl.get("cards", [])[:2]:
    w = walk_card(c["title"][:40], c)
    atl_walks.append(w)
    print(f"  WALK [{w['name']}] master={w['master']['http']}/{w['master']['kind']}", end="")
    if "variant" in w: print(f" variant={w['variant']['http']}/{w['variant']['kind']}", end="")
    if "segment" in w: print(f" segment={w['segment']['http']}/{w['segment']['kind']}", end="")
    print()
    if w["master"]["kind"] == "html": print(f"    master head: {w['master']['head'][:180]}")
    if "variant" in w and w["variant"]["kind"] == "html": print(f"    variant head: {w['variant']['head'][:180]}")
    if "segment" in w and w["segment"]["kind"] not in ("mpegts", "media", "image-disguised"):
        print(f"    segment head: {w['segment']['head'][:180]}")
results["atlantic_walks"] = atl_walks

# ---- 5. SWR cache state ----
print("=== /debug/streamcache (swr state) ===")
sc = get(f"{PROD}/debug/streamcache", timeout=30)
try:
    d = json.loads((sc["body"] or b"{}").decode("utf-8", "replace"))
    swr = d.get("swr") or d
    print(json.dumps(swr, indent=1)[:1200])
    results["streamcache"] = d
except Exception as e:
    print("parse err", e, head_of(sc, 200)); results["streamcache"] = {"head": head_of(sc, 300)}

json.dump(results, open(OUT, "w"), indent=1)
print(f"\nsaved -> {OUT}")
