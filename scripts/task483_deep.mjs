// Task 483 deep probe: (A) animotvslash undici-vs-got-scraping on the same
// moment; (B) anisnatch SPA bundle archaeology for the CURRENT api/search
// contract; (C) animelover /api/stream/check shape matrix on .site and .in.
// Run from repo root: node scripts/task483_deep.mjs
import { gotScraping } from 'got-scraping';

const UA131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const head = (b, n = 130) => String(b).slice(0, n).replace(/\s+/g, ' ');

// ---------- A. animotvslash: undici vs got-scraping, same moment ----------
const AURL = 'https://animotvslash.org/wp-json/wp/v2/search?search=Bleach&per_page=20&_fields=title,url';
console.log('===== A. animotvslash transport matrix =====');
try {
  const r = await fetch(AURL, { headers: { 'User-Agent': UA131, 'Accept': 'application/json' }, redirect: 'follow', signal: AbortSignal.timeout(12000) });
  console.log(`undici fetch (adapter shape) : ${r.status}  head: ${head(await r.text())}`);
} catch (e) { console.log('undici fetch ERR', String(e).slice(0, 80)); }
try {
  const r = await gotScraping({ url: AURL, headers: { 'User-Agent': UA131, 'Accept': 'application/json' }, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 12000 } });
  console.log(`got-scraping chrome          : ${r.statusCode}  head: ${head(r.body)}`);
} catch (e) { console.log('got-scraping ERR', String(e).slice(0, 80)); }

// ---------- B. anisnatch: find the current api/search contract ----------
console.log('\n===== B. anisnatch SPA bundle archaeology =====');
const SB = 'https://anisnatch.top';
let html = '';
try {
  const r = await gotScraping({ url: SB + '/home', headers: { 'User-Agent': UA131 }, headerGeneratorOptions: { browsers: ['chrome'] }, throwHttpErrors: false, timeout: { request: 15000 } });
  html = String(r.body || '');
  console.log(`/home -> ${r.statusCode} ${html.length}B`);
} catch (e) { console.log('/home ERR', String(e).slice(0, 80)); }
const srcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]).slice(0, 6);
console.log('scripts:', srcs.join(', ').slice(0, 300));
for (const s of srcs) {
  const url = s.startsWith('http') ? s : SB + s;
  try {
    const r = await gotScraping({ url, headers: { 'User-Agent': UA131 }, throwHttpErrors: false, timeout: { request: 15000 } });
    const js = String(r.body || '');
    console.log(`\n-- ${url.slice(0, 90)} -> ${r.statusCode} ${js.length}B`);
    for (const pat of ['api/search', '/api/', 'searchAnime', 'keyword', 'X-', 'x-csrf', 'authorization']) {
      const i = js.indexOf(pat);
      if (i >= 0) console.log(`   [${pat}] ...${js.slice(Math.max(0, i - 70), i + 130).replace(/\s+/g, ' ')}...`);
    }
  } catch (e) { console.log(`   ${url.slice(0, 60)} ERR ${String(e).slice(0, 60)}`); }
}
// random api path — is /api/* a catch-all pixel?
try {
  const r = await gotScraping({ url: SB + '/api/zzrandom9', headers: { 'User-Agent': UA131, 'Accept': 'application/json', 'Referer': SB + '/home' }, throwHttpErrors: false, timeout: { request: 10000 } });
  console.log(`\nGET /api/zzrandom9 -> ${r.statusCode} bytes=${(r.body || '').length} head=${head(r.rawBody ? Buffer.from(r.rawBody).toString('latin1') : r.body, 40)}`);
} catch (e) { console.log('random ERR', String(e).slice(0, 60)); }

// ---------- C. animelover: check-endpoint shape matrix ----------
console.log('\n===== C. animelover /api/stream/check matrix =====');
let alId = null;
try {
  const r = await gotScraping({
    url: 'https://graphql.anilist.co', method: 'POST',
    json: { query: 'query ($s:String){Page(perPage:3){media(search:$s,type:ANIME){id format title{romaji}}}', variables: { s: 'Solo Leveling' } },
    headers: { 'User-Agent': UA131, 'Accept': 'application/json' }, throwHttpErrors: false, timeout: { request: 15000 },
  });
  const media = JSON.parse(String(r.body))?.data?.Page?.media || [];
  alId = (media.find(m => m.format === 'TV') || media[0])?.id || null;
  console.log('AniList Solo Leveling ->', alId, media.map(m => `${m.id}:${m.title.romaji}`).join(' | ').slice(0, 120));
} catch (e) { console.log('graphql ERR', String(e).slice(0, 80)); }
if (alId) {
  for (const base of ['https://animelover.site', 'https://animelover.in']) {
    for (const [tag, fn] of [
      ['got-scraping adapter-shape', () => gotScraping({ url: `${base}/api/stream/check/${alId}/1`, headers: { 'User-Agent': UA131, 'Accept': 'application/json', 'Referer': base + '/home' }, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 15000 } })],
      ['plain undici adapter-shape', () => fetch(`${base}/api/stream/check/${alId}/1`, { headers: { 'User-Agent': UA131, 'Accept': 'application/json', 'Referer': base + '/home' }, signal: AbortSignal.timeout(15000) })],
    ]) {
      try {
        const r = await fn();
        const body = String(r.body ?? await r.text());
        console.log(`${base.replace('https://', '')} ${tag}: ${r.statusCode ?? r.status} head: ${head(body, 150)}`);
      } catch (e) { console.log(`${base} ${tag}: ERR ${String(e).slice(0, 70)}`); }
    }
  }
}
