#!/usr/bin/env python3
"""Task 150: add unref() to the mintBatches race timer in both anime sources."""
import sys

OLD = "      new Promise((resolve) => setTimeout(() => resolve(null), Math.max(remaining, 1))),"
NEW = """      new Promise((resolve) => {
        const t = setTimeout(() => resolve(null), Math.max(remaining, 1));
        if (t && typeof t === 'object' && t.unref) t.unref();
      }),"""

for p in sys.argv[1:]:
    s = open(p).read()
    n = s.count(OLD)
    assert n == 1, f"{p}: expected 1 occurrence, found {n}"
    open(p, 'w').write(s.replace(OLD, NEW))
    print(f"{p}: patched")
