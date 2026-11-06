// Task 483 deep-10: (A) animelover stream rung with al_v cookie — confirm
// reply shape; (B) anisnatch /video/<sourcePath> rung — status per transport.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const g = (s, n = 260) => String(s).slice(0, n).replace(/\s+/g, ' ');
const gsGet = (url, headers) => gotScraping({ url, headers, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 20000 } });

// ---------- A. animelover stream rung ----------
console.log('===== animelover stream rung (with al_v cookie) =====');
const wp = await gsGet('https://animelover.site/watch/ore-dake-level-up-na-ken/episode-1', { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8' });
const sc = wp.headers['set-cookie'];
const cookie = (Array.isArray(sc) ? sc : sc ? [sc] : []).map(c => String(c).split(';')[0]).join('; ');
console.log('cookie:', cookie.slice(0, 70));
const H = { 'User-Agent': UA, 'Accept': 'application/json', 'Referer': 'https://animelover.site/watch/ore-dake-level-up-na-ken/episode-1', 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty', ...(cookie ? { Cookie: cookie } : {}) };
for (const u of [
  'https://animelover.site/api/stream/s1/151807/sub/1?provider=HD-1',
  'https://animelover.site/api/stream/s1/151807/dub/1?provider=HD-1',
]) {
  try {
    const r = await gsGet(u, H);
    console.log(u.split('.site')[1], '->', r.statusCode, g(r.body, 240));
  } catch (e) { console.log(u, 'ERR', String(e).slice(0, 70)); }
}

// ---------- B. anisnatch /video/ rung ----------
console.log('\n===== anisnatch /video/ rung per transport =====');
const SRC = 'snatch/QZu0KeX-sieC6XJvRlEoaxone7ytPubSSJEsBS1TXxY/50594-1';
const VURL = `https://anisnatch.top/video/${SRC}`;
const ref = 'https://anisnatch.top/home';
try {
  const r = await gsGet(VURL, { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Referer: ref });
  const body = String(r.body || '');
  console.log(`got-scraping: ${r.statusCode} ${body.length}B head: ${g(body, 150)}`);
  console.log('  has "const source =":', /const source =/.test(body), '| has iframe id="player":', /iframe[^>]*id="player"/.test(body), '| png:', body.startsWith('\u0089PNG'));
} catch (e) { console.log('got ERR', String(e).slice(0, 80)); }
try {
  const r2 = await fetch(VURL, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Referer: ref }, signal: AbortSignal.timeout(15000), redirect: 'follow' });
  const b2 = await r2.text();
  console.log(`undici: ${r2.status} ${b2.length}B head: ${g(b2, 150)} | has "const source =": ${/const source =/.test(b2)}`);
} catch (e) { console.log('undici ERR', String(e).slice(0, 80)); }
