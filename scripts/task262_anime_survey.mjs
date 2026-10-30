#!/usr/bin/env node
// Task 262 — anime-source re-survey on prod: One Piece S1E1 × every registry
// anime source (apples-to-apples with the Task 261 survey), bounded
// parallelism 3, 90s cap each. Flags sub/dub/hard per source.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const q = encodeURIComponent;
const OP = 'tt0388629:1:1';

async function probe(src, type, id, timeoutMs = 90000) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${src}?type=${type}&id=${q(id)}`, { signal: AbortSignal.timeout(timeoutMs) });
    const j = await r.json();
    const results = j.results || [];
    const count = typeof j.count === 'number' ? j.count : results.length;
    return { src, count, ms: Date.now() - t0, results, error: j.error || null, logs: j.logs || [] };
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

console.log(`== Task 262 anime re-survey — ${BASE} — One Piece S1E1 ==`);
const health = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(30000) }).then(r => r.json());
const srcMeta = await fetch(`${BASE}/sources.json`, { signal: AbortSignal.timeout(30000) }).then(r => r.json());
const animeIds = [];
for (const s of (srcMeta.sources || srcMeta)) {
  const id = s.id || s.sourceId;
  const types = s.contentTypes || [];
  if (s.animeOnly || (id.startsWith('anime') && !['animezey'].includes(id)) || ['anikoto', 'anikage', 'anibd', '2dhive', 'anidoor', 'itachi', 'animotvslash', 'allwish', 'nikastream', 'anichan', 'anipm', 'animesalt', 'reamime', 'hianime', 'animekai', 'animesuge', 'animegg', 'animesdigital'].includes(id)) {
    if (types.includes('series')) animeIds.push(id);
  }
}
console.log(`registry anime ids (${animeIds.length}): ${animeIds.join(', ')}\n`);

const queue = [...new Set(animeIds)];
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
  const lastLog = (r.logs[r.logs.length - 1] || '').slice(0, 60);
  console.log(`${flag} ${r.src.padEnd(14)} ${String(r.count).padStart(3)} @${String(r.ms).padStart(6)}ms [sub=${tags.sub} dub=${tags.dub} hard=${tags.hard} oth=${tags.other}] ${r.error || lastLog}`);
}
const serving = out.filter((r) => r.count > 0).length;
console.log(`\n-- ${serving}/${out.length} anime sources serve One Piece S1E1`);
console.log(JSON.stringify(out.map(({ src, count, ms, error }) => ({ src, count, ms, error }))));
