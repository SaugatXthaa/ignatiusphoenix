// Task 250 probe 3 — header variations on anikoto/sources-id + CURRENT vidy.st bundle re-RE.
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PROVIDER = 'jujutsu-kaisen-tv-8ssye';

async function call(url, headers, label) {
  try {
    const res = await gotScraping.get(url, {
      headers, timeout: { request: 15000 }, throwHttpErrors: false, http2: false, followRedirect: true,
    });
    let out = { label, status: res.statusCode, len: (res.body || '').length };
    try {
      const j = JSON.parse(res.body);
      const ms = j?.mediaSources || {};
      out.sources = (ms.sources || []).length;
      out.subs = (ms.subtitles || []).length;
      out.eps = (j?.details?.episodes || []).length;
    } catch { out.parse = 'non-json'; }
    return out;
  } catch (e) { return { label, error: String(e.message || e).slice(0, 100) }; }
}

const URL1 = `https://api.wecollege.net/anikoto/sources-id?providerId=${PROVIDER}&episodeId=1&dub=false`;
const variants = [
  ['baseline-vidy-referer', { 'User-Agent': UA, Referer: 'https://vidy.st/' }],
  ['anime-vidy-referer', { 'User-Agent': UA, Referer: 'https://anime.vidy.st/' }],
  ['origin+referer', { 'User-Agent': UA, Referer: 'https://vidy.st/', Origin: 'https://vidy.st' }],
  ['xhr', { 'User-Agent': UA, Referer: 'https://vidy.st/', 'X-Requested-With': 'XMLHttpRequest' }],
  ['browser-accept', { 'User-Agent': UA, Referer: 'https://vidy.st/', Accept: 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.9' }],
];
console.log('=== header variations ===');
for (const [label, headers] of variants) {
  console.log(JSON.stringify(await call(URL1, headers, label)));
  await sleep(800);
}

// Current vidy.st anime page: which build is live and does the chain still match?
console.log('\n=== vidy.st anime page (current build) ===');
const page = await gotScraping.get('https://vidy.st/anime/113415/1', {
  headers: { 'User-Agent': UA, Accept: 'text/html' }, timeout: { request: 20000 }, throwHttpErrors: false, http2: false,
});
console.log('page status:', page.statusCode, 'len:', (page.body || '').length);
const html = String(page.body || '');
// collect build chunks
const chunks = [...new Set([...html.matchAll(/\/_next\/static\/(chunks|css)\/[^"'?\\]+/g)].map((m) => m[0]))];
console.log('chunks referenced:', chunks.length);
const paramsChunk = chunks.find((c) => c.includes('%5B...params%5D') || c.includes('params'));
console.log('params chunk:', paramsChunk);
// save for RE
const fs = await import('fs');
fs.mkdirSync('/home/z/my-project/phoenix-analysis/scripts/task250_bundles', { recursive: true });
fs.writeFileSync('/home/z/my-project/phoenix-analysis/scripts/task250_anime_page.html', html);
let dl = 0;
for (const c of chunks) {
  if (!c.endsWith('.js')) continue;
  const url = `https://vidy.st${c}`;
  try {
    const r = await gotScraping.get(url, { headers: { 'User-Agent': UA }, timeout: { request: 20000 }, throwHttpErrors: false, http2: false });
    if (r.statusCode === 200) {
      const name = c.split('/').pop();
      fs.writeFileSync(`/home/z/my-project/phoenix-analysis/scripts/task250_bundles/${name}`, r.body);
      dl++;
      if (String(r.body).includes('anikoto')) console.log('  ↑ chunk contains ANIKOTO ref:', name, 'len', r.body.length);
    }
  } catch { /* skip */ }
}
console.log('downloaded', dl, 'js chunks');
console.log('DONE');
