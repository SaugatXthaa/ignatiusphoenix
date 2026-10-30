#!/usr/bin/env node
// Task 59: isolate-vs-contend experiment on PRODUCTION.
// Phase 1: the "zero family" probed SEQUENTIALLY isolated (baseline).
// Phase 2: the same sources probed ALL-AT-ONCE (contend) + filler load.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const FAMILY = ['bollyflix', 'hdhub4uv2', 'movieshuntv2', 'uhdmovies', 'hindmoviez', 'stellar', 'rivestream', 'desiflix', 'nowhdtime', 'netlio', 'zxcstream'];
const FILLERS = ['cineby', 'cinewave', 'watchseries', 'necro', 'raflix', 'primeshows', '4khdhub', 'fourkhdhubone', 'videasy', 'playimdb', 'cinejoyaio', 'cinefreak', 'vidlink2', 'vidfast', 'meinecloud'];
const SPEC = { type: 'movie', id: 'tmdb:27205' }; // Inception

async function probeOne(sourceId) {
  const url = `${BASE}/debug/source/${sourceId}?type=${SPEC.type}&id=${encodeURIComponent(SPEC.id)}&full=0`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const data = await res.json();
    return { id: sourceId, count: data.count ?? 0, ms: Date.now() - t0, timedOut: !!data.timedOut, error: (data.error || '').slice(0, 60) };
  } catch (e) {
    return { id: sourceId, count: -2, ms: Date.now() - t0, error: e.message.slice(0, 40) };
  } finally { clearTimeout(timer); }
}

const wait = ms => new Promise(r => setTimeout(r, ms));

console.log('--- PHASE 1: sequential isolated (cache may help; that is fine, we compare relative) ---');
for (const id of FAMILY) {
  const r = await probeOne(id);
  console.log(`${id.padEnd(15)} count=${String(r.count).padStart(3)} ${r.ms}ms ${r.timedOut ? 'TIMEDOUT' : ''} ${r.error}`);
  await wait(1000);
}

console.log('\n--- PHASE 2: ALL AT ONCE (family + 15 fillers = contention) ---');
const all = [...FAMILY, ...FILLERS];
const t0 = Date.now();
const results = await Promise.all(all.map(id => probeOne(id)));
for (const r of results.sort((a, b) => b.ms - a.ms)) {
  console.log(`${r.id.padEnd(15)} count=${String(r.count).padStart(3)} ${r.ms}ms ${r.timedOut ? 'TIMEDOUT' : ''} ${r.error}`);
}
console.log('phase2 wall:', Date.now() - t0, 'ms');
