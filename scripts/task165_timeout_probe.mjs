// Task 165: does the configured max_timeout actually land on /stream?
// Compares default (no config) vs max_timeout=15 install-style segment URLs.
const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const enc = o => encodeURIComponent(JSON.stringify(o));
const CASES = [
  ['default (no config)', `${PROD}/stream/movie/tt1375666.json`],
  ['max_timeout=15', `${PROD}/${enc({ max_timeout: 15 })}/stream/movie/tt1375666.json`],
  ['max_timeout=15 + few sources', `${PROD}/${enc({ max_timeout: 15, sources: 'cinewave,vidfast,4khdhub' })}/stream/movie/tt1375666.json`],
  ['anime default', `${PROD}/stream/series/tt22248376:1:1.json`],
];
for (const [name, url] of CASES) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(115000) });
    const j = await r.json().catch(() => null);
    const n = j?.streams?.length ?? -1;
    console.log(`${name}: HTTP ${r.status} streams=${n} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e) {
    console.log(`${name}: ERROR ${((Date.now() - t0) / 1000).toFixed(1)}s ${String(e?.message || e).slice(0, 60)}`);
  }
  await new Promise(r => setTimeout(r, 6000));
}
