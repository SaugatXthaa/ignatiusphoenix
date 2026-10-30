#!/usr/bin/env node
// Task 230 zero-hunt ROUND 2 — per-category titles for the ZERO list.
// Anime-only sources → Frieren S1E1; kdrama → Queen of Tears S1E1;
// the rest → Dune Part Two (movie + series probe where sensible).
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
import { readFileSync, writeFileSync } from 'fs';

const hunt = JSON.parse(readFileSync(new URL('./task230_zero_hunt.json', import.meta.url), 'utf8'));
const entries = await (await fetch(`${BASE}/sources.json`, { signal: AbortSignal.timeout(30000) })).json();
const flags = new Map(entries.map((s) => [s.id, s]));

const TITLES = {
  anime: 'tmdb:209867:1:1',      // Frieren S1E1
  kdrama: 'tmdb:210474:1:1',     // Queen of Tears S1E1
  movie: 'tmdb:693134',          // Dune Part Two
};
const zeroSources = hunt.results.filter((r) => r.verdict === 'ZERO').map((r) => r.source);
console.log(`round 2 for ${zeroSources.length} zero sources`);

async function probe(source, id) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${source}?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(60000) });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, count: Number(j.count ?? j.streams?.length ?? j.results?.length ?? 0), ms: Date.now() - t0, error: j.error || null };
  } catch (e) { return { status: 0, count: 0, ms: Date.now() - t0, error: String(e?.message || e).slice(0, 80) }; }
}

const out = [];
for (const src of zeroSources) {
  const meta = flags.get(src) || {};
  const animeOnly = Boolean(meta.animeOnly);
  const ids = [];
  if (animeOnly) ids.push(['anime', TITLES.anime]);
  else if (src === 'katdrama') ids.push(['kdrama', TITLES.kdrama], ['movie', TITLES.movie]);
  else if (src === 'persianstremio') ids.push(['movie', TITLES.movie]);
  else ids.push(['movie', TITLES.movie]);
  const probes = [];
  for (const [label, id] of ids) {
    const p = await probe(src, id);
    probes.push({ label, id, ...p });
    await new Promise((r) => setTimeout(r, 300));
  }
  const best = Math.max(...probes.map((p) => p.count));
  const verdict = best > 0 ? 'OK(r2)' : 'STILL_ZERO';
  out.push({ source: src, animeOnly, probes, verdict });
  console.log(`${verdict.padEnd(11)} ${src.padEnd(16)} ${probes.map((p) => `${p.label}=${p.count}(${Math.round(p.ms / 100) / 10}s${p.error ? ` err=${p.error}` : ''})`).join(' ')}`);
}

const still = out.filter((o) => o.verdict === 'STILL_ZERO').map((o) => o.source);
console.log(`\nSTILL_ZERO after round 2 (${still.length}):`, still.join(', '));
writeFileSync(new URL('./task230_zero_hunt_r2.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), out }, null, 2));
console.log('saved scripts/task230_zero_hunt_r2.json');
