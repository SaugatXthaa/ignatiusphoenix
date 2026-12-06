// Task 661 — full prod log capture for down sources (observation-only).
// Saves the complete /debug/source logs of one real round per source to
// /tmp/task661_logs/<id>.json for root-cause analysis. Spaced to respect
// the edge (the 429 lesson).
import { mkdirSync, writeFileSync } from 'fs';
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const OUT = '/tmp/task661_logs';
mkdirSync(OUT, { recursive: true });
const GAP_MS = 5000;

const PROBES = {
  movies4u: { type: 'movie', id: 'tt1375666', label: 'Inception' },
  videasy: { type: 'movie', id: 'tt1375666', label: 'Inception' },
  vivarium: { type: 'movie', id: 'tt1375666', label: 'Inception' },
  anichan: { type: 'series', id: 'tmdb:209867:1:1', label: 'Frieren S1E1' },
  asiantv: { type: 'series', id: 'tmdb:93405:1:1', label: 'SquidGame S1E1' },
  allwish: { type: 'movie', id: 'tt1375666', label: 'Inception' },
  rogmovies: { type: 'movie', id: 'tt1375666', label: 'Inception' },
  mkvdrama: { type: 'series', id: 'tmdb:93405:1:1', label: 'SquidGame S1E1' },
  vidbolt: { type: 'movie', id: 'tt1375666', label: 'Inception' },
  imdbplay: { type: 'movie', id: 'tt1375666', label: 'Inception' },
  peckle: { type: 'movie', id: 'tt1375666', label: 'Inception' },
  animo: { type: 'series', id: 'tmdb:209867:1:1', label: 'Frieren S1E1' },
  aether: { type: 'movie', id: 'tt1375666', label: 'Inception' },
  cinecat: { type: 'movie', id: 'tt1375666', label: 'Inception' },
  bingebang: { type: 'movie', id: 'tt1375666', label: 'Inception' },
};

const only = (process.env.ONLY || '').split(',').filter(Boolean);
for (const [id, p] of Object.entries(PROBES)) {
  if (only.length && !only.includes(id)) continue;
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${id}?type=${p.type}&id=${encodeURIComponent(p.id)}&wait=15000`, { signal: AbortSignal.timeout(75000) });
    const j = await r.json().catch(() => ({ httpStatus: r.status, parse: 'fail' }));
    j.__label = p.label;
    j.__ms = Date.now() - t0;
    writeFileSync(`${OUT}/${id}.json`, JSON.stringify(j, null, 1));
    console.log(`${id.padEnd(12)} count=${String(j.count).padEnd(4)} ${((Date.now() - t0) / 1000).toFixed(1)}s saved (${(j.logs || []).length} logs)`);
  } catch (e) {
    console.log(`${id.padEnd(12)} ERROR ${String(e?.message || e).slice(0, 60)}`);
  }
  await new Promise(r => setTimeout(r, GAP_MS));
}
