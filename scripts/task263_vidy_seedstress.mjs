// Task 263 — single-seed endurance test at FULL sweep scale:
//   one seed → 6 primary cities sequentially-batched (4/2, 600ms gaps) then
//   9 extended cities in 3 parallel batches of 3 — mirrors getStreams' shape.
//   Verdict = all decrypt OK? / where does it break?
// Run: node scripts/task263_vidy_seedstress.mjs
import { gotScraping } from 'got-scraping';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { vidyDecrypt } = require_('../src/nuvio/vidy.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(url) {
  const r = await gotScraping({
    url, headers: { 'User-Agent': UA, Referer: 'https://vidy.st/', Accept: '*/*' },
    timeout: { request: 8000 }, throwHttpErrors: false, http2: false,
  });
  return { status: r.statusCode, body: String(r.body || '') };
}
const Q = (seed) => new URLSearchParams({ title: 'Inception', mediaType: 'movie', year: '2010', episodeId: '1', seasonId: '1', tmdbId: '27205', imdbId: 'tt1375666', enc: '2', seed });

const seedResp = await call('https://api.wecollege.net/seed?mediaId=27205');
const seed = JSON.parse(seedResp.body).seed;
const t0 = Date.now();
log('seed ok, starting 15-city endurance run');

const cities = [
  ['miami', 'boise', 'seattle', 'phoenix'],
  ['atlanta', 'reno'],
  ['austin', 'munich', 'berlin'],
  ['paris', 'delhi', 'cancun'],
  ['madrid', 'portland', 'vegas'],
];
let ok = 0, fail = [];
for (let b = 0; b < cities.length; b++) {
  if (b > 0) await sleep(600);
  const rs = await Promise.all(cities[b].map(async (c) => {
    try { return { c, r: await call(`https://api.wecollege.net/${c}/sources?${Q(seed)}`) }; }
    catch (e) { return { c, r: { status: 0, body: `TIMEOUT ${String(e?.cause?.code || e?.code || e).slice(0, 30)}` } }; }
  }));
  for (const { c, r } of rs) {
    let note = '';
    if (r.status === 200 && r.body) {
      try { const j = vidyDecrypt(r.body, seed, 27205); note = `sources=${(j.sources || []).length}`; ok++; }
      catch (e) { note = `DECRYPT_FAIL(${String(e.message).slice(0, 30)})`; fail.push(c); }
    } else { note = `HTTP ${r.status} ${r.body.slice(0, 40)}`; fail.push(c); }
    log(`  ${c}: ${note} (+${Date.now() - t0}ms)`);
  }
}
log(`VERDICT: ${ok}/15 cities OK on ONE seed, failures: [${fail.join(',') || 'none'}], total ${Date.now() - t0}ms`);
