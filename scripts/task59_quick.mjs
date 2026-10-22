#!/usr/bin/env node
// Task 59 quick probe: bollyflix + desiflix (user-named) against production.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const TITLES = [
  { key: 'movie',  type: 'movie',  id: 'tmdb:27205' },          // Inception
  { key: 'series', type: 'series', id: 'tmdb:1399:1:1' },       // GoT S1E1
];

async function probe(sourceId, spec, attempt = 1) {
  const url = `${BASE}/debug/source/${sourceId}?type=${spec.type}&id=${encodeURIComponent(spec.id)}&full=1`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 55000);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const data = await res.json();
    const results = Array.isArray(data.results) ? data.results : [];
    return { source: sourceId, title: spec.key, attempt, count: data.count ?? 0,
      timedOut: !!data.timedOut, error: data.error || null, ms: Date.now() - t0,
      cards: results.slice(0, 3).map(r => ({ url: (r.url || '').slice(0, 120), format: r.format })) };
  } catch (e) {
    return { source: sourceId, title: spec.key, attempt, count: -2, error: e.message, ms: Date.now() - t0, cards: [] };
  } finally { clearTimeout(timer); }
}

const health = await (await fetch(`${BASE}/health`)).json();
console.log('deploy marker:', health.version || health.marker || JSON.stringify(health).slice(0, 200));
console.log('sources:', health.sources?.length);

for (const sid of ['bollyflix', 'desiflix']) {
  for (const spec of TITLES) {
    for (let a = 1; a <= 2; a++) {
      const r = await probe(sid, spec, a);
      console.log(JSON.stringify(r));
      await new Promise(res => setTimeout(res, 1500));
    }
  }
}
