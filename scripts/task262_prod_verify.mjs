#!/usr/bin/env node
// Task 262 — prod verify @1.9.9: anipm fix deployed (movie honest-zero),
// absolute-path regression shapes, anime survey spot.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const q = encodeURIComponent;

async function probe(src, type, id, timeoutMs = 90000) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${src}?type=${type}&id=${q(id)}`, { signal: AbortSignal.timeout(timeoutMs) });
    const j = await r.json();
    const results = j.results || [];
    const count = typeof j.count === 'number' ? j.count : results.length;
    return { count, ms: Date.now() - t0, error: j.error || null, tags: tag(results) };
  } catch (e) { return { count: -1, ms: Date.now() - t0, error: String(e.message || e).slice(0, 60), tags: null }; }
}
function tag(results) {
  const t = { sub: 0, dub: 0, hard: 0 };
  for (const r of results) {
    const hay = `${r.title || ''} ${(r.meta && (r.meta.serverName || r.meta.audioLabel)) || ''}`.toLowerCase();
    if (/\bdub\b|english/.test(hay)) t.dub++;
    else if (/hard/.test(hay)) t.hard++;
    else if (/sub|japanese/.test(hay)) t.sub++;
  }
  return t;
}

const CHECKS = [
  ['anipm', 'movie', 'tt1375666', 'honest zero (was TypeError)'],
  ['anipm', 'series', 'tt0388629:1:1', 'One Piece regression: sub+dub+hard'],
  ['anipm', 'series', 'tmdb:30983:1:500', 'Conan E500 sub'],
  ['anipm', 'series', 'tmdb:46260:2:1', 'Naruto S2E1→abs53 sub+dub'],
  ['anipm', 'series', 'tmdb:31910:20:87', 'Shippuden S20E87→abs500 sub+dub'],
  ['vidy', 'movie', 'tt1375666', 'vidy window class (either 13-15 or honest fast-zero)'],
];
console.log(`== Task 262 prod verify @1.9.9 — ${BASE} ==`);
for (const [src, type, id, expect] of CHECKS) {
  const r = await probe(src, type, id);
  const t = r.tags ? `[sub=${r.tags.sub} dub=${r.tags.dub} hard=${r.tags.hard}]` : '';
  const flag = r.count > 0 ? '✓' : (r.count === 0 ? '·' : '✗');
  console.log(`${flag} ${src} ${type} ${id.padEnd(18)} → ${r.count} @${r.ms}ms ${t} ${r.error || ''} | expect: ${expect}`);
}
