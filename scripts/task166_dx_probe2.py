#!/usr/bin/env python3
"""Task 166: dexter.pw RE probe batch 2 — subs/best, coverage matrix, Range, quality census."""
import json, subprocess, sys

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
BASE = "https://dexter.pw"

def get(url, raw=False):
    r = subprocess.run(["curl", "-sS", "-m", "25", "-A", UA, "-H", "Accept: application/json",
                        "-H", "Referer: https://dexter.pw/", "-w", "\n%{http_code}", url],
                       capture_output=True, text=True)
    body, code = r.stdout.rsplit("\n", 1)
    if raw:
        return code, body
    try:
        return code, json.loads(body)
    except Exception:
        return code, body[:200]

print("=== 1. subs/best for Frieren E1 en (stream=master url) ===")
code, d = get(f"{BASE}/api/subs/best/tv/209867/1/1/en?stream={BASE}%2Fapi%2Fs%2F18%2Ftv%2F209867%2F1%2F1")
print("code", code, json.dumps(d, indent=1)[:600] if isinstance(d, (dict, list)) else d)

print("\n=== 2. movie s21 without ?v=3 ===")
code, body = get(f"{BASE}/api/s/21/movie/155", raw=True)
print("code", code, body[:200])

print("\n=== 3. Range test on movie CDN 4K ===")
code, m3u8 = get(f"{BASE}/api/s/21/movie/1022789?v=3", raw=True)
variants = [l for l in m3u8.splitlines() if l.startswith("http")]
print("variants:", [v.split("/v/")[1].split("/")[0] if "/v/" in v else v[:60] for v in variants])
if variants:
    code, pl = get(variants[0], raw=True)
    segs = [l for l in pl.splitlines() if l and not l.startswith("#")]
    print("4K playlist code", code, "| segs:", len(segs), "| first:", segs[0][:80] if segs else None)
    if segs:
        r = subprocess.run(["curl", "-sS", "-m", "25", "-r", "0-65535", "-o", "/dev/null",
                            "-w", "%{http_code} %{size_download}", segs[0]], capture_output=True, text=True)
        print("Range 0-65535 ->", r.stdout)

print("\n=== 4. coverage census (movies: s21 presence + max res) ===")
MOVIES = {"155": "Dark Knight", "27205": "Inception", "671": "HarryPotter1", "1022789": "InsideOut2",
          "1184918": "WildRobot", "122": "LOTR-ROTK", "603": "Matrix", "272": "InceptionAlt",
          "475557": "Joker", "299534": "Endgame", "872585": "Oppenheimer", "569094": "Batman2022"}
for mid, name in MOVIES.items():
    code, d = get(f"{BASE}/api/movie/{mid}")
    if code != "200" or not isinstance(d, dict):
        print(f"{name}: HTTP {code}"); continue
    srcs = d.get("sources", [])
    hls = [s for s in srcs if s.get("kind") == "hls" and not s.get("sealed")]
    maxres = ""
    if hls:
        code2, m3u8 = get(f"{BASE}{hls[0]['url']}", raw=True)
        res = [l for l in m3u8.splitlines() if "RESOLUTION=" in l]
        maxres = max(res, key=lambda l: int(l.split("RESOLUTION=")[1].split(",")[0].split("x")[0].strip()) if "RESOLUTION=" in l else 0, default="")
        maxres = maxres.split("RESOLUTION=")[1].split(",")[0] if maxres else "?"
    print(f"{name}: hls_servers={[s['id'].split('-')[0] for s in hls]} maxres={maxres}")

print("\n=== 5. TV/anime census (sub/dub channels per episode) ===")
EPISODES = [("209867", 1, 1, "Frieren E1"), ("95479", 1, 1, "JJK E1"), ("37854", 1, 1, "OnePiece E1"),
            ("1396", 1, 1, "BreakingBad E1"), ("1668", 1, 1, "Friends E1"),
            ("119051", 1, 1, "Wednesday E1"), ("94605", 1, 1, "Arcane E1"), ("46648", 1, 1, "TrueDetective E1"),
            ("209867", 1, 20, "Frieren E20 (late)")]
for tid, s, e, name in EPISODES:
    code, d = get(f"{BASE}/api/tv/{tid}/episode/{s}/{e}")
    if code != "200" or not isinstance(d, dict):
        print(f"{name}: HTTP {code}"); continue
    srcs = d.get("sources", [])
    hls = [x for x in srcs if x.get("kind") == "hls" and not x.get("sealed")]
    chans = {}
    for x in hls:
        c = x.get("channel") or "default"
        note = x.get("note") or ""
        chans.setdefault(c, []).append(x["id"].split("-")[0] + (f"({note[:12]})" if note else ""))
    print(f"{name}: hls={len(hls)} channels={chans}")

print("\n=== 6. dub max res check (s19 Frieren) + one more anime ===")
for u, tag in [(f"{BASE}/api/s/19/tv/209867/1/1", "Frieren-dub"), (f"{BASE}/api/s/18/tv/95479/1/1", "JJK-sub"), (f"{BASE}/api/s/19/tv/95479/1/1", "JJK-dub")]:
    code, m3u8 = get(u, raw=True)
    res = [l.split("RESOLUTION=")[1].split(",")[0] for l in m3u8.splitlines() if "RESOLUTION=" in l]
    print(f"{tag}: code={code} resolutions={res}")
