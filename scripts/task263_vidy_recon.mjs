// Task 263 — vidy RE recon: is the Task-248 contract still live, and did the
// site bundle move? Steps:
//   1. GET https://vidy.st/ → collect script chunk URLs
//   2. Fetch the chunks, grep for api hosts (wecollege | vidy | seed?mediaId)
//   3. Direct upstream probes: /seed?mediaId=27205, then miami/boise sources
//      with the Task-248 param shape + decrypt (magic mvm1 check)
//   4. anikoto leg probes: anime.vidy.st search + /anikoto/sources-id
// Run: node scripts/task263_vidy_recon.mjs
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const log = (...a) => console.log(...a);

async function get(url, opts = {}) {
  const r = await gotScraping({
    url, headers: { 'User-Agent': UA, Referer: 'https://vidy.st/', ...(opts.headers || {}) },
    timeout: { request: opts.timeout || 12000 }, throwHttpErrors: false, http2: false,
    ...(opts.method === 'POST' ? { method: 'POST', body: opts.body } : {}),
  });
  return { status: r.statusCode, body: r.body, headers: r.headers };
}

// ── 1. homepage + chunk discovery ──────────────────────────────────────────
const home = await get('https://vidy.st/');
log('home status', home.status, 'len', home.body?.length);
const chunks = [...new Set([...(home.body?.match(/\/_next\/static\/[^"']+\.js/g) || [])])];
log('chunks found:', chunks.length);
chunks.slice(0, 40).forEach((c) => log('  ', c));

const apiHits = new Set();
for (const c of chunks) {
  const u = c.startsWith('http') ? c : `https://vidy.st${c}`;
  let r;
  try { r = await get(u, { Referer: 'https://vidy.st/' }); } catch { continue; }
  if (r.status !== 200 || typeof r.body !== 'string') continue;
  // api host candidates
  for (const m of r.body.matchAll(/https?:\/\/[a-z0-9.-]*(?:wecollege|vidy|zenoak|paleoak|stormhive|qixno)[a-z0-9.-]*/gi)) {
    apiHits.add(m[0].replace(/[)"';]+$/, ''));
  }
  if (r.body.includes('/seed?mediaId') || r.body.includes('"/seed"') || r.body.includes('mvm1')) {
    log('  >> cipher/seed ref in chunk:', u, `(${r.body.length}b)`);
  }
}
log('api host hits:', [...apiHits]);

// ── 2. direct upstream probe (Task-248 contract) ───────────────────────────
const seed = await get('https://api.wecollege.net/seed?mediaId=27205');
log('seed status', seed.status, 'body', String(seed.body).slice(0, 200));

if (seed.status === 200) {
  let s; try { s = JSON.parse(seed.body).seed; } catch { s = null; }
  log('seed value:', s);
  if (s) {
    const q = new URLSearchParams({
      title: 'Inception', mediaType: 'movie', year: '2010', episodeId: '1', seasonId: '1',
      tmdbId: '27205', imdbId: 'tt1375666', enc: '2', seed: s,
    });
    for (const city of ['miami', 'boise', 'seattle', 'reno']) {
      const t0 = Date.now();
      const r = await get(`https://api.wecollege.net/${city}/sources?${q}`);
      let info = `status ${r.status} len ${String(r.body).length} @${Date.now() - t0}ms`;
      if (r.status === 200 && r.body) {
        try {
          const { vidyDecrypt } = await import('../src/nuvio/vidy.cjs');
          const j = vidyDecrypt(r.body, s, 27205);
          info += ` DECRYPT_OK sources=${(j.sources || []).length} subs=${(j.subtitles || []).length} q=${(j.sources || []).map((x) => x.quality).join('/')}`;
        } catch (e) { info += ` DECRYPT_FAIL ${String(e.message).slice(0, 60)}`; }
      }
      log(`city ${city}:`, info);
    }
  }
}

// ── 3. anikoto leg ─────────────────────────────────────────────────────────
const sr = await get('https://anime.vidy.st/api/search?keyword=Frieren&page=1');
log('anime search status', sr.status, String(sr.body).slice(0, 300));
try {
  const rows = JSON.parse(sr.body)?.results?.data || [];
  const fr = rows.find((x) => /frieren/i.test(x.title || ''));
  log('frieren row:', JSON.stringify(fr));
  if (fr) {
    const pid = String(fr.slug).split('/')[0];
    const ak = await get(`https://api.wecollege.net/anikoto/sources-id?providerId=${pid}&episodeId=1&dub=false`);
    log('anikoto sub status', ak.status, String(ak.body).slice(0, 300));
  }
} catch (e) { log('anikoto parse fail', String(e).slice(0, 100)); }
