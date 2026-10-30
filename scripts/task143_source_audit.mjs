#!/usr/bin/env node
// Task 143 — FULL 70-SOURCE END-TO-END AUDIT (user request):
//   "Check all 70 sources individually and properly and fix all the issues,
//    stream resolver issues, stream production issues, all wiring, stream
//    return fix all errors bugs and issues end to end."
//
// Matrix design (evidence, not guesses):
//   • every source is exercised through /debug/source/:id (handleInternal,
//     cache-bypassed) with the id class its contentTypes declare:
//       - anime-only  → Frieren S1E1 (tt22248376:1:1)  [Task 140 baseline]
//       - movie       → Inception (tt1375666)          [Task 141 baseline]
//       - series      → Breaking Bad S1E1 (tt0903747:1:1)
//     multi-type non-anime sources get BOTH movie and series rounds.
//   • per-test result: count, durationMs, error/timeout, first-URL shape
//     (m3u8/mp4/mkv/self-host wrapper/external), gate-relevant host.
//   • LOCAL (:7161) first; PROD comparison is run separately by
//     task143_prod_audit.mjs against the sources this flags as zero/error.
//
// Usage: node scripts/task143_source_audit.mjs [local|prod] [concurrency]

// Task 177 fix: argv[2] = target (local|prod), argv[3] = concurrency — the
// old code read argv[3] for BOTH, so `node task143_source_audit.mjs prod`
// could never actually select prod.
// Task 250: PROD_BASE env override (the hardcoded -5zrn service name went
// stale after the Render service rename) + a bare-URL argv is honored too.
const argvTarget = process.argv[2] || '';
const BASE = /^https?:\/\//.test(argvTarget) ? argvTarget.replace(/\/$/, '')
  : process.env.PROD_BASE && argvTarget === 'prod' ? process.env.PROD_BASE.replace(/\/$/, '')
  : argvTarget === 'prod' ? 'https://ignatiusphoenix-r82q.onrender.com'
  : 'http://127.0.0.1:7161';
const CONC = Math.max(1, parseInt(process.argv[3], 10) || (BASE.includes('onrender') ? 3 : 5));

const ANIME_ONLY = new Set([
  'animeflix', 'anikoto', 'anikage', 'anibd', '2dhive', 'anidoor', 'animegg',
  'hianime', 'animekai', 'animesdigital', 'itachi', 'anikototv', 'animezey',
  'animotvslash', 'allwish', 'animesuge', 'reanime', 'nikastream', 'anichan', 'animo',
]);

const MOVIE_ID = 'tt1375666';
const SERIES_ID = 'tt0903747:1:1';
const ANIME_ID = 'tt22248376:1:1';

const health = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(30000) }).then(r => r.json());
const sources = health.sources;
console.log(`== Task 143 source audit — ${BASE} — ${sources.length} sources ==\n`);

const tests = [];
for (const sid of sources) {
  // contentTypes via /sources.json (single fetch below)
  tests.push(sid);
}
const srcMeta = await fetch(`${BASE}/sources.json`, { signal: AbortSignal.timeout(30000) }).then(r => r.json());
const typeOf = {};
const labelOf = {};
const animeOnlySet = new Set();
for (const s of srcMeta.sources || srcMeta) {
  const id = s.id || s.sourceId;
  typeOf[id] = s.contentTypes || [];
  labelOf[id] = s.label || id;
  if (s.animeOnly) animeOnlySet.add(id);
}

function planFor(sid) {
  const types = typeOf[sid] || ['movie', 'series'];
  const plan = [];
  // Task 177: use the registry-driven animeOnly flag (the hardcoded set had
  // gone stale — still listed removed animezey, missed newer additions)
  if (animeOnlySet.has(sid)) {
    // anime-only: skipped on movie rounds by the resolver (Task 69) — series round only
    plan.push({ t: 'series', id: ANIME_ID, tag: 'anime' });
    if (types.includes('movie')) plan.push({ t: 'movie', id: MOVIE_ID, tag: 'movie(anime-capable)' });
    return plan;
  }
  if (types.includes('movie')) plan.push({ t: 'movie', id: MOVIE_ID, tag: 'movie' });
  if (types.includes('series')) plan.push({ t: 'series', id: SERIES_ID, tag: 'series' });
  if (plan.length === 0) plan.push({ t: 'movie', id: MOVIE_ID, tag: 'movie(fallback)' });
  return plan;
}

