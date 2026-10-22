#!/usr/bin/env node
// Task 289 — PER-SOURCE PROD AUDIT for the user-reported title
//   "Obsession" (2026) tt37287335 — screenshot shows only 4 cards from
//   2 sources (VixSrc Nuvio + HindMovie Nuvio) while the raw no-config
//   round returns 134 streams. This tool establishes per-source ground
//   truth for THIS title on the deployed instance:
//     1. /debug/source/:id?type=movie&id=tt37287335 (cache-bypassed)
//        → count, durationMs, error/timeout, first-URL shape, log tail
//     2. full round /stream/movie/tt37287335.json → per-source delivery
//        attribution via the card's source tagging (formatter name field)
//
// Usage: node scripts/task289_title_audit.mjs [prod|local|URL] [concurrency]

const argvTarget = process.argv[2] || 'prod';
const BASE = /^https?:\/\//.test(argvTarget) ? argvTarget.replace(/\/$/, '')
  : argvTarget === 'prod' ? 'https://ignatiusphoenix-r82q.onrender.com'
  : 'http://127.0.0.1:7161';
const CONC = Math.max(1, parseInt(process.argv[3], 10) || 3);
const TITLE_ID = process.env.TITLE_ID || 'tt37287335';

const srcMeta = await fetch(`${BASE}/sources.json`, { signal: AbortSignal.timeout(30000) }).then(r => r.json());
const srcs = srcMeta.sources || srcMeta;
console.log(`== Task 289 title audit — ${BASE} — ${srcs.length} sources — id ${TITLE_ID} ==\n`);

const animeOnly = new Set(srcs.filter(s => s.animeOnly).map(s => s.id));
const movieCapable = srcs.filter(s => (s.contentTypes || []).includes('movie') || !(s.contentTypes || []).length);

async function probe(sid) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${sid}?type=movie&id=${TITLE_ID}`, { signal: AbortSignal.timeout(60000) });
    const j = await r.json();
    return { sid, ...j, _ms: Date.now() - t0 };
  } catch (e) {
    return { sid, error: e.message, _ms: Date.now() - t0 };
  }
}

const results = [];
const queue = [...movieCapable.map(s => s.id)];
const workers = Array.from({ length: CONC }, async () => {
  while (queue.length) {
    const sid = queue.shift();
    const r = await probe(sid);
    results.push(r);
    const n = r.count ?? 0;
    const flag = r.error ? 'ERR ' : r.timedOut ? 'T/O ' : n > 0 ? 'OK  ' : 'ZERO';
    console.log(`${flag} ${sid.padEnd(18)} ${String(n).padStart(3)} cards  ${String(r.durationMs ?? r._ms).padStart(6)}ms${r.error ? '  ' + r.error.slice(0, 90) : ''}`);
  }
});
await Promise.all(workers);

// ── full round attribution ──
console.log('\n== full round /stream/movie/' + TITLE_ID + '.json ==');
let round = [];
try {
  const r = await fetch(`${BASE}/stream/movie/${TITLE_ID}.json`, { signal: AbortSignal.timeout(120000) });
  const j = await r.json();
  round = j.streams || [];
} catch (e) { console.log('round error:', e.message); }

const bySource = new Map();
for (const s of round) {
  // formatter cards carry the source label in name/description; try several shapes
  const blob = `${s.name || ''} | ${s.title || ''} | ${s.description || ''}`;
  let tag = null;
  const m = /Source[: ]+([A-Za-z0-9_.&' \-]+)/.exec(blob);
  if (m) tag = m[1].trim();
  if (!tag) tag = (s.name || '').split('\n')[0]?.slice(0, 40) || 'unknown';
  bySource.set(tag, (bySource.get(tag) || 0) + 1);
}
console.log(`round total: ${round.length} cards from ${bySource.size} tagged groups`);
for (const [k, v] of [...bySource.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40)) {
  console.log(`  ${String(v).padStart(3)}  ${k}`);
}

// ── summary ──
const zero = results.filter(r => !r.error && !r.timedOut && (r.count ?? 0) === 0);
const errs = results.filter(r => r.error || r.timedOut);
const ok = results.filter(r => !r.error && !r.timedOut && (r.count ?? 0) > 0);
console.log(`\n== SUMMARY ==\nOK: ${ok.length}  ZERO: ${zero.length}  ERR/TIMEOUT: ${errs.length}  (movie-capable probed: ${results.length}, anime-only skipped: ${srcs.length - movieCapable.length})`);
console.log('ZERO list:', zero.map(r => r.sid).join(', ') || '(none)');
console.log('ERR list:', errs.map(r => `${r.sid}(${(r.error || 'timeout').slice(0, 40)})`).join(', ') || '(none)');

// persist
const out = { titleId: TITLE_ID, base: BASE, at: new Date().toISOString(), results, roundTotal: round.length, roundGroups: Object.fromEntries(bySource) };
const { writeFileSync } = await import('node:fs');
writeFileSync(new URL('./task289_title_audit.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('\nsaved scripts/task289_title_audit.json');
