// Task 622 — full local source sweep: probe EVERY source with a movie + a series
// id through the real /debug/source endpoint, record counts + errors + log tails.
// Concurrency-capped to avoid self-inflicted CPU contention.
import { writeFileSync } from 'fs';

const BASE = process.env.SWEEP_BASE || 'http://127.0.0.1:7163';
const WAIT = parseInt(process.env.SWEEP_WAIT || '6000', 10);
const CONC = parseInt(process.env.SWEEP_CONC || '4', 10);

const PROBES = [
  { key: 'movie', url: `${BASE}/debug/source/%SRC%?type=movie&id=tmdb:1726&wait=${WAIT}` },      // Iron Man
  { key: 'series', url: `${BASE}/debug/source/%SRC%?type=series&id=tmdb:209867:1:1&wait=${WAIT}` }, // Frieren S1E1
];

let sources = [];
{
  const res = await fetch(`${BASE}/health`);
  const h = await res.json();
  sources = h.sources || [];
}
console.log(`sweep: ${sources.length} sources, wait=${WAIT}ms, conc=${CONC}`);
const report = {};
let done = 0;

async function probeOne(srcId, p) {
  const url = p.url.replace('%SRC%', srcId);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
    const j = await res.json();
    const cards = Array.isArray(j.results) ? j.results : [];
    return {
      count: typeof j.count === 'number' ? j.count : cards.length,
      durationMs: j.durationMs ?? (Date.now() - t0),
      timedOut: !!j.timedOut,
      errors: (j.errors || []).slice(0, 4),
      sample: cards.slice(0, 2).map(c => ({
        src: c?.meta?._src || c?.meta?.sourceId || '?',
        h: c?.meta?.height || null,
        t: String(c?.meta?.title || '').slice(0, 60),
      })),
      logTail: (j.logs || []).slice(-6).map(l => String(l).slice(0, 180)),
    };
  } catch (e) {
    return { count: -1, error: String(e?.message || e).slice(0, 120), durationMs: Date.now() - t0 };
  }
}

async function runPool(items, worker, conc) {
  let i = 0;
  const runners = Array.from({ length: conc }, async () => {
    while (i < items.length) {
      const idx = i++;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

await runPool(sources, async (srcId) => {
  const entry = {};
  for (const p of PROBES) {
    entry[p.key] = await probeOne(srcId, p);
  }
  report[srcId] = entry;
  done++;
  const m = entry.movie, s = entry.series;
  console.log(`[${done}/${sources.length}] ${srcId}: movie=${m.count} series=${s.count}${m.timedOut || s.timedOut ? ' TIMEOUT' : ''}`);
}, CONC);

writeFileSync('/tmp/source_sweep_report.json', JSON.stringify(report, null, 2));
console.log('report -> /tmp/source_sweep_report.json');

// summary buckets
const up = [], dead = [], partial = [];
for (const [id, e] of Object.entries(report)) {
  const mc = e.movie?.count ?? -1, sc = e.series?.count ?? -1;
  if (mc > 0 && sc > 0) up.push(`${id}(m${mc}/s${sc})`);
  else if (mc <= 0 && sc <= 0) dead.push(`${id}(m${mc}/s${sc})`);
  else partial.push(`${id}(m${mc}/s${sc})`);
}
console.log(`\nUP both: ${up.length}\n  ${up.join(', ')}`);
console.log(`\nPARTIAL (one lane): ${partial.length}\n  ${partial.join(', ')}`);
console.log(`\nDEAD both: ${dead.length}\n  ${dead.join(', ')}`);
