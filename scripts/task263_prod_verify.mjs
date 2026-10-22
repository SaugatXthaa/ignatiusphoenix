// Task 263 — prod E2E verify @1.9.10
//   1. busters served (css 161 / js 196)
//   2. vidy: THREE back-to-back /debug/source rounds (the pre-fix shape armed
//      a 300s cooldown and fast-zeroed rounds 2-3 @43ms; post-fix rounds must
//      deliver or stale-serve)
//   3. rogmovies Dhamaal 4 (480p row restored?), vegamovies2 Inception
//      (revived?), anisnatch Frieren (unchanged 15)
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function j(url, timeout = 90000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return { _raw: t.slice(0, 100) }; }
}

// 1. busters
const css = await fetch(`${BASE}/public/configure.css?v=161`);
const js = await fetch(`${BASE}/public/configure.js?v=196`);
log('busters: css', css.status, 'js', js.status);

// 2. vidy × 3 back-to-back (no sleep — the burst shape that starved prod)
for (let i = 1; i <= 3; i++) {
  const d = await j(`${BASE}/debug/source/vidy?type=movie&id=tmdb:27205`);
  log(`vidy #${i}: count=${d.count} ${d.durationMs}ms`);
  (d.logs || []).slice(-4).forEach((l) => log('   log:', String(l).slice(0, 150)));
}

// 3. the other three sources
const checks = [
  ['rogmovies', 'movie', 'tmdb:1303331', 'Dhamaal 4'],
  ['vegamovies2', 'movie', 'tmdb:27205', 'Inception'],
  ['anisnatch', 'series', 'tmdb:209867:1:1', 'Frieren S1E1'],
];
for (const [src, type, id, label] of checks) {
  const d = await j(`${BASE}/debug/source/${src}?type=${type}&id=${encodeURIComponent(id)}`);
  log(`${src} [${label}]: count=${d.count} ${d.durationMs}ms err=${d.error || 'none'}`);
  (d.logs || []).slice(-3).forEach((l) => log('   log:', String(l).slice(0, 130)));
}

// 4. vidy anime path (JJK S1E1 tmdb 127532) — anikoto marker + city fallback
const d = await j(`${BASE}/debug/source/vidy?type=series&id=tmdb:127532:1:1`);
log(`vidy JJK S1E1: count=${d.count} ${d.durationMs}ms`);
(d.logs || []).slice(-5).forEach((l) => log('   log:', String(l).slice(0, 150)));
