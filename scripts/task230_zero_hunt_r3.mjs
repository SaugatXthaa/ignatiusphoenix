#!/usr/bin/env node
// Task 230 zero-hunt ROUND 3 — correct type param for the 13 still-zero.
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
import { writeFileSync } from 'fs';

// [source, type, id] — the title matched to each source's catalog.
const PROBES = [
  ['multishows', 'movie', 'tmdb:693134'],
  ['multishows', 'series', 'tmdb:94605:1:1'],     // Arcane S1E1
  ['animo', 'series', 'tmdb:209867:1:1'],         // Frieren S1E1
  ['2dhive', 'series', 'tmdb:209867:1:1'],
  ['animecube', 'series', 'tmdb:209867:1:1'],
  ['gogoanime', 'series', 'tmdb:209867:1:1'],
  ['anisnatch', 'series', 'tmdb:209867:1:1'],
  ['katdrama', 'series', 'tmdb:210474:1:1'],      // Queen of Tears S1E1
  ['cinebyrocks', 'movie', 'tmdb:693134'],
  ['cinebyrocks', 'series', 'tmdb:94605:1:1'],
  ['videasyto', 'movie', 'tmdb:693134'],
  ['movielinkbd', 'movie', 'tmdb:693134'],
  ['persianstremio', 'movie', 'tmdb:693134'],
  ['cineby', 'movie', 'tmdb:693134'],
  ['videasy', 'movie', 'tmdb:693134'],
];

async function probe(source, type, id) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${source}?type=${type}&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(70000) });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, count: Number(j.count ?? 0), ms: Date.now() - t0, logs: (j.logs || []).slice(0, 8), error: j.error || null };
  } catch (e) { return { status: 0, count: 0, ms: Date.now() - t0, logs: [], error: String(e?.message || e).slice(0, 80) }; }
}

const out = [];
for (const [src, type, id] of PROBES) {
  const p = await probe(src, type, id);
  out.push({ source: src, type, id, ...p });
  console.log(`${(p.count > 0 ? 'OK' : 'ZERO').padEnd(5)} ${src.padEnd(15)} ${type.padEnd(6)} ${p.count} cards (${Math.round(p.ms / 100) / 10}s)${p.error ? ` err=${p.error}` : ''}`);
  for (const l of p.logs) console.log(`        | ${l}`);
  await new Promise((r) => setTimeout(r, 400));
}
writeFileSync(new URL('./task230_zero_hunt_r3.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), out }, null, 2));
console.log('saved scripts/task230_zero_hunt_r3.json');
