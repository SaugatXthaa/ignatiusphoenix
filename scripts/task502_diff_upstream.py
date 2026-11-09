#!/usr/bin/env python3
"""Task 502 — semantic diff of upstream Sootio v1.9.1 (2026-11-09 zip) vs our ports.
For each load-bearing function: extract the upstream body + our body, normalize
whitespace/comments, and report IDENTICAL / CHANGED / MISSING-UPSTREAM /
MISSING-OURS with a short body digest."""
import re, sys, difflib

UP = '/tmp/ant_z'
REPO = '/home/z/my-project/phoenix-analysis'

def read(p):
    return open(p, encoding='utf-8', errors='replace').read()

def extract_fn(src, name, kind='function'):
    # match: export function name( / function name( / export async function name(
    pat = re.compile(r'(?:export\s+)?(?:async\s+)?function\s+' + re.escape(name) + r'\s*\(', re.S)
    m = pat.search(src)
    if not m:
        return None
    i = m.start()
    # brace match
    j = src.find('{', m.end() - 1)
    depth = 0
    for k in range(j, len(src)):
        c = src[k]
        if c == '{': depth += 1
        elif c == '}':
            depth -= 1
            if depth == 0:
                return src[i:k+1]
    return None

def norm(body):
    if body is None: return None
    s = re.sub(r'//[^\n]*', '', body)
    s = re.sub(r'/\*.*?\*/', '', s, flags=re.S)
    s = re.sub(r'\s+', ' ', s).strip()
    return s

def digest(body):
    if not body: return ''
    return (norm(body)[:180] + ('…' if len(norm(body)) > 180 else ''))

def compare(label, up_path, up_fn, our_path, our_fn=None):
    up_src = read(up_path); our_src = read(our_path)
    u = norm(extract_fn(up_src, up_fn))
    o = norm(extract_fn(our_src, our_fn or up_fn))
    if u is None:
        print(f'MISSING-UPSTREAM  {label}::{up_fn}')
        return
    if o is None:
        print(f'NOT-PORTED        {label}::{up_fn}')
        return
    r = difflib.SequenceMatcher(None, u, o).ratio()
    tag = 'IDENTICAL' if r > 0.995 else ('MINOR-DIFF' if r > 0.90 else f'CHANGED(r={r:.2f})')
    print(f'{tag:16s}  {label}::{up_fn}')
    if tag not in ('IDENTICAL',):
        print(f'    upstream: {digest(extract_fn(up_src, up_fn))}')
        print(f'    ours    : {digest(extract_fn(our_src, our_fn or up_fn))}')

# ── 1. utils/pixeldrain.js → antarcticaParse.cjs (parse laws)
P1 = f'{UP}/lib/http-streams/utils/pixeldrain.js'
O1 = f'{REPO}/src/utils/antarcticaParse.cjs'
for fn in ['parseQualityFromName','parseQualityTagsFromName','qualityRank','sortByQuality',
           'detectLanguagesFromName','parseSeasonEpisodeFromName','formatBytes',
           'parsePixeldrainUrl','pixeldrainDirectUrl','buildPixeldrainStream']:
    compare('parse', P1, fn, O1, fn)

# ── 2. pd-library.js → antarcticaLibrary.cjs
P2 = f'{UP}/lib/util/pd-library.js'
O2 = f'{REPO}/src/utils/antarcticaLibrary.cjs'
for fn in ['guessTitleFromName','resolveImdbForTitle','expandPixeldrainLists','crawlPixeldrainDir',
           'fsFileUrl','searchPixeldrainDir','ingestLibrarySources','refreshLibraryFromEnv','scheduleLibraryRefresh']:
    compare('library', P2, fn, O2, fn)

# ── 3. pd-harvest.js → antarcticaHarvest.cjs
P3 = f'{UP}/lib/util/pd-harvest.js'
O3 = f'{REPO}/src/utils/antarcticaHarvest.cjs'
for fn in ['parseSizeFromText','harvestTitle','resolveScrapers','storeHarvest','summarizeHarvest']:
    compare('harvest', P3, fn, O3, fn)

print('\n── upstream SCRAPER_REGISTRY vs our registry:')
u = read(P3)
m = re.search(r'export const SCRAPER_REGISTRY = \{(.*?)\n\};', u, re.S)
print('  upstream sites:', sorted(set(re.findall(r'^\s{4}(\w+):\s*\{', m.group(1), re.M))) if m else '(parse fail)')
h = read(O3)
sites = sorted(set(re.findall(r'(\w+):\s*\{\s*\n?\s*name', h)))
print('  our sites     :', sites if sites else '(regex mismatch — dump manually)')
m2 = re.search(r'(?:const|export const)\s+SITE_CONFIGS[^=]*=\s*\{(.*?)\n\};', h, re.S)
if m2:
    print('  our SITE_CONFIGS:', sorted(set(re.findall(r'^\s{2,4}(\w+):\s*\{', m2.group(1), re.M))))
