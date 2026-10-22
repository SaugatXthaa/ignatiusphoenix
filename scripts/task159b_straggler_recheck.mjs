#!/usr/bin/env node
// Task 159b — isolated re-check of zero-yield stragglers from the sweep
// (sources whose recent evidence contradicts a zero: delivered in real pools
// today or in recent tasks). Sequential, 3s gaps — the documented Render
// parallel-sweep fake-zero class needs conc-1 isolated rounds.
// Usage: node scripts/task159b_straggler_recheck.mjs

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
// id classes per source type (anime-only set from the Task 143 harness)
const ANIME_ONLY = new Set(['animeflix','anikoto','anikage','anibd','2dhive','anidoor','animegg','hianime','animekai','animesdigital','itachi','anikototv','animezey','animotvslash','allwish','animesuge','reanime','nikastream','anichan','animo']);
const CASES = [
  { sid: 'nxsha', t: 'movie', id: 'tt1375666' },
  { sid: 'nxsha', t: 'series', id: 'tt0903747:1:1' },
  { sid: 'anisnatch', t: 'series', id: 'tt22248376:1:1' },
  { sid: 'cineby', t: 'movie', id: 'tt1375666' },
  { sid: 'zxcstream', t: 'movie', id: 'tt1375666' },
  { sid: 'anichan', t: 'series', id: 'tt22248376:1:1' },
  { sid: 'framextv', t: 'movie', id: 'tt1375666' },
  { sid: 'nikastream', t: 'series', id: 'tt22248376:1:1' },
  { sid: 'stellar', t: 'movie', id: 'tt1375666' },
  { sid: 'videasy', t: 'movie', id: 'tt1375666' },
  { sid: 'primeshows', t: 'movie', id: 'tt1375666' },
  { sid: 'acermovies', t: 'movie', id: 'tt1375666' },
  { sid: 'verhdlink', t: 'movie', id: 'tt15239678' },
];
for (const c of CASES) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${c.sid}?type=${c.t}&id=${encodeURIComponent(c.id)}`, { signal: AbortSignal.timeout(90_000) });
    const j = await r.json();
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    const first = j.results && j.results[0] ? String(j.results[0].url || '').slice(0, 70) : '';
    console.log(`${c.sid.padEnd(14)} ${c.t.padEnd(7)} count=${String(j.count ?? 0).padStart(3)} ${dt}s ${j.error || ''} ${j.timedOut ? 'TIMEDOUT' : ''} ${first}`);
  } catch (e) {
    console.log(`${c.sid.padEnd(14)} ${c.t.padEnd(7)} PROBE-FAIL ${String(e?.message || e).slice(0, 60)}`);
  }
  await new Promise(res => setTimeout(res, 3_000));
}
