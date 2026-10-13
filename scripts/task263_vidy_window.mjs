// Task 263 — measure api.wecollege.net's 429 window precisely:
//   A) rapid seed calls → count until first 429, capture headers (Retry-After?)
//   B) refill probe: poll seed every 10s after 429 until it answers 200 again
//   C) seed multi-consumer: ONE seed → miami sources repeatedly (how many
//      cities can one seed serve before 401?)
// Run: node scripts/task263_vidy_window.mjs
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function call(url) {
  const r = await gotScraping({
    url, headers: { 'User-Agent': UA, Referer: 'https://vidy.st/', Accept: '*/*' },
    timeout: { request: 8000 }, throwHttpErrors: false, http2: false,
  });
  const rl = {};
  for (const h of ['retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset']) {
    if (r.headers[h]) rl[h] = r.headers[h];
  }
  return { status: r.statusCode, headers: rl, body: String(r.body || '').slice(0, 120) };
}

// ── A) burn the window with seed calls ─────────────────────────────────────
log('A) rapid seed calls:');
let seed = null, burned = 0;
for (let i = 1; i <= 40; i++) {
  const r = await call(`https://api.wecollege.net/seed?mediaId=27205`);
  if (i <= 3 || r.status !== 200) log(`  #${i} ${r.status}`, JSON.stringify(r.headers), r.status === 200 ? '' : r.body.slice(0, 80));
  if (r.status === 200 && !seed) { try { seed = JSON.parse(r.body).seed; } catch { } }
  if (r.status === 429) { burned = i; break; }
}
log(`  window burned after ~${burned || '>40'} seed calls`);

// ── C) seed multi-consumer (run before refill probe) ───────────────────────
if (seed) {
  log('C) one seed → repeated city probes (miami):');
  const q = new URLSearchParams({ title: 'Inception', mediaType: 'movie', year: '2010', episodeId: '1', seasonId: '1', tmdbId: '27205', imdbId: 'tt1375666', enc: '2', seed });
  for (let i = 1; i <= 6; i++) {
    const r = await call(`https://api.wecollege.net/miami/sources?${q}`);
    log(`  city#${i} ${r.status} len≈${r.body.length}`, r.status !== 200 ? r.body.slice(0, 80) : '');
    if (r.status !== 200) break;
  }
}

// ── B) refill probe ────────────────────────────────────────────────────────
log('B) refill probe (seed every 10s):');
const t0 = Date.now();
for (let i = 0; i < 30; i++) {
  const r = await call(`https://api.wecollege.net/seed?mediaId=27205`);
  if (r.status === 200) { log(`  REFILLED after ${Math.round((Date.now() - t0) / 1000)}s`); break; }
  if (i % 3 === 0) log(`  +${Math.round((Date.now() - t0) / 1000)}s ${r.status}`, JSON.stringify(r.headers));
  await new Promise((x) => setTimeout(x, 10000));
}
