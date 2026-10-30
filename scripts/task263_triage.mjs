// Task 263 — isolated triage of the audit's all-zero + unclear sources,
// each with its own known-good title + signature read (prod, concurrency 1).
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PROBES = [
  // [src, type, id, label, expected-class]
  ['hdhub4uv2', 'movie', 'tmdb:27205', 'Inception', 'T/O in audit — re-probe'],
  ['katdrama', 'series', 'tmdb:93405:1:1', 'Squid Game', 'id-shape false zero'],
  ['nxsha', 'movie', 'tmdb:27205', 'Inception', '429 cooldown class'],
  ['animecube', 'series', 'tmdb:209867:1:1', 'Frieren', 'cooldown/negative-cache'],
  ['animo', 'series', 'tmdb:209867:1:1', 'Frieren', 'egress weather'],
  ['cineby', 'movie', 'tmdb:27205', 'Inception', 'filmu weather (recovered Task 261)'],
  ['cineby', 'series', 'tmdb:93405:1:1', 'Squid Game', 'series route check'],
  ['gogoanime', 'series', 'tmdb:209867:1:1', 'Frieren', 'rolling-window + dood 403'],
  ['multishows', 'movie', 'tmdb:27205', 'Inception', 'Livewire gate (permanent)'],
  ['movielinkbd', 'movie', 'tmdb:27205', 'Inception', 'CF challenge (watched)'],
  ['cinebyrocks', 'movie', 'tmdb:27205', 'Inception', 'iframe-only class'],
  ['reanime', 'series', 'tmdb:209867:1:1', 'Frieren', 'catalog gutted'],
  ['cinefreak', 'movie', 'tmdb:27205', 'Inception', 'OAuth+Turnstile (permanent)'],
];

for (const [src, type, id, label, cls] of PROBES) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${src}?type=${type}&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(75000) });
    const d = await r.json().catch(() => ({}));
    const tail = (d.logs || []).slice(-2).map((l) => String(l).slice(0, 110));
    log(`${src} [${label}] (${cls}): count=${d.count} ${d.durationMs || Date.now() - t0}ms${d.error ? ' ERR=' + d.error : ''}`);
    tail.forEach((l) => log('    ·', l));
  } catch (e) {
    log(`${src} [${label}]: PROBE FAIL ${String(e).slice(0, 60)}`);
  }
  await sleep(8000);
}
