#!/usr/bin/env python3
"""Task 486 r1 round 2: per-host status matrix for nexa+atlantic edges.
Catches the 403 WAF page, compares raw master/segment fetches from
sandbox vs prod-plain-undici vs prod-/proxy, repeats for weather."""
import json, time, re, urllib.request, urllib.error, urllib.parse, ssl

PROD = "https://ignatiusphoenix-7u20.onrender.com"
OUT = "/tmp/task486_repro2.json"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
CTX = ssl.create_default_context()
R = {}

def get(url, timeout=40, headers=None, rng=None, read=65536):
    h = {"Accept": "*/*", "User-Agent": UA}
    if headers: h.update(headers)
    if rng: h["Range"] = rng
    req = urllib.request.Request(url, headers=h)
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return {"http": r.status, "ct": r.headers.get("content-type", ""),
                    "ms": round((time.time()-t0)*1000), "body": r.read(read)}
    except urllib.error.HTTPError as e:
        return {"http": e.code, "ct": e.headers.get("content-type", ""),
                "ms": round((time.time()-t0)*1000), "body": e.read(read)}
    except Exception as e:
        return {"http": -1, "ct": "", "ms": round((time.time()-t0)*1000), "body": str(e)[:200].encode()}

def kind(r):
    b = r.get("body") or b""
    if b[:7] == b"#EXTM3U": return "m3u8"
    if b[:15] == b"<!DOCTYPE html>" or b[:5] == b"<html" or b[:2] == b"<!": return "html"
    if b[:1] == b"\x47": return "mpegts"
    if b[:8] == b"\x89PNG\r\n\x1a\n": return "png-disguised"
    if r.get("ct", "").startswith(("video/", "audio/")) or r.get("ct") == "application/octet-stream": return "media"
    if not b: return "empty"
    return f"other({r.get('ct','')})"

def txt(r, n=200):
    return ((r.get("body") or b"")[:n]).decode("utf-8", "replace").replace("\n", "\\n")

def rawfetch(url, referer=None, rng=None):
    u = f"{PROD}/debug/rawfetch?maxbytes=65536&url={urllib.parse.quote(url, safe='')}"
    if referer: u += "&referer=" + urllib.parse.quote(referer, safe='')
    if rng: u += "&range=" + urllib.parse.quote(rng, safe='')
    r = get(u, timeout=45)
    out = {"proxy_http": r["http"]}
    try:
        d = json.loads((r["body"] or b"{}").decode("utf-8", "replace"))
        out["status"] = d.get("status")
        body = d.get("body") or d.get("text") or ""
        if isinstance(body, str) and body.startswith("base64:"):
            import base64; body = base64.b64decode(body[7:])
        out["body"] = body[:65536] if isinstance(body, bytes) else str(body).encode()[:65536]
        out["keys"] = list(d.keys())
    except Exception as e:
        out["parse"] = str(e)[:150]; out["body"] = (r.get("body") or b"")[:300]
    out["kind"] = kind({"body": out.get("body", b""), "ct": out.get("ct", "")})
    return out

# ---- resolve nexa F1 + atlantic IM again, collect raw cards ----
def resolve(sid, typ, rawid):
    u = f"{PROD}/debug/source/{sid}?type={typ}&id={rawid}&wait=26000&full=1"
    r = get(u, timeout=90)
    try:
        d = json.loads((r["body"] or b"{}").decode("utf-8", "replace"))
        cards = []
        for s in (d.get("results") or []):
            url = s.get("url") or ""
            q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            raw = (q.get("url") or [""])[0]
            cards.append({"rawUrl": raw, "host": urllib.parse.urlparse(raw).netloc,
                          "referer": (q.get("referer") or [""])[0], "title": s.get("title", "")[:70]})
        return cards
    except Exception:
        return []

print("resolve nexa F1 ..."); nexa_cards = resolve("nexa", "movie", "tmdb:911430")
print(f"  {len(nexa_cards)} cards:", [c['host'] for c in nexa_cards])
print("resolve atlantic IM ..."); atl_cards = resolve("atlantic", "movie", "tt0371746")
print(f"  {len(atl_cards)} cards:", [c['host'] for c in atl_cards])
R["nexa_cards"] = nexa_cards; R["atl_cards"] = atl_cards

# ---- per-host master matrix: sandbox / prod-plain / prod-proxy ----
hosts = {}
for label, cards in (("nexa", nexa_cards), ("atlantic", atl_cards)):
    for c in cards:
        if c["rawUrl"]: hosts.setdefault(c["host"], {"referer": c["referer"] or "https://nexa.mov/", "raw": c["rawUrl"], "src": label})

