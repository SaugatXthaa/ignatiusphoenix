#!/usr/bin/env node
// Task 441: root-cause probe for the Task 440b zero-list sources.
// Phase 1: prod /debug/source solo probes (cache-bypassing, niche-correct titles).
// Usage: node scripts/task441_flaky_probe.mjs [srcFilter ...]   (filters subset by name)

const BASE = process.env.PROD_BASE || 'https://ignatiusphoenix-7u20.onrender.com';
const ROUNDS = parseInt(process.env.ROUNDS || '2', 10);

// Niche-correct matrix (ids validated: 872906 Jawan, 375315 The Salesman,
// 1429/31910/372058 = repo-historical anime ids, 4154796 Endgame, 0338013 control)
const MATRIX = [
  { src: 'bollyflix', tests: [
    { type: 'movie', id: 'tmdb:872906', label: 'Jawan' },
  ]},
  { src: 'hindmoviez', tests: [
    { type: 'movie', id: 'tmdb:872906', label: 'Jawan' },
  ]},
  { src: 'movieshuntv2', tests: [
    { type: 'movie', id: 'tt4154796', label: 'Endgame' },
    { type: 'movie', id: 'tmdb:872906', label: 'Jawan' },
  ]},
  { src: 'rogmovies', tests: [
    { type: 'movie', id: 'tt4154796', label: 'Endgame' },
  ]},
  { src: 'videasy', tests: [
    { type: 'movie', id: 'tt4154796', label: 'Endgame' },
  ]},
  { src: 'castle', tests: [
    { type: 'movie', id: 'tt0338013', label: 'EternalSunshine' },
  ]},
  { src: 'animecube', tests: [
    { type: 'series', id: 'tmdb:1429:1:1', label: 'AoT S1E1' },
    { type: 'movie', id: 'tmdb:372058', label: 'YourName' },
  ]},
  { src: 'anisnatch', tests: [
    { type: 'series', id: 'tmdb:1429:1:1', label: 'AoT S1E1' },
  ]},
  { src: 'persianstremio', tests: [
    { type: 'movie', id: 'tmdb:375315', label: 'TheSalesman' },
  ]},
];

const filters = process.argv.slice(2);
const targets = filters.length ? MATRIX.filter(m => filters.some(f => m.src.includes(f))) : MATRIX;

function classify(streams) {
  if (!Array.isArray(streams)) return { n: -1, kinds: 'NOT_ARRAY' };
  const kinds = { hls: 0, other: 0, proxied: 0 };
  const quals = new Set();
  for (const s of streams) {
    const u = s?.url || '';
    if (/\.m3u8/i.test(u)) kinds.hls++; else kinds.other++;
    if (u.includes('/proxy')) kinds.proxied++;
    if (s?.quality) quals.add(String(s.quality));
  }
  return { n: streams.length, kinds: `hls=${kinds.hls} other=${kinds.other} proxied=${kinds.proxied} q=[${[...quals].slice(0, 5).join(',')}]` };
}

async function hitSource(src, t) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/debug/source/${src}?type=${t.type}&id=${encodeURIComponent(t.id)}`, {
      signal: AbortSignal.timeout(95000),
    });
    const ms = Date.now() - t0;
    const bodyText = await res.text();
    if (!res.ok) return { ok: false, ms, raw: `HTTP ${res.status}: ${bodyText.slice(0, 220)}` };
    let j;
    try { j = JSON.parse(bodyText); } catch { return { ok: false, ms, raw: `NON-JSON: ${bodyText.slice(0, 220)}` }; }
    const streams = Array.isArray(j) ? j : (j.results || []);
    const c = classify(streams);
    const extra = Array.isArray(j) ? '' : ` keys=[${Object.keys(j).slice(0, 8).join(',')}]` +
      (j.error ? ` err=${String(j.error).slice(0, 140)}` : '') +
      (j.verdict ? ` verdict=${String(j.verdict).slice(0, 140)}` : '') +
      (j.count != null ? ` countField=${j.count}` : '');
    const sample = streams.length ? ` sample="${(streams[0]?.title || streams[0]?.name || '').slice(0, 70)}"` : '';
    let logTail = '';
    if (process.env.VERBOSE && Array.isArray(j?.logs) && j.logs.length) {
      logTail = '\n    logs:\n' + j.logs.slice(-10).map(l => `      · ${String(typeof l === 'string' ? l : JSON.stringify(l)).slice(0, 190)}`).join('\n');
    }
    return { ok: c.n > 0, ms, raw: `${c.kinds}${extra}${sample}${logTail}` };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, raw: 'ERR ' + (e.message || e).slice(0, 80) };
  }
}

for (const { src, tests } of targets) {
  console.log(`\n===== ${src} =====`);
  for (const t of tests) {
    const results = [];
    for (let r = 1; r <= ROUNDS; r++) {
      const res = await hitSource(src, t);
      results.push(res);
      console.log(`  ${t.label} run${r}: ${res.ok ? 'OK' : 'ZERO/FAIL'} ${res.ms}ms | ${res.raw}`);
      if (r < ROUNDS) await new Promise(r2 => setTimeout(r2, 2500));
    }
    const wins = results.filter(r => r.ok).length;
    const avg = Math.round(results.reduce((a, r) => a + r.ms, 0) / results.length);
    console.log(`  >> ${t.label}: ${wins}/${ROUNDS} success, avg ${avg}ms`);
  }
}
console.log('\nDone.');
