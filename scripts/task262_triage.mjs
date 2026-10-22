#!/usr/bin/env node
// Task 262 — triage of unclear audit zeros on prod (full log capture).
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const q = encodeURIComponent;

const PROBES = [
  ['rogmovies', 'movie', 'tt1375666'],
  ['rogmovies', 'series', 'tt0903747:1:1'],
  ['anisnatch', 'movie', 'tt1375666'],
  ['anisnatch', 'series', 'tt0903747:1:1'],
  ['vegamovies2', 'movie', 'tt1375666'],
  ['vegamovies2', 'series', 'tt0903747:1:1'],
  ['movieblast', 'series', 'tt0903747:1:1'],
  ['dexter', 'series', 'tt0903747:1:1'],
  ['vidy', 'series', 'tt0903747:1:1'],
  ['moviesmod', 'series', 'tt0903747:1:1'],
  ['moviesmod', 'series', 'tt5875792:1:1'], // Slow Horses (Task 259 proven title)
  ['katdrama', 'series', 'tt10919420:1:1'], // Squid Game (Task 260 proven shape)
  ['playimdb', 'series', 'tt0903747:1:1'],
  ['hindmoviez', 'series', 'tt0903747:1:1'],
];

const queue = [...PROBES];
const out = [];
async function worker() {
  for (;;) {
    const p = queue.shift();
    if (!p) break;
    const [src, type, id] = p;
    const t0 = Date.now();
    try {
      const r = await fetch(`${BASE}/debug/source/${src}?type=${type}&id=${q(id)}`, { signal: AbortSignal.timeout(120000) });
      const j = await r.json();
      out.push({ src, type, id, count: j.count, ms: Date.now() - t0, error: j.error, logs: (j.logs || []).slice(-6) });
    } catch (e) {
      out.push({ src, type, id, count: -1, ms: Date.now() - t0, error: String(e.message || e).slice(0, 80), logs: [] });
    }
  }
}
await Promise.all(Array.from({ length: 4 }, worker));

for (const r of out.sort((a, b) => a.src.localeCompare(b.src) || a.type.localeCompare(b.type))) {
  console.log(`\n■ ${r.src} ${r.type} ${r.id} → count=${r.count} @${r.ms}ms ${r.error || ''}`);
  for (const l of r.logs) console.log(`   | ${l.slice(0, 130)}`);
}