const shape = (u) => {
  if (!u) return 'none';
  const s = String(u);
  if (/\/(proxy|range-proxy|reanime-proxy)/.test(s)) return 'selfhost';
  if (/\.m3u8|\/hls|playlist/.test(s)) return 'hls';
  if (/\.mp4/i.test(s)) return 'mp4';
  if (/\.mkv/i.test(s)) return 'mkv';
  if (/pixeldrain/.test(s)) return 'pixeldrain';
  if (/googleusercontent|drive/.test(s)) return 'gdrive';
  if (/workers\.dev/.test(s)) return 'workers';
  return 'other';
};

async function probeOne(sid, plan) {
  const out = [];
  for (const p of plan) {
    const t0 = Date.now();
    try {
      const r = await fetch(`${BASE}/debug/source/${sid}?type=${p.t}&id=${encodeURIComponent(p.id)}`,
        { signal: AbortSignal.timeout(60000) });
      const j = await r.json();
      const dt = (Date.now() - t0) / 1000;
      out.push({
        source: sid, label: labelOf[sid] || sid, tag: p.tag, type: p.t, id: p.id,
        count: j.count ?? 0,
        ms: j.durationMs ?? Math.round(dt * 1000),
        timedOut: !!j.timedOut,
        error: j.error ? String(j.error).slice(0, 120) : null,
        shape: j.results && j.results[0] ? shape(j.results[0].url) : 'none',
        sample: j.results && j.results[0] ? String(j.results[0].url || '').slice(0, 90) : '',
      });
    } catch (e) {
      out.push({ source: sid, label: labelOf[sid] || sid, tag: p.tag, type: p.t, id: p.id,
        count: 0, ms: Math.round((Date.now() - t0) / 1000), timedOut: true,
        error: 'probe-fail: ' + String(e?.message || e).slice(0, 80), shape: 'none', sample: '' });
    }
  }
  return out;
}

const queue = [...tests];
const all = [];
let done = 0;
async function worker() {
  while (queue.length) {
    const sid = queue.shift();
    const plan = planFor(sid);
    const res = await probeOne(sid, plan);
    all.push(...res);
    done++;
    for (const r of res) {
      const flag = r.error ? 'ERR ' : r.timedOut ? 'T/O ' : r.count === 0 ? 'ZERO' : 'ok  ';
      console.log(`[${String(done).padStart(2)}/${tests.length}] ${flag} ${sid.padEnd(15)} ${r.tag.padEnd(18)} count=${String(r.count).padStart(3)} ${(r.ms / 1000).toFixed(1)}s ${r.error || ''} ${r.shape}`);
    }
  }
}
await Promise.all(Array.from({ length: CONC }, worker));

// ── summary ──
console.log('\n== SUMMARY ==');
const bySource = new Map();
for (const r of all) {
  if (!bySource.has(r.source)) bySource.set(r.source, []);
  bySource.get(r.source).push(r);
}
const healthy = [], empty = [], errors = [];
for (const [sid, rs] of bySource) {
  const zeroAll = rs.every(r => r.count === 0);
  const anyErr = rs.find(r => r.error || r.timedOut);
  if (zeroAll && anyErr) errors.push({ sid, rs });
  else if (zeroAll) empty.push({ sid, rs });
  else healthy.push({ sid, rs });
}
console.log(`\nDELIVERING (${healthy.length}):`);
for (const { sid, rs } of healthy) console.log(`  ${sid.padEnd(15)} ${rs.map(r => `${r.tag}:${r.count}`).join('  ')}`);
console.log(`\nZERO-YIELD (${empty.length}):`);
for (const { sid, rs } of empty) console.log(`  ${sid.padEnd(15)} ${rs.map(r => `${r.tag}:${r.count}${r.timedOut ? '(T/O)' : ''}`).join('  ')} ${rs[0].error || ''}`);
console.log(`\nERRORING (${errors.length}):`);
for (const { sid, rs } of errors) console.log(`  ${sid.padEnd(15)} ${rs.map(r => `${r.tag}:${r.error || 'T/O'}`).join('  ')}`);

// artifact
const fs = await import('fs');
fs.writeFileSync('scripts/task143_audit_results.json', JSON.stringify({ base: BASE, at: new Date().toISOString(), all }, null, 1));
console.log('\nresults → scripts/task143_audit_results.json');
