// Task 483 deep-7: (A) animelover check endpoint with browser-context headers
// (Sec-Fetch-* / Origin / watch-page Referer), got-scraping AND undici, plus
// the real /api/stream/<srv> rung if check passes; (B) anisnatch SSR hunt:
// /search?query= server-rendered? init.min.js dynamic page-module loading?
// Run from repo root: node scripts/task483_deep7.mjs
import { gotScraping } from 'got-scraping';

const UA131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const g = (s, n = 200) => String(s).slice(0, n).replace(/\s+/g, ' ');
const grab = (url, extra = {}) => gotScraping({ url, headers: { 'User-Agent': UA131, ...extra }, throwHttpErrors: false, timeout: { request: 15000 } });

// ---------- A. animelover Sec-Fetch matrix ----------
console.log('===== animelover check: browser-context headers =====');
const CHECK = 'https://animelover.site/api/stream/check/151807/1?nocache=1';
const WATCH_REF = 'https://animelover.site/watch/ore-dake-level-up-na-ken/episode-1';
const shapes = [
  ['secfetch same-origin      ', { 'Accept': 'application/json', 'Referer': WATCH_REF, 'Origin': 'https://animelover.site', 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' }],
  ['secfetch+ Accept */*      ', { 'Accept': '*/*', 'Referer': WATCH_REF, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' }],
  ['origin only               ', { 'Accept': 'application/json', 'Referer': WATCH_REF, 'Origin': 'https://animelover.site' }],
];
for (const [tag, hdrs] of shapes) {
  try {
    const r = await grab(CHECK, hdrs);
    console.log(`got  ${tag}: ${r.statusCode} head: ${g(r.body, 150)}`);
  } catch (e) { console.log(`got  ${tag} ERR ${String(e).slice(0, 60)}`); }
}
try {
  const r = await fetch(CHECK, { headers: { 'User-Agent': UA131, 'Accept': 'application/json', 'Referer': WATCH_REF, 'Origin': 'https://animelover.site', 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' }, signal: AbortSignal.timeout(15000) });
  console.log(`undici same-origin shape : ${r.status} head: ${g(await r.text(), 150)}`);
} catch (e) { console.log(`undici ERR ${String(e).slice(0, 60)}`); }
// if check passes, try a real stream rung
try {
  const r = await grab(CHECK, shapes[0][1]);
  if (r.statusCode === 200) {
    const j = JSON.parse(String(r.body || 'null'));
    const srcs = j?.sources || [];
    console.log('check sources:', JSON.stringify(srcs).slice(0, 300));
    for (const s of srcs.slice(0, 2)) {
      const id2 = s.id;
      for (const lang of ['sub', 'dub']) {
        if (s[lang] === false) continue;
        const w = await grab(`https://animelover.site/api/stream/${id2}/151807/${lang}/1?nocache=1`, { ...shapes[0][1] });
        console.log(`stream ${id2}/${lang}: ${w.statusCode} head: ${g(w.body, 150)}`);
      }
    }
  }
} catch (e) { console.log('stream rung ERR', String(e).slice(0, 70)); }

// ---------- B. anisnatch SSR hunt ----------
console.log('\n===== anisnatch SSR hunt =====');
const q = await grab('https://anisnatch.top/search?query=suzume', { 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8', 'Referer': 'https://anisnatch.top/home' });
const qh = String(q.body || '');
console.log(`/search?query=suzume -> ${q.statusCode} ${qh.length}B`);
const hrefs = [...new Set([...qh.matchAll(/href="(\/[^"]{2,70})"/g)].map(m => m[1]))].slice(0, 15);
console.log('hrefs:', hrefs.join(' , ').slice(0, 400) || '(none — SPA shell)');
// cards might render from an embedded JSON state
for (const pat of ['window.__', 'application/json', '__DATA', 'initialState', 'suzume', 'Suzume']) {
  const i = qh.indexOf(pat);
  console.log(`shell [${pat}]: ${i >= 0 ? '...' + g(qh.slice(Math.max(0, i - 50), i + 120)) + '...' : '(none)'}`);
}
// init.min.js: dynamic module loading?
const init = await grab('https://anisnatch.top/assets/script/init.min.js?v1.4.7');
const ib = String(init.body || '');
for (const pat of ['import(', 'loadScript', 'appendChild', '.js?v', 'assets/script', 'pages/', 'location.pathname']) {
  let i = -1, hits = 0;
  while ((i = ib.indexOf(pat, i + 1)) >= 0 && hits < 2) { console.log(`init [${pat}] ...${g(ib.slice(Math.max(0, i - 60), i + 120))}...`); hits++; }
  if (!hits) console.log(`init [${pat}] (none)`);
}
