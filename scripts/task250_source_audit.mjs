#!/usr/bin/env node
// Task 250 — FULL 75-SOURCE PROD AUDIT (bug-hunt leg 1).
// Lean + checkpointed: writes scripts/task250_audit_results.json after every
// probe so an interrupted run resumes where it left off (skip completed keys).
//
//   • every source via /debug/source/:id (cache-bypassed, real scrape)
//   • id class from the registry: animeOnly → Frieren S1E1; movie/series →
//     Inception / Breaking Bad S1E1 (+ anime movie round for anime-capable)
//   • per-probe hard timeout 60s (client side), concurrency 4
//   • verdict per source: DELIVERING / ZERO / ERROR
// Run: node scripts/task250_source_audit.mjs [BASE] [concurrency]
import fs from 'node:fs';

const BASE = (process.argv[2] || 'https://ignatiusphoenix-r82q.onrender.com').replace(/\/$/, '');
const CONC = Math.max(1, parseInt(process.argv[3], 10) || 4);
const OUT = '/home/z/my-project/phoenix-analysis/scripts/task250_audit_results.json';

const MOVIE_ID = 'tt1375666';        // Inception
const SERIES_ID = 'tt0903747:1:1';   // Breaking Bad S1E1
const ANIME_ID = 'tt22248376:1:1';   // Frieren S1E1
const ANIME_MOVIE_ID = 'tt11032374'; // Mugen Train

const health = await (await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(30000) })).json();
const sources = health.sources;
const srcMeta = await (await fetch(`${BASE}/sources.json`, { signal: AbortSignal.timeout(30000) })).json();
const metaOf = {};
for (const s of (Array.isArray(srcMeta) ? srcMeta : srcMeta.sources)) metaOf[s.id] = s;

console.log(`== Task 250 source audit — ${BASE} — ${sources.length} sources, conc=${CONC} ==`);

const results = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
const save = () => fs.writeFileSync(OUT, JSON.stringify(results, null, 1));

function planFor(sid) {
  const m = metaOf[sid] || {};
  const types = m.contentTypes || ['movie', 'series'];
  const plan = [];
  if (m.animeOnly) {
    plan.push({ key: 'anime', type: 'series', id: ANIME_ID });
    if (types.includes('movie')) plan.push({ key: 'anime-movie', type: 'movie', id: ANIME_MOVIE_ID });
    return plan;
  }
  if (types.includes('movie')) plan.push({ key: 'movie', type: 'movie', id: MOVIE_ID });
  if (types.includes('series')) plan.push({ key: 'series', type: 'series', id: SERIES_ID });
  if (!plan.length) plan.push({ key: 'movie', type: 'movie', id: MOVIE_ID });
  return plan;
}

async function probe(sourceId, type, id) {
  const url = `${BASE}/debug/source/${sourceId}?type=${type}&id=${encodeURIComponent(id)}`;
  const started = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(75000) });
    const text = await r.text();
    let j = null;
    try { j = JSON.parse(text); } catch { return { count: -1, ms: Date.now() - started, err: `non-json HTTP ${r.status}` }; }
    if (j.error) return { count: 0, ms: j.durationMs || Date.now() - started, err: String(j.error).slice(0, 90) };
    const count = Number(j.count ?? (j.results ? j.results.length : 0));
    const first = (j.results || [])[0];
    return { count, ms: j.durationMs || Date.now() - started, first: first ? String(first.url || '').slice(0, 90) : undefined };
  } catch (e) {
    return { count: -1, ms: Date.now() - started, err: String(e.message || e).slice(0, 80) };
  }
}

// build work list — skip keys already checkpointed
const work = [];
for (const sid of sources) {
  for (const p of planFor(sid)) {
    if (results[`${sid}::${p.key}`]) continue; // resume
    work.push({ sid, ...p });
  }
}
console.log(`probes to run: ${work.length} (resume skips ${Object.keys(results).length} done)`);

let done = 0;
const tick = () => { done++; if (done % 10 === 0) console.log(`  … ${done}/${work.length} probes`); };
async function worker(queue) {
  while (queue.length) {
    const w = queue.shift();
    const r = await probe(w.sid, w.type, w.id);
    results[`${w.sid}::${w.key}`] = { verdict: r.count > 0 ? 'DELIVERING' : (r.count === 0 ? 'ZERO' : 'ERROR'), ...r };
    tick();
    save();
  }
}
const queue = [...work];
await Promise.all(Array.from({ length: CONC }, () => worker(queue)));

// summarize
const bySource = {};
for (const [k, v] of Object.entries(results)) {
  const [sid] = k.split('::');
  (bySource[sid] ||= []).push(v);
}
const lines = [];
let delivering = 0, zeros = 0, errors = 0;
for (const sid of sources) {
  const rounds = bySource[sid] || [];
  const ok = rounds.filter((r) => r.verdict === 'DELIVERING');
  const err = rounds.filter((r) => r.verdict === 'ERROR');
  if (ok.length) { delivering++; lines.push(`OK     ${sid.padEnd(16)} ${rounds.map((r) => `${r.verdict === 'DELIVERING' ? r.count : (r.err || 0)}`).join(' | ')}`); }
  else if (err.length) { errors++; lines.push(`ERROR  ${sid.padEnd(16)} ${err.map((r) => r.err).join(' | ')}`); }
  else { zeros++; lines.push(`ZERO   ${sid.padEnd(16)} honest zero (all rounds)`); }
}
console.log('\n' + lines.join('\n'));
console.log(`\n== AUDIT: ${delivering} delivering / ${zeros} zero / ${errors} error of ${sources.length} ==`);
save();
