// Task 357 — prod ground-truth probe for the 8 user-reported zero-stream sources.
// Hits the REAL production /debug/source route (request-scoped console capture)
// with 2 movies + 2 series per source, serially, and records count + verdict-
// relevant log lines. Evidence artifact for the fix wave; run artifacts live
// outside the repo per RUNBOOK, this script is committed as the record.
const BASE = process.env.BASE || 'https://ignatiusphoenix-7u20.onrender.com';

const SOURCES = process.env.SRCS
  ? process.env.SRCS.split(',')
  : ['hdhub4uv2', 'cinejoyaio', 'cineby', 'framextv', 'mapple', 'movieshuntv2', 'nxsha', 'stellar'];

// Inception + Dune Part Two (movies), Breaking Bad S1E1 + Frieren S1E1 (series).
// Series ids use the full tmdb:s:e form (Task 149 footgun: bare tt on series
// poisons the 10-min negative cache).
const TITLES = [
  { type: 'movie', id: 'tmdb:27205', label: 'Inception' },
  { type: 'movie', id: 'tmdb:693134', label: 'Dune Part Two' },
  { type: 'series', id: 'tmdb:1396:1:1', label: 'BreakingBad S1E1' },
  { type: 'series', id: 'tmdb:209867:1:1', label: 'Frieren S1E1' },
];

const TIMEOUT_MS = parseInt(process.env.PROBE_TIMEOUT_MS, 10) || 75_000;

async function probe(sourceId, t) {
  const url = `${BASE}/debug/source/${sourceId}?type=${t.type}&id=${encodeURIComponent(t.id)}`;
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await r.json().catch(() => ({}));
    const ms = Date.now() - t0;
    const results = Array.isArray(body.results) ? body.results : (Array.isArray(body) ? body : []);
    const logs = Array.isArray(body.logs) ? body.logs : [];
    // keep verdict-relevant lines: errors, cooldowns, gates, final counts
    const interesting = logs.filter((l) =>
      /error|fail|429|403|cooldown|rate|blocked|forbidden|timeout|ENOTFOUND|ECONN|502|503|522|Could not|definitive|negative cache|Returning|no results|zero|PoW|challenge|CF|cloudflare|turnstile|token|signature|handshake/i.test(l)
    ).slice(-8);
    return { sourceId, ...t, ms, status: r.status, count: results.length, logs: interesting, logCount: logs.length };
  } catch (e) {
    return { sourceId, ...t, ms: Date.now() - t0, status: 0, count: -1, error: e?.message || String(e), logs: [], logCount: 0 };
  }
}

const out = [];
for (const sid of SOURCES) {
  for (const t of TITLES) {
    const r = await probe(sid, t);
    out.push(r);
    console.log(`[${sid}] ${t.label}: count=${r.count} ${r.ms}ms http=${r.status}${r.error ? ' ERR=' + r.error : ''}`);
    for (const l of r.logs) console.log(`    | ${l.slice(0, 180)}`);
  }
}

console.log('\n=== SUMMARY ===');
for (const sid of SOURCES) {
  const rows = out.filter((r) => r.sourceId === sid);
  const ok = rows.filter((r) => r.count > 0).length;
  console.log(`${sid}: ${ok}/4 titles delivering — ${rows.map((r) => `${r.label}:${r.count}`).join(' ')}`);
}
const path = new URL('./task357_probe8_results.json', import.meta.url).pathname;
const { writeFileSync } = await import('node:fs');
writeFileSync(path, JSON.stringify({ generatedAt: new Date().toISOString(), base: BASE, results: out }, null, 2));
console.log('saved', path);