matrix = {}
for host, info in hosts.items():
    m = {"src": info["src"]}
    # 3x sandbox direct
    m["sandbox"] = []
    for i in range(3):
        r = get(info["raw"], timeout=20, headers={"Referer": info["referer"]})
        m["sandbox"].append({"http": r["http"], "kind": kind(r), "ms": r["ms"], "head": txt(r, 120)})
    # 2x prod plain undici
    m["prod_plain"] = []
    for i in range(2):
        rf = rawfetch(info["raw"], referer=info["referer"])
        m["prod_plain"].append({"status": rf.get("status"), "kind": rf.get("kind"),
                                "head": txt({"body": rf.get("body", b"")}, 120)})
    matrix[host] = m
    print(f"[{host}] sandbox={[ (x['http'], x['kind']) for x in m['sandbox'] ]} "
          f"prod_plain={[ (x.get('status'), x['kind']) for x in m['prod_plain'] ]}")
    print(f"   sandbox head: {m['sandbox'][0]['head'][:110]}")

R["master_matrix"] = matrix

# ---- segment round: pick a working master (m3u8 kind from sandbox), walk raw variant->segment ----
seg_tests = {}
for host, info in hosts.items():
    ok = next((x for x in info and matrix[host]["sandbox"] if x["kind"] == "m3u8"), None)
    if not ok: continue
    r = get(info["raw"], timeout=20, headers={"Referer": info["referer"]})
    if kind(r) != "m3u8": continue
    body = (r["body"] or b"").decode("utf-8", "replace")
    var = next((l.strip() for l in body.splitlines() if l.strip() and not l.startswith("#")), "")
    if not var: continue
    var_url = urllib.parse.urljoin(info["raw"], var)
    vr = get(var_url, timeout=20, headers={"Referer": info["referer"]})
    vkind = kind(vr)
    entry = {"variant": {"url": var_url[:150], "http": vr["http"], "kind": vkind, "head": txt(vr, 120)}}
    seg = None
    if vkind == "m3u8":
        vbody = (vr["body"] or b"").decode("utf-8", "replace")
        s = next((l.strip() for l in vbody.splitlines() if l.strip() and not l.startswith("#")), "")
        if s: seg = urllib.parse.urljoin(var_url, s)
    elif vkind in ("media", "mpegts", "png-disguised"):
        seg = var_url  # single-file payload — the "variant" IS the media
    if seg:
        sr = get(seg, timeout=45, headers={"Referer": info["referer"]}, rng="bytes=0-4095")
        entry["segment"] = {"url": seg[:150], "http": sr["http"], "kind": kind(sr), "ct": sr["ct"], "ms": sr["ms"], "len": len(sr.get("body") or b"")}
        # prod plain undici on the same segment
        rf = rawfetch(seg, referer=info["referer"], rng="bytes=0-4095")
        entry["segment_prod_plain"] = {"status": rf.get("status"), "kind": rf.get("kind"), "len": len(rf.get("body") or b"")}
        seg_tests[host] = entry
        print(f"[{host}] variant={vr['http']}/{vkind} segment sandbox={entry['segment']['http']}/{entry['segment']['kind']} "
              f"prod_plain={entry['segment_prod_plain']['status']}/{entry['segment_prod_plain']['kind']}")
R["seg_tests"] = {h: {k: (v if k != "segment" else {kk: vv for kk, vv in v.items()}) for k, v in e.items()} for h, e in seg_tests.items()}

# ---- catch the 403 page: hammer a transcode.cfd host master 6x via prod proxy (player path) ----
target = next((h for h in hosts if "transcode.cfd" in h), None)
if target:
    info = hosts[target]
    from urllib.parse import urlencode
    proxy_url = f"{PROD}/proxy?url={urllib.parse.quote(info['raw'], safe='')}&referer={urllib.parse.quote(info['referer'], safe='')}&hls=1"
    hits = []
    for i in range(6):
        r = get(proxy_url, timeout=35)
        hits.append({"http": r["http"], "kind": kind(r), "head": txt(r, 160)})
        time.sleep(1)
    R["proxy_hammer"] = {"host": target, "hits": hits}
    print(f"[proxy hammer {target}] " + " | ".join(f"{h['http']}/{h['kind']}" for h in hits))
    bad = next((h for h in hits if h["kind"] == "html"), None)
    if bad:
        print(f"  html head: {bad['head'][:150]}")
        r = get(proxy_url, timeout=35)
        R["proxy_hammer"]["full_html"] = (r.get("body") or b"")[:3000].decode("utf-8", "replace")

json.dump(R, open(OUT, "w"), indent=1)
print(f"\nsaved -> {OUT}")
