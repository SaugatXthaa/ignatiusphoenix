#!/usr/bin/env node
// Task 261 — prod verify @1.9.8: anipm One Piece shapes + cineby filmu
// recovery + anime-source sub/dub survey (One Piece S1E1 probe, bounded
// parallelism 3, 90s cap each).
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const q = encodeURIComponent;
const OP = 'tt0388629:1:1';

async function probe(src, type, id, timeoutMs = 90000) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${src}?type=${type}&id=${q(id)}`, { signal: AbortSignal.timeout(timeoutMs) });
    const j = await r.json();
    const ms = Date.now() - t0;
    const results = j.results || [];
    const count = typeof j.count === 'number' ? j.count : results.length;
    return { src, count, ms, results, error: j.error || null, logs: j.logs || [] };
  } catch (e) {
    return { src, count: -1, ms: Date.now() - t0, results: [], error: String(e.message || e).slice(0, 60), logs: [] };
  }
}

function audioTags(results) {
  const tags = { sub: 0, dub: 0, hard: 0, other: 0 };
  for (const r of results) {
    const hay = `${r.title || ''} ${r.name || ''} ${(r.meta && (r.meta.serverName || r.meta.title || r.meta.audioLabel)) || ''}`.toLowerCase();
    if (/\bdub\b|english/.test(hay)) tags.dub++;
    else if (/hard/.test(hay)) tags.hard++;
    else if (/sub|japanese|vost/.test(hay)) tags.sub++;
    else tags.other++;
  }
  return tags;
}

// ── 1. anipm One Piece shapes ──
console.log('══ anipm One Piece (post-fix) ══');
for (const shape of ['tt0388629:1:1', 'tt0388629:2:1', 'tt0388629:21:1', 'tt0388629:23:25']) {
  const r = await probe('anipm', 'series', shape, 120000);
  const tags = audioTags(r.results);
  console.log(`${r.count > 0 ? '✓' : '✗'} anipm ${shape} → ${r.count} cards @${r.ms}ms [sub=${tags.sub} dub=${tags.dub} hard=${tags.hard}] ${r.error || ''}`);
}

// ── 2. cineby filmu recovery ──
console.log('\n══ cineby / filmu recovery ══');
for (let i = 1; i <= 2; i++) {
  const r = await probe('cineby', 'movie', 'tt1375666', 100000);
  const lastLog = (r.logs[r.logs.length - 1] || '').slice(0, 90);
  console.log(`${r.count > 0 ? '✓' : '✗'} cineby run${i} → ${r.count} cards @${r.ms}ms ${lastLog}`);
  if (r.count > 0) break;
}

// ── 3. anime-source survey (One Piece S1E1) ──
console.log('\n══ anime sources × One Piece S1E1 ══');
const SOURCES = ['anipm', 'anichan', 'anikototv', 'anikoto', 'anikage', 'animeflix', 'animesuge', 'hianime', 'animekai', 'anibd', '2dhive', 'anidoor', 'animegg', 'animesalt', 'animesdigital', 'itachi', 'animotvslash', 'allwish', 'nikastream', 'animecube', 'reamime'];
const queue = [...SOURCES];
const out = [];
async function worker() {
  for (;;) {
    const src = queue.shift();
    if (!src) break;
    out.push(await probe(src, 'series', OP, 90000));
  }
}
await Promise.all(Array.from({ length: 3 }, worker));
out.sort((a, b) => b.count - a.count);
for (const r of out) {
  const tags = audioTags(r.results);
  const flag = r.count > 0 ? '✓' : (r.count === 0 ? '·' : '✗');
  console.log(`${flag} ${r.src.padEnd(13)} ${String(r.count).padStart(3)} cards @${String(r.ms).padStart(6)}ms [sub=${tags.sub} dub=${tags.dub} hard=${tags.hard} other=${tags.other}] ${r.error || ''}`);
}
