// Task 263 — prod probes with each source's OWN strong titles (the audit
// doctrine): rogmovies=Dhamaal 4, anisnatch=Frieren, vegamovies2=Inception.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const PROBES = [
  ['rogmovies', 'movie', 'tmdb:1303331', 'Dhamaal 4'],
  ['anisnatch', 'series', 'tmdb:209867:1:1', 'Frieren S1E1'],
  ['vegamovies2', 'movie', 'tmdb:27205', 'Inception'],
];

for (const [src, type, id, label] of PROBES) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${src}?type=${type}&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(90000) });
    const d = await r.json().catch(() => ({}));
    log(`${src} [${label}]: count=${d.count} err=${d.error || 'none'} ${d.durationMs || Date.now() - t0}ms`);
    (d.logs || []).slice(-5).forEach((l) => log('   log:', String(l).slice(0, 150)));
    (d.results || []).slice(0, 3).forEach((s) => log('   card:', String(s.title || s.name || '?').slice(0, 90), '|', String(s.url || '').slice(0, 70)));
  } catch (e) { log(`${src} probe failed:`, String(e).slice(0, 80)); }
  await new Promise((x) => setTimeout(x, 3000));
}
