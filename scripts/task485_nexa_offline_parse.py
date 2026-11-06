#!/usr/bin/env python3
"""Dump the proxied nexa tree to local files and ffmpeg-parse them offline,
isolating transport vs content."""
import json, os, re, subprocess, time, urllib.request

REPO = "/home/z/my-project/phoenix-analysis"
PORT = 7225
OUT = "/home/z/my-project/tmp_nexa"
srv = subprocess.Popen(["node", "src/index.js"], cwd=REPO,
    env={**os.environ, "PORT": str(PORT), "HOST": "127.0.0.1"},
    stdout=open("/tmp/nexa_boot14.log", "w"), stderr=subprocess.STDOUT)
time.sleep(7)

def fetch(url, timeout=40):
    url = url.replace("https://127.0.0.1", "http://127.0.0.1")
    req = urllib.request.Request(url, headers={"X-Forwarded-Proto": "http"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read()

try:
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}/stream/movie/tt0371746.json?source_nexa=on",
                                 headers={"X-Forwarded-Proto": "http"})
    with urllib.request.urlopen(req, timeout=70) as r:
        d = json.load(r)
    nexa = [s for s in (d.get("streams") or []) if "Nexa" in str(s.get("name", ""))]
    nova = next(s for s in nexa if "Nova" in str(s.get("name")))
    st, master = fetch(str(nova["url"]))
    open(f"{OUT}/master.m3u8", "wb").write(master)
    child = re.search(r"https?://[^\s]+", master.decode()).group(0)
    st2, variant = fetch(child)
    open(f"{OUT}/variant.m3u8", "wb").write(variant)
    vt = variant.decode()
    seg = next(l for l in vt.splitlines() if l.strip() and not l.startswith("#"))
    st3, segb = fetch(seg)
    open(f"{OUT}/seg.ts", "wb").write(segb)
    print(f"master {st} {len(master)}B; variant {st2} {len(variant)}B; seg {st3} {len(segb)}B head={segb[:4].hex()}")
    print("first 3 segment lines:", [l for l in vt.splitlines() if l and not l.startswith('#')][:2])
finally:
    srv.terminate()
    try: srv.wait(timeout=5)
    except Exception: srv.kill()

# offline parse: variant file with http segments
p = subprocess.run(["ffmpeg", "-y", "-loglevel", "warning",
    "-protocol_whitelist", "file,http,https,tcp,tls,crypto,data",
    "-allowed_extensions", "ALL",
    "-i", f"{OUT}/variant.m3u8", "-t", "4", "-map", "0:v:0", "-map", "0:a:0",
    "-c", "copy", f"{OUT}/offline.mp4"], capture_output=True, text=True, timeout=120)
print("offline variant parse rc:", p.returncode)
print(p.stderr[-600:])
p2 = subprocess.run(["ffprobe", "-v", "error", "-show_streams", f"{OUT}/seg.ts"],
    capture_output=True, text=True, timeout=60)
print("segment ffprobe:", (p2.stdout or p2.stderr)[:400])
