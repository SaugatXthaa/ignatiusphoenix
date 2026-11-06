#!/usr/bin/env python3
"""Debug one ffmpeg extract with full stderr."""
import json, os, subprocess, time, urllib.request

REPO = "/home/z/my-project/phoenix-analysis"
PORT = 7223
srv = subprocess.Popen(["node", "src/index.js"], cwd=REPO,
    env={**os.environ, "PORT": str(PORT), "HOST": "127.0.0.1"},
    stdout=open("/tmp/nexa_boot10.log", "w"), stderr=subprocess.STDOUT)
time.sleep(7)
try:
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}/stream/movie/tt0371746.json?source_nexa=on",
                                 headers={"X-Forwarded-Proto": "http"})
    with urllib.request.urlopen(req, timeout=70) as r:
        d = json.load(r)
    streams = d.get("streams") or []
    nexa = [s for s in streams if "Nexa" in str(s.get("name", ""))]
    u = str(nexa[0]["url"]).replace("https://127.0.0.1", "http://127.0.0.1")
    print("card:", str(nexa[0].get("name"))[:70])
    print("url:", u[:130])
    cmd = ["ffmpeg", "-y",
           "-headers", "X-Forwarded-Proto: http\r\n",
           "-protocol_whitelist", "file,http,https,tcp,tls,crypto,data",
           "-allowed_extensions", "ALL",
           "-i", u, "-t", "3", "-c", "copy", "/home/z/my-project/tmp_nexa/dbg.mp4"]
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
    print("rc:", p.returncode)
    print(p.stderr[-3000:])
finally:
    srv.terminate()
    try: srv.wait(timeout=5)
    except Exception: srv.kill()
