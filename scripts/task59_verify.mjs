#!/usr/bin/env node
// Task 59 production verification: fixed family isolated + merged behavior.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const wait = ms => new Promise(r => setTimeout(r, ms));

async function probeOne(sourceId, spec) {
  const url = `${BASE}/debug/source/${sourceId}?type=${spec.type}&id=${encodeURIComponent(spec.id)}&full=0`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 55000);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const data = await res.json();
    return { id: sourceId, count: data.count ?? 0, ms: Date.now() - t0, timedOut: !!data.timedOut, error: (data.error || '').slice(0, 50) };
  } catch (e) { return { id: sourceId, count: -2, ms: Date.now() - t0, error: e.message.slice(0, 40) }; }
  finally { clearTimeout(timer); }
}

const MOVIE = { type: 'movie', id: 'tmdb:27205' };
const GOT = { type: 'series', id: 'tmdb:1399:1:1' };

console.log('--- Phase 1: fixed family ISOLATED (Inception) ---');
for (const id of ['hdhub4uv2', 'bollyflix', 'uhdmovies', 'stellar', 'rivestream', 'desiflix']) {
  const r = await probeOne(id, MOVIE);
  console.log(`${id.padEnd(14)} count=${String(r.count).padStart(3)} ${r.ms}ms ${r.timedOut ? 'TIMEDOUT' : ''} ${r.error}`);
  await wait(1500);
}

console.log('\n--- Phase 2: merged /debug/stream Inception (cold-ish) ---');
{
  const url = `${BASE}/debug/stream?type=movie&id=tmdb:27205`;
  const t0 = Date.now();
  const res = await fetch(url, { signal: AbortSignal.timeout(90000) });
  const data = await res.json();
  const rows = data.sources || [];
  const live = rows.filter(r => r.count > 0);
  const zero = rows.filter(r => r.count === 0);
  console.log(`total=${data.totalStreams} rows=${rows.length}/${data.sourceCount} live=${live.length} partial=${data.partial} wall=${Date.now() - t0}ms`);
  const watch = ['hdhub4uv2', 'bollyflix', 'desiflix', 'uhdmovies', 'stellar', 'rivestream', 'movieshuntv2', 'moviesdrivev2', 'hindmoviez', 'nowhdtime', 'netlio', 'zxcstream'];
  for (const w of watch) {
    const r = rows.find(x => x.id === w);
    console.log(`  ${w.padEnd(15)} ${r ? `count=${r.count} status=${r.status} dur=${r.durationMs}ms queue=${r.queueMs}ms` : 'NOT-IN-RESPONSE(background)'}`);
  }
}

await wait(8000);
console.log('\n--- Phase 3: merged round 2 (warm) ---');
{
  const url = `${BASE}/debug/stream?type=movie&id=tmdb:27205`;
  const res = await fetch(url, { signal: AbortSignal.timeout(90000) });
  const data = await res.json();
  const rows = data.sources || [];
  const live = rows.filter(r => r.count > 0);
  console.log(`total=${data.totalStreams} rows=${rows.length}/${data.sourceCount} live=${live.length} partial=${data.partial}`);
  const watch = ['hdhub4uv2', 'bollyflix', 'desiflix', 'uhdmovies', 'stellar', 'rivestream'];
  for (const w of watch) {
    const r = rows.find(x => x.id === w);
    console.log(`  ${w.padEnd(15)} ${r ? `count=${r.count} status=${r.status} dur=${r.durationMs}ms queue=${r.queueMs}ms` : 'NOT-IN-RESPONSE(background)'}`);
  }
}
