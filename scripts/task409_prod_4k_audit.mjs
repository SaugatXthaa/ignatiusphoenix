// Task 409 — production-first 4K audit (verify, don't guess).
// 1) /status/data — real-traffic per-source telemetry (passive outcomes).
// 2) /debug/source probes on tmdb:157336 (Interstellar, Task-408 benchmark) for
//    every 4K-tagged source from live /sources.json — measures cards + 4K count.
// 3) One merged /stream round (what the phone actually hits) — wall ms + counts.
import fs from 'node:fs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const BENCH_ID = 'tmdb:157336'; // Interstellar
const OUT = '/home/z/my-project/phoenix-analysis/task409_prod_4k_audit.json';

const j = async (url, ms) => {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal, headers: { accept: 'application/json' } });
    const dt = Date.now();
    const body = await r.json().catch(() => null);
    return { status: r.status, dt, body };
  } catch (e) {
    return { status: 0, error: String(e).slice(0, 120) };
  } finally { clearTimeout(t); }
};

const count4K = (s) => {
  const hay = `${s?.meta?.title || ''} ${s?.meta?.quality || ''} ${s?.meta?.label || ''}`;
  return /4k|2160/i.test(hay) ? 1 : 0;
};

console.log('=== 1) /sources.json → 4K-tagged list ===');
const srcs = (await j(`${BASE}/sources.json`, 30000)).body || [];
const k4 = srcs.filter(s => (s.tags || []).some(t => /4k/i.test(t))).map(s => s.id);
console.log(`total=${srcs.length} 4K-tagged=${k4.length}\n${k4.join(', ')}`);

console.log('\n=== 2) /status/data real-traffic telemetry ===');
const st = await j(`${BASE}/status/data`, 30000);
fs.writeFileSync('/tmp/task409_status.json', JSON.stringify(st.body, null, 1));
// shape discovery
const sb = st.body || {};
console.log('status keys:', Object.keys(sb).slice(0, 12).join(', '));
const tel = sb.sources || sb.telemetry || [];
if (Array.isArray(tel) && tel.length) {
  const rows = tel.map(t => ({ id: t.id || t.source, ok: t.ok ?? t.delivered ?? t.success, fail: t.fail ?? t.errors ?? 0, lastMs: t.lastMs || t.avgMs || '' }));
  rows.sort((a, b) => (b.ok || 0) - (a.ok || 0));
  console.log('telemetry rows:', rows.length);
  for (const r of rows.slice(0, 12)) console.log(`  ${r.id}: ok=${r.ok} fail=${r.fail} ms=${r.lastMs}`);
  const zeros = rows.filter(r => (r.ok || 0) === 0);
  console.log(`zero-delivery sources (${zeros.length}):`, zeros.map(r => r.id).join(', '));
}

console.log(`\n=== 3) /debug/source probes on ${BENCH_ID} (concurrency 5) ===`);
const probe = async (id) => {
  const r = await j(`${BASE}/debug/source/${encodeURIComponent(id)}?type=movie&id=${BENCH_ID}`, 45000);
  const b = r.body || {};
  const cards = b.results || [];
  return {
    source: id,
    status: r.status,
    count: b.count ?? 0,
    timedOut: !!b.timedOut,
    error: b.error ? b.error.slice(0, 90) : undefined,
    ms: b.durationMs,
    k4: cards.reduce((a, c) => a + count4K(c), 0),
    sample: cards.slice(0, 3).map(c => (c.meta?.title || '').slice(0, 60)),
  };
};
const out = [];
const queue = [...k4];
const workers = Array.from({ length: 5 }, async () => {
  while (queue.length) {
    const id = queue.shift();
    const r = await probe(id);
    out.push(r);
    console.log(`  ${r.source}: count=${r.count} 4k=${r.k4} ms=${r.ms}${r.timedOut ? ' TIMEOUT' : ''}${r.error ? ' ERR=' + r.error : ''}`);
  }
});
await Promise.all(workers);

console.log('\n=== 4) merged /stream round (phone-path timing) ===');
const t0 = Date.now();
const sr = await j(`${BASE}/stream/movie/tt0816692.json`, 90000);
const wall = Date.now() - t0;
const strs = sr.body?.streams || [];
const k4streams = strs.filter(s => /4k|2160/i.test(`${s.title || ''} ${s.name || ''} ${s.description || ''}`)).length;
console.log(`HTTP ${sr.status} wall=${wall}ms streams=${strs.length} 4K-labeled=${k4streams}`);

out.sort((a, b) => (b.count - a.count) || a.source.localeCompare(b.source));
fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), bench: BENCH_ID, sources4k: k4, statusTelemetry: tel.length || null, probes: out, mergedRound: { http: sr.status, wallMs: wall, streams: strs.length, k4: k4streams } }, null, 1));
console.log(`\nsaved ${OUT}`);
const bad = out.filter(r => r.count === 0 || r.timedOut || r.error);
console.log(`zero/failed probes (${bad.length}):`, bad.map(r => `${r.source}(${r.timedOut ? 'TO' : r.error ? 'ERR' : '0c'})`).join(', '));
