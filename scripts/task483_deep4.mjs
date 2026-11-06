// Task 483 deep-4: (A) anisnatch ajax.min.js decode — fixed regexes (return
// keyword) + vm decode of every index-decoder; (B) animelover: live API open?
// session cookie on HTML nav? watch-page script that calls the stream API.
// Run from repo root: node scripts/task483_deep4.mjs
import { gotScraping } from 'got-scraping';
import vm from 'node:vm';

const UA131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const g = (s, n = 170) => String(s).slice(0, n).replace(/\s+/g, ' ');
const grab = (url, extra = {}) => gotScraping({ url, headers: { 'User-Agent': UA131, ...extra }, throwHttpErrors: false, timeout: { request: 15000 } });

// ---------- A. anisnatch ajax.min.js decode ----------
console.log('===== anisnatch ajax.min.js decode =====');
const ajx = await grab('https://anisnatch.top/assets/script/ajax.min.js?v1.4.7');
const js = String(ajx.body || '');
console.log('head:', g(js, 220));
const arrFn = js.match(/function (\w+)\(\)\{var (\w+)=\[/);
console.log('array fn:', arrFn ? arrFn[1] : '(none)');
const decs = [...js.matchAll(/function (\w+)\((\w+),?(\w+)?\)\{return \2-=(\d+),(\w+)\(\)\[\2\]\}/g)];
console.log('index decoders:', decs.map(m => `${m[1]}=arr${m[5]}-by-${m[4]}`).join(' ; ') || '(none)');
if (arrFn) {
  const ctx = { console, window: {}, document: { querySelector: () => ({ content: '' }), cookie: '' }, XMLHttpRequest: function () {}, location: { href: 'https://anisnatch.top/home' }, pako: { ungz: () => '', inflate: () => '' }, navigator: { userAgent: UA131 } };
  try {
    vm.createContext(ctx);
    vm.runInContext(js, ctx, { timeout: 5000 });
    for (const m of decs) {
      const out = vm.runInContext(`(function(){const f=${m[1]};const o=[];for(let i=${m[4]};i<${Number(m[4]) + 500};i++){try{const s=f(i);if(typeof s==='string')o.push(i+':'+s)}catch(e){}};return o.join('|')})()`, ctx, { timeout: 5000 });
      const strings = out.split('|').filter(s => /api|search|video|stream|token|\.php|gateway|\/|\./.test(s));
      console.log(`\ndecoded via ${m[1]}: ${strings.length} interesting`);
      console.log(strings.slice(0, 70).join('\n'));
    }
    console.log('\ncontext keys after run:', Object.keys(ctx.window).concat(Object.getOwnPropertyNames(ctx)).filter(k => !['console', 'window', 'document', 'XMLHttpRequest', 'location', 'pako', 'navigator'].includes(k)).join(','));
  } catch (e) { console.log('vm ERR', String(e).slice(0, 120)); }
}

// ---------- B. animelover ----------
console.log('\n===== animelover live API + session + watch page =====');
// B1. is the live search API open?
try {
  const r = await grab('https://animelover.site/api/live/quick?q=' + encodeURIComponent('solo leveling'),
    { 'Accept': 'application/json', 'Referer': 'https://animelover.site/home' });
  console.log(`GET /api/live/quick?q= -> ${r.statusCode} head: ${g(r.body, 200)}`);
} catch (e) { console.log('live/quick ERR', String(e).slice(0, 80)); }
// B2. does HTML navigation set a session cookie?
try {
  const r = await grab('https://animelover.site/home', { 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Site': 'none' });
  const sc = r.headers['set-cookie'];
  console.log(`GET /home (browser nav headers) -> ${r.statusCode} set-cookie: ${sc ? (Array.isArray(sc) ? sc : [sc]).map(c => String(c).split(';')[0]).join(' ; ').slice(0, 200) : '(none)'}`);
} catch (e) { console.log('home-nav ERR', String(e).slice(0, 80)); }
// B3. find an anime page -> its watch script -> the stream API call shape
let animeUrl = null;
try {
  const r = await grab('https://animelover.site/api/live/quick?q=' + encodeURIComponent('frieren'), { 'Accept': 'application/json', 'Referer': 'https://animelover.site/home' });
  const j = JSON.parse(String(r.body || 'null'));
  const row = (Array.isArray(j) ? j : (j?.results || j?.data || []))[0];
  animeUrl = row && (row.url || row.href || row.link);
  console.log('quick result:', JSON.stringify(row).slice(0, 220));
} catch (e) { console.log('quick frieren ERR', String(e).slice(0, 80)); }
if (animeUrl) {
  try {
    const r = await grab(animeUrl, { 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8', 'Referer': 'https://animelover.site/home' });
    const html = String(r.body || '');
    console.log(`\nanime page ${r.statusCode} ${html.length}B ${animeUrl.slice(0, 90)}`);
    const srcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]).filter(s => !s.includes('beacon'));
    console.log('page scripts:', srcs.join(' , ').slice(0, 400));
    for (const s of srcs) {
      const url = s.startsWith('http') ? s : 'https://animelover.site' + s;
      const w = await grab(url);
      const b = String(w.body || '');
      const hits = [];
      for (const pat of ['api/stream', 'stream/check', 'api/live']) {
        let i = b.indexOf(pat);
        if (i >= 0) hits.push(`[${pat}] ...${g(b.slice(Math.max(0, i - 90), i + 150))}...`);
      }
      if (hits.length) { console.log(`\n-- ${url.slice(0, 100)} -> ${w.statusCode} ${b.length}B`); hits.forEach(h => console.log('   ' + h)); }
    }
  } catch (e) { console.log('anime page ERR', String(e).slice(0, 80)); }
}
