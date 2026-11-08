#!/usr/bin/env python3
"""Task 498 — flip the static buildStreamResults callers to staticCountryCodes: true.

For each file: locate the buildStreamResults({ ... }) call, find the
`countryCodes: ...` argument line inside it, insert `staticCountryCodes: true,`
right after it with the same indentation. Verifies exactly ONE insertion per
file; prints a unified diff summary line per file.
"""
import re
import sys

FILES = [
    "MoviesMod", "RogMovies", "HindMovie", "AnimeCube", "Nekowatch",
    "AniMoTVSlash", "UHDMovies", "MovieBlast", "AnimesDigital", "StreamXTV",
    "AniSnatch", "HDHub4uV2", "MoviesHuntV2", "DesiFlix", "ToonWorld4All",
    "HindMoviez", "Castle", "Vidly", "VidEasy", "AnimeSalt",
]

CALL_RE = re.compile(r"buildStreamResults\(\{", re.M)


def flip(path: str) -> str:
    src = open(path, encoding="utf-8").read()
    calls = list(CALL_RE.finditer(src))
    if len(calls) != 1:
        return f"SKIP {path}: {len(calls)} buildStreamResults calls"
    start = calls[0].end()
    # find the matching close of this object literal: scan braces
    depth = 1
    i = start
    while depth > 0 and i < len(src):
        if src[i] == "{":
            depth += 1
        elif src[i] == "}":
            depth -= 1
        i += 1
    block = src[start:i]
    m = re.search(r"^([ \t]+)countryCodes\s*:.*,\s*$", block, re.M)
    if not m:
        return f"FAIL {path}: no countryCodes arg in call"
    if re.search(r"^([ \t]+)staticCountryCodes\b", block, re.M):
        return f"SKIP {path}: already flipped"
    insert_at = start + m.end()
    indent = m.group(1)
    src = src[:insert_at] + f"\n{indent}// Task 498: profile face (not per-title measured) — §10 replaces extras with real release-text tokens\n{indent}staticCountryCodes: true," + src[insert_at:]
    open(path, "w", encoding="utf-8").write(src)
    return f"OK   {path}: flag inserted after countryCodes arg (indent {len(indent)}sp)"


if __name__ == "__main__":
    fail = 0
    for name in FILES:
        line = flip(f"src/source/{name}.js")
        print(line)
        if line.startswith(("FAIL", "SKIP")):
            fail += 1
    sys.exit(1 if fail else 0)
