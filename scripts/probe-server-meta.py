#!/usr/bin/env python3
"""probe-server-meta.py — ground truth for the {stream.server} fix.

Calls the local addon's /debug/source/:id endpoint (which returns the RAW
per-result meta) for the sources the user named plus the reference sources
that DO render server names, and dumps every field the formatter's
serverValue chain reads:

    serverName | extractorLabel | provider | subSource | sourceLabel

so we can see exactly which sources stamp what, and which render void.
"""
import json
import subprocess
import sys
import urllib.request

BASE = "http://127.0.0.1:7100"
TYPE, IMDB = "movie", "tt1375666"  # Inception

# user-named sources first, then the ones that DO render (control group)
SOURCES = [
    "4khdhubone",     # user: not showing
    "cinewave",       # user: not showing
    "cinejoyall",     # user: lisbon/solara/athens missing
    "moviesdrivev2",  # control: renders
    "hdhub4uv2",      # control: renders
    "nxsha",          # control: renders
]

FIELDS = ["serverName", "extractorLabel", "provider", "subSource",
          "sourceLabel", "subsourceLabel", "hostLabel"]


def probe(source_id):
    url = f"{BASE}/debug/source/{source_id}?type={TYPE}&id={IMDB}&wait=15000"
    try:
        with urllib.request.urlopen(url, timeout=120) as r:
            return json.loads(r.read().decode())
    except Exception as e:
        return {"error": str(e)}


def host_of(u):
    if not u:
        return "?"
    u = u.split("?")[0]
    try:
        from urllib.parse import urlparse
        return urlparse(u).netloc or u[:40]
    except Exception:
        return u[:40]


def main():
    only = sys.argv[1:] or SOURCES
    for src in only:
        d = probe(src)
        if d.get("error"):
            print(f"\n### {src}: ERROR {d['error']}")
            continue
        results = d.get("results") or []
        print(f"\n### {src}: {d.get('count')} results (dumping up to 8)")
        for r in results[:8]:
            m = r.get("meta") or {}
            vals = {f: m.get(f) for f in FIELDS if m.get(f) not in (None, "")}
            print(f"  url={host_of(r.get('url'))}")
            print(f"    meta: {json.dumps(vals, ensure_ascii=False) if vals else '(ALL VOID)'}")


if __name__ == "__main__":
    main()
