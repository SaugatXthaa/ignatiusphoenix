#!/usr/bin/env node
// Task 177 — resumable 69-source prod delivery sweep.
// Same probe contract as task143_source_audit.mjs (cache-bypassed
// /debug/source/:id with the id class each source declares), but:
//   • writes scripts/task177_sweep_state.json after EVERY source, so an
//     environment kill never loses progress
//   • --resume skips already-probed sources
// Usage: node scripts/task177_prod_sweep.mjs [--resume] [maxSeconds]

import { readFileSync, writeFileSync, existsSync } from 'fs';
import path from 'path';
import url from 'url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const STATE = path.join(__dirname, 'task177_sweep_state.json');
const MAX_MS = (parseInt(process.argv[2], 10) || 540) * 1000;
const RESUME = process.argv.includes('--resume');

const state = (existsSync(STATE) && RESUME)
  ? JSON.parse(readFileSync(STATE, 'utf8'))
  : { done: {}, startedAt: Date.now() };

const health = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(30000) }).then(r => r.json());
const srcMeta = await fetch(`${BASE}/sources.json`, { signal: AbortSignal.timeout(30000) }).then(r => r.json());
const meta = {};
for (const s of (srcMeta.sources || srcMeta)) meta[s.id] = s;
const sources = health.sources;
console.log(`== Task 177 prod sweep — ${sources.length} sources — resume=${RESUME}, done=${Object.keys(state.done).length} ==`);

const MOVIE_ID = 'tt1375666';      // Inception
const SERIES_ID = 'tt0903747:1:1'; // Breaking Bad S1E1
const ANIME_ID = 'tt22248376:1:1'; // Frieren S1E1

function planFor(sid) {
  const types = (meta[sid] && meta[sid].contentTypes) || ['movie', 'series'];
  const plan = [];
  if (meta[sid] && meta[sid].animeOnly) {
    plan.push({ t: 'series', id: ANIME_ID, tag: 'anime' });
    if (types.includes('movie')) plan.push({ t: 'movie', id: MOVIE_ID, tag: 'movie(anime-capable)' });
    return plan;
  }
  if (types.includes('movie')) plan.push({ t: 'movie', id: MOVIE_ID, tag: 'movie' });
  if (types.includes('series')) plan.push({ t: 'series', id: SERIES_ID, tag: 'series' });
  if (plan.length === 0) plan.push({ t: 'movie', id: MOVIE_ID, tag: 'movie(fallback)' });
  return plan;
}

const t0 = Date.now();
let idx = 0;
for (const sid of sources) {
  idx++;
  if (state.done[sid]) continue;
  if (Date.now() - t0 > MAX_MS) { console.log(`-- time box reached at #${idx} (${sid}); re-run with --resume`); break; }
  const rows = [];
  for (const p of planFor(sid)) {
    const t = Date.now();
    try {
      const r = await fetch(`${BASE}/debug/source/${sid}?type=${p.t}&id=${encodeURIComponent(p.id)}`,
        { signal: AbortSignal.timeout(60000) });
      const j = await r.json();
      rows.push({
        source: sid, tag: p.tag, count: j.count ?? 0, ms: j.durationMs ?? (Date.now() - t),
        timedOut: !!j.timedOut, error: j.error ? String(j.error).slice(0, 100) : null,
      });
    } catch (e) {
      rows.push({ source: sid, tag: p.tag, count: 0, ms: Date.now() - t, timedOut: true, error: 'probe-fail: ' + String(e?.message || e).slice(0, 60) });
    }
    await new Promise(r => setTimeout(r, 4000)); // free-tier pacing
  }
  state.done[sid] = rows;
  writeFileSync(STATE, JSON.stringify(state, null, 1));
  const worst = rows.reduce((m, r) => Math.max(m, r.count), 0);
  const err = rows.find(r => r.error);
  console.log(`[${String(idx).padStart(2)}/${sources.length}] ${worst > 0 ? 'ok  ' : err?.error?.startsWith('probe-fail') ? 'T/O ' : 'ZERO'} ${sid.padEnd(15)} ${rows.map(r => `${r.tag}=${r.count}@${(r.ms / 1000).toFixed(1)}s`).join(' ')} ${err && !err.error.startsWith('probe-fail') ? err.error : ''}`);
}

// summary
const entries = Object.entries(state.done);
const zeros = entries.filter(([, rows]) => rows.every(r => r.count === 0));
const errors = entries.filter(([, rows]) => rows.some(r => r.error));
console.log(`\n== progress: ${entries.length}/${sources.length} probed; zero-yield: ${zeros.length}; with errors: ${errors.length} ==`);
if (entries.length === sources.length) {
  console.log('zero-yield sources:', zeros.map(([s]) => s).join(', ') || '(none)');
  console.log('error sources:', errors.map(([s, rows]) => `${s}(${rows.find(r => r.error).error.slice(0, 40)})`).join(', ') || '(none)');
}
