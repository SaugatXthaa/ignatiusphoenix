#!/usr/bin/env node
// Task 59: correct-field merged probe (status/durationMs/queueMs per source).
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const SPEC = { type: 'movie', id: 'tmdb:27205' }; // Inception

async function run(round) {
  const url = `${BASE}/debug/stream?type=${SPEC.type}&id=${encodeURIComponent(SPEC.id)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90000);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const data = await res.json();
    console.log(`\n=== round ${round}: ${Date.now() - t0}ms partial=${data.partial} totalStreams=${data.totalStreams} rows=${data.sources?.length}/${data.sourceCount}`);
    const rows = [...(data.sources || [])].sort((a, b) => (a.status || '').localeCompare(b.status || '') || a.id.localeCompare(b.id));
    for (const r of rows) {
      const flag = r.count > 0 ? 'LIVE   ' : r.status === 'timeout' ? 'TIMEOUT' : r.status === 'error' ? 'ERROR  ' : 'ZERO   ';
      console.log(`${flag} ${r.id.padEnd(18)} count=${String(r.count).padStart(3)} status=${(r.status || '?').padEnd(8)} dur=${r.durationMs}ms queue=${r.queueMs}ms`);
    }
  } catch (e) {
    console.log(`round ${round} ERROR: ${e.message}`);
  } finally { clearTimeout(timer); }
}

await run(1);
await new Promise(res => setTimeout(res, 20000)); // let background finish
await run(2);
