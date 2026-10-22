#!/usr/bin/env node
// Task 262 follow-ups: raw card dump for Conan anomalies + TMDB find for tt0242376.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const K = '439c478a771f35c05022f9feabcca01c';
const q = encodeURIComponent;

async function dump(id) {
  const r = await fetch(`${BASE}/debug/source/anipm?type=series&id=${q(id)}`, { signal: AbortSignal.timeout(120000) });
  const j = await r.json();
  console.log(`\n── ${id} → count=${j.count} ──`);
  for (const res of (j.results || [])) {
    console.log(JSON.stringify({ title: res.title, url: (res.url || '').slice(0, 95), meta: res.meta && { serverName: res.meta.serverName, audioLabel: res.meta.audioLabel, behavior: res.meta.behavior } }));
  }
  console.log('logs:', (j.logs || []).slice(-4).map(l => l.slice(0, 110)));
}

console.log('── TMDB find tt0242376 ──');
const f = await fetch(`https://api.themoviedb.org/3/find/tt0242376?api_key=${K}&external_source=imdb_id`, { signal: AbortSignal.timeout(20000) });
const fj = await f.json();
console.log('tv_hits:', (fj.tv_results || []).map(t => ({ id: t.id, name: t.name, orig: t.original_name })));

await dump('tmdb:30983:1:150');
await dump('tmdb:30983:1:1216');
await dump('tmdb:46260:1:1');
