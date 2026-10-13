// Task 263 — vidy multi-consumer + mixed-window measurement (with decrypt):
//   A) fresh window: one seed → N city probes, DECRYPT each (is len≈120 an
//      encrypted empty/error, or real?)
//   B) mixed window: alternate seed+sources calls, count until 429
//   C) after 429: how long until SOURCES endpoint answers again
// Run: node scripts/task263_vidy_window2.mjs
import { gotScraping } from 'got-scraping';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { vidyDecrypt } = require_('../src/nuvio/vidy.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function call(url) {
  const r = await gotScraping({
    url, headers: { 'User-Agent': UA, Referer: 'https://vidy.st/', Accept: '*/*' },
    timeout: { request: 8000 }, throwHttpErrors: false, http2: false,
  });
  return { status: r.statusCode, body: String(r.body || '') };
}

async function getSeed(mediaId = 27205) {
  const r = await call(`https://api.wecollege.net/seed?mediaId=${mediaId}`);
  if (r.status !== 200) return { status: r.status, seed: null };
  try { return { status: 200, seed: JSON.parse(r.body).seed }; } catch { return { status: 200, seed: null }; }
}

const Q = (seed) => new URLSearchParams({ title: 'Inception', mediaType: 'movie', year: '2010', episodeId: '1', seasonId: '1', tmdbId: '27205', imdbId: 'tt1375666', enc: '2', seed });

// ── A) one seed → 6 cities, decrypt all ────────────────────────────────────
log('A) one seed → 6 cities (decrypted):');
const s1 = await getSeed();
log('  seed:', s1.status, s1.seed ? 'ok' : 'FAIL');
if (s1.seed) {
  for (const city of ['miami', 'boise', 'seattle', 'phoenix', 'atlanta', 'reno']) {
    const r = await call(`https://api.wecollege.net/${city}/sources?${Q(s1.seed)}`);
    let info = `${r.status} len ${r.body.length}`;
    if (r.status === 200 && r.body) {
      try {
        const j = vidyDecrypt(r.body, s1.seed, 27205);
        const n = (j.sources || []).length;
        info += n ? ` OK sources=${n} q=${j.sources.map((x) => x.quality).join('/')}` : ` OK but EMPTY sources (keys=${Object.keys(j).join(',')})`;
      } catch (e) { info += ` DECRYPT_FAIL(${String(e.message).slice(0, 40)})`; }
    } else info += ` body=${r.body.slice(0, 80)}`;
    log(`  ${city}:`, info);
  }
}

// ── B) fresh seed per city (the current code's shape) — mixed window ───────
log('B) fresh-seed-per-city × 6 (mixed window burn):');
for (const city of ['miami', 'boise', 'seattle', 'phoenix', 'atlanta', 'reno']) {
  const s = await getSeed();
  if (s.status !== 200 || !s.seed) { log(`  ${city}: seed ${s.status} — window closed`); continue; }
  const r = await call(`https://api.wecollege.net/${city}/sources?${Q(s.seed)}`);
  let info = `${r.status} len ${r.body.length}`;
  if (r.status === 200 && r.body) {
    try { const j = vidyDecrypt(r.body, s.seed, 27205); info += ` sources=${(j.sources || []).length}`; }
    catch (e) { info += ` DECRYPT_FAIL(${String(e.message).slice(0, 40)})`; }
  }
  log(`  ${city}:`, info);
}
