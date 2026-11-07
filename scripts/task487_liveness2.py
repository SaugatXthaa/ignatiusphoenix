#!/usr/bin/env python3
"""Task 487 r1b: follow-up probes — videasy seed route variants, zxc portal,
dahmer direct files, hdghartv api variants + prod-egress rungs."""
import json, urllib.request, urllib.error, urllib.parse, ssl

PROD = "https://ignatiusphoenix-7u20.onrender.com"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
CTX = ssl.create_default_context()
R = {}

def get(url, timeout=20, hdrs=None, read=1500):
    h = {"User-Agent": UA, "Accept": "*/*"}
    if hdrs: h.update(hdrs)
    req = urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return {"http": r.status, "ct": r.headers.get("content-type", ""), "head": r.read(read)[:220].decode("utf-8", "replace")}
    except urllib.error.HTTPError as e:
        return {"http": e.code, "ct": e.headers.get("content-type", "none"), "head": e.read(220).decode("utf-8", "replace")}
    except Exception as e:
        return {"http": -1, "ct": "none", "head": str(e)[:160]}

def rawfetch(url, referer=None):
    u = f"{PROD}/debug/rawfetch?maxbytes=2048&url={urllib.parse.quote(url, safe='')}"
    if referer: u += "&referer=" + urllib.parse.quote(referer, safe='')
    r = get(u, timeout=45, read=2000)
    return {"proxy_http": r["http"], "raw": r["head"][:200]}

VH = {"Origin": "https://player.videasy.net", "Referer": "https://player.videasy.net/", "Accept": "application/json, text/plain, */*"}
print("=== videasy seed route variants ===")
for path in ("/seed?mediaId=911430", "/seed", "/v1/seed?mediaId=911430", "/v2/seed?mediaId=911430",
             "/api/seed?mediaId=911430", "/cdn/sources-with-title?title=Iron%20Man&mediaType=Movie&year=2008&tmdbId=911430&imdbId=tt0371746&enc=2&seed=12345"):
    r = get(f"https://api.speedracelight.com{path}", hdrs=VH)
    print(f"  {path[:52]:54s} -> {r['http']} {r['ct'][:18]} | {r['head'][:70].replace(chr(10),' ')}")
    R[f"videasy:{path[:40]}"] = r

print("=== zxc portal + subdomains ===")
for u in ("https://zxcstream.xyz", "https://zxcprime.xyz", "https://r1.zxcstream.xyz/backend/token"):
    r = get(u, timeout=15)
    print(f"  {u[:48]:50s} -> {r['http']} {r['ct'][:16]} | {r['head'][:60].replace(chr(10),' ')}")
    R[u] = r

print("=== dahmer: direct file fetch (no worker) ===")
r = get("https://a.111477.xyz/movies/Iron%20Man%20(2008)/", hdrs={"Referer": "https://a.111477.xyz/"}, read=6000)
print("  dir head:", r["head"][:400].replace(chr(10), " ")[:380])
R["dahmer-dir-full"] = {"http": r["http"], "head": r["head"][:3000]}
# prod egress on dir + worker
print("  prod rawfetch dir:", json.dumps(rawfetch("https://a.111477.xyz/movies/Iron%20Man%20(2008)/", "https://a.111477.xyz/"))[:200])
print("  prod rawfetch worker:", json.dumps(rawfetch("https://p.111477.xyz/", "https://a.111477.xyz/"))[:200])
R["dahmer-prod-dir"] = rawfetch("https://a.111477.xyz/movies/Iron%20Man%20(2008)/", "https://a.111477.xyz/")
R["dahmer-prod-worker"] = rawfetch("https://p.111477.xyz/", "https://a.111477.xyz/")

print("=== hdghartv variants ===")
for path in ("/api/search?q=Iron%20Man", "/search?q=Iron%20Man", "/api/movies", "/api"):
    r = get(f"https://hdghartv.cc{path}", hdrs={"Referer": "https://hdghartv.cc/", "Accept": "application/json, */*"})
    print(f"  {path[:40]:42s} -> {r['http']} {r['ct'][:18]} | {r['head'][:60].replace(chr(10),' ')}")
    R[f"hdghartv:{path}"] = r

print("=== prod egress rungs (speedracelight/streamflix/vaplayer/onetouch) ===")
for name, url, ref in (
    ("seed", "https://api.speedracelight.com/seed?mediaId=911430", "https://player.videasy.net/"),
    ("streamflix-data", "https://api.streamflix.app/data.json", None),
    ("vaplayer", "https://streamdata.vaplayer.ru/api.php?imdb=tt0371746&type=movie", "https://nextgencloudfabric.com/embed/movie/tt0371746"),
    ("onetouch", "https://api3.devcorp.me/vod/search?keyword=Iron%20Man", "https://onetouchtv.xyz/"),
    ("castle-key", "https://api.hlowb.com/v0.1/system/getSecurityKey/1?channel=IndiaA&clientType=1&lang=en-US", "https://api.hlowb.com"),
):
    print(f"  [{name}]", json.dumps(rawfetch(url, ref))[:190])
    R[f"prod:{name}"] = rawfetch(url, ref)

json.dump(R, open("/tmp/task487_liveness2.json", "w"), indent=1)
print("saved")
