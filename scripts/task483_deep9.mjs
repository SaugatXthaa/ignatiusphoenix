// Task 483 deep-9: (A) anisnatch black-box api/search with the meta token;
// (B) animelover watch.js reload handling + /watch session cookie + check
// with cookie. Run from repo root: node scripts/task483_deep9.mjs
import { gotScraping } from 'got-scraping';

const UA131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const g = (s, n = 200) => String(s).slice(0, n).replace(/\s+/g, ' ');
const grab = (url, extra = {}) => gotScraping({ url, headers: { 'User-Agent': UA131, ...extra }, throwHttpErrors: false, timeout: { request: 15000 } });

// ---------- A. anisnatch api/search with meta token ----------
console.log('===== anisnatch api/search shapes =====');
const home = await grab('https://anisnatch.top/home', { 'Accept': 'text/html' });
const hh = String(home.body || '');
const tok = (hh.match(/<meta name="token" content="([0-9a-f]+)"/) || [])[1];
console.log(`meta token: ${tok || '(none)'}`);
const body = JSON.stringify({ keyword: 'suzume', page: 1 });
const shapes = [
  ['token header only        ', { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Referer': 'https://anisnatch.top/home', ...(tok ? { token: tok } : {}) }],
  ['x-token header           ', { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Referer': 'https://anisnatch.top/home', ...(tok ? { 'x-token': tok } : {}) }],
  ['token + XRW              ', { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Referer': 'https://anisnatch.top/home', 'X-Requested-With': 'XMLHttpRequest', ...(tok ? { token: tok } : {}) }],
];
for (const [tag, hdrs] of shapes) {
  try {
    const r = await grab('https://anisnatch.top/api/search', { method: 'POST', body, ...hdrs });
    const raw = r.rawBody ? Buffer.from(r.rawBody) : Buffer.from(String(r.body || ''), 'latin1');
    const isPng = raw[0] === 0x89 && raw[1] === 0x50;
    console.log(`POST ${tag}: ${r.statusCode} bytes=${raw.length} png=${isPng} head: ${g(isPng ? '(png)' : raw.toString('utf8'), 170)}`);
  } catch (e) { console.log(`POST ${tag} ERR ${String(e).slice(0, 70)}`); }
}
// GET with token query param variant
try {
  const r = await grab(`https://anisnatch.top/api/search?keyword=suzume&page=1${tok ? `&token=${tok}` : ''}`, { 'Accept': 'application/json', 'Referer': 'https://anisnatch.top/home' });
  const raw = r.rawBody ? Buffer.from(r.rawBody) : Buffer.from(String(r.body || ''), 'latin1');
  console.log(`GET ?token= : ${r.statusCode} png=${raw[0] === 0x89 && raw[1] === 0x50} head: ${g(raw.toString('utf8'), 170)}`);
} catch (e) { console.log('GET ERR', String(e).slice(0, 70)); }

// ---------- B. animelover ----------
console.log('\n===== animelover watch session + reload handling =====');
const w = await grab('https://animelover.site/js/pages/watch.js?v=f1c1178801');
const wb = String(w.body || '');
for (const pat of ['turnstile', 'reload', 'waitOf', 'Retry-After', 'retry-after', 'setTimeout']) {
  let i = -1, hits = 0;
  while ((i = wb.indexOf(pat, i + 1)) >= 0 && hits < 3) { console.log(`   [${pat}] ...${g(wb.slice(Math.max(0, i - 90), i + 150))}...`); hits++; }
  if (!hits) console.log(`   [${pat}] (none)`);
}
const wp = await grab('https://animelover.site/watch/ore-dake-level-up-na-ken/episode-1', { 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Site': 'none' });
const wsc = wp.headers['set-cookie'];
const cookie = (Array.isArray(wsc) ? wsc : wsc ? [wsc] : []).map(c => String(c).split(';')[0]).join('; ');
console.log(`\n/watch nav -> ${wp.statusCode} ${String(wp.body || '').length}B set-cookie: ${cookie || '(none)'}`);
if (cookie) {
  const r = await grab('https://animelover.site/api/stream/check/151807/1?nocache=1', { 'Accept': 'application/json', 'Referer': 'https://animelover.site/watch/ore-dake-level-up-na-ken/episode-1', 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty', 'Cookie': cookie });
  console.log(`check with watch cookie: ${r.statusCode} head: ${g(r.body, 170)}`);
}
