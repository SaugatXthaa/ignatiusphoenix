#!/usr/bin/env node
// Task 230 zero-source hunt — fresh prod battery.
// Probes prod /debug/source/<id> for every source with 2 titles (movie +
// series), records count/latency/error, and classifies:
//   OK / ZERO / FETCHERR / SLOW — zero on BOTH titles = chronic-zero candidate.
// Run: node scripts/task230_zero_hunt.mjs [--prod]
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
import { writeFileSync } from 'fs';

const MOVIE = 'tt1375666';            // Inception
const SERIES = 'tmdb:1399:1:1';       // Game of Thrones S1E1 (broad coverage)

async function probe(source, id) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${source}?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(60000) });
    const j = await r.json().catch(() => ({}));
    const ms = Date.now() - t0;
    const count = Number(j.count ?? j.streams?.length ?? j.results?.length ?? 0);
    return { source, id, status: r.status, count, ms, error: j.error || null };
  } catch (e) {
    return { source, id, status: 0, count: 0, ms: Date.now() - t0, error: String(e?.message || e).slice(0, 80) };
  }
}

const entries = await (await fetch(`${BASE}/sources.json`, { signal: AbortSignal.timeout(30000) })).json();
const ids = entries.map((s) => s.id);
console.log(`probing ${ids.length} sources × 2 titles on ${BASE}`);

const results = [];
for (const id of ids) {
  const m = await probe(id, MOVIE);
  await new Promise((r) => setTimeout(r, 250));
  const s = await probe(id, SERIES);
  await new Promise((r) => setTimeout(r, 250));
  const verdict = (m.count > 0 || s.count > 0) ? 'OK' : (m.error || s.error ? 'FETCHERR' : 'ZERO');
  results.push({ source: id, movie: m, series: s, verdict });
  console.log(`${verdict.padEnd(8)} ${id.padEnd(16)} movie=${m.count}(${Math.round(m.ms / 100) / 10}s) series=${s.count}(${Math.round(s.ms / 100) / 10}s)${m.error || s.error ? ` err=${m.error || s.error}` : ''}`);
}

const zeros = results.filter((r) => r.verdict === 'ZERO');
const errs = results.filter((r) => r.verdict === 'FETCHERR');
console.log(`\n=== ${results.length} sources: ${results.filter(r=>r.verdict==='OK').length} OK, ${zeros.length} ZERO, ${errs.length} FETCHERR`);
console.log('ZERO list:', zeros.map((r) => r.source).join(', '));
console.log('FETCHERR list:', errs.map((r) => r.source).join(', '));
writeFileSync(new URL('./task230_zero_hunt.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), base: BASE, results }, null, 2));
console.log('saved scripts/task230_zero_hunt.json');
