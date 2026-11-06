// Task 483 deep-6: page-level archaeology.
// (A) anisnatch: /home card hrefs + meta token; /search page scripts + inline
//     JS call sites into the ajax layer.
// (B) animelover: al.js watchUrl/authHeaders definitions; a real watch page's
//     scripts -> the exact /api/stream/check call shape.
// Run from repo root: node scripts/task483_deep6.mjs
import { gotScraping } from 'got-scraping';

const UA131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const g = (s, n = 220) => String(s).slice(0, n).replace(/\s+/g, ' ');
const grab = (url, extra = {}) => gotScraping({ url, headers: { 'User-Agent': UA131, ...extra }, throwHttpErrors: false, timeout: { request: 15000 } });
const show = (b, pats, label) => {
  for (const pat of pats) {
    let i = -1, hits = 0;
    while ((i = b.indexOf(pat, i + 1)) >= 0 && hits < 3) { console.log(`   [${pat}] ...${g(b.slice(Math.max(0, i - 80), i + 140))}...`); hits++; }
    if (!hits) console.log(`   [${pat}] (none)`);
  }
};

// ---------- A. anisnatch ----------
console.log('===== anisnatch page-level =====');
const home = await grab('https://anisnatch.top/home', { 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8' });
const hh = String(home.body || '');
const hrefs = [...new Set([...hh.matchAll(/href="(\/[^"]{2,60})"/g)].map(m => m[1]))].slice(0, 20);
console.log('home hrefs:', hrefs.join(' , ').slice(0, 500));
console.log('home metas:', [...hh.matchAll(/<meta[^>]+name="(token|csrf[^"]*)"[^>]*>/g)].map(m => m[0]).join(' :: ') || '(no token meta in home)');
const search = await grab('https://anisnatch.top/search?keyword=suzume', { 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8', 'Referer': 'https://anisnatch.top/home' });
const sh = String(search.body || '');
console.log(`\n/search -> ${search.statusCode} ${sh.length}B`);
console.log('search scripts:', [...sh.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]).join(' , ').slice(0, 400));
const inl = [...sh.matchAll(/<script(?![^>]+src)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).filter(s => s.trim().length > 40);
console.log(`inline scripts: ${inl.length}`);
for (const s of inl.slice(0, 3)) { console.log('  inline >>>'); show(s, ['api', 'Ajax', 'ajax', 'ungz', 'search', 'token'], ''); }
for (const s of ['/assets/script/init.min.js?v1.4.7', '/assets/script/ajax.min.js?v1.4.7']) {
  const w = await grab('https://anisnatch.top' + s);
  const b = String(w.body || '');
  console.log(`\n-- ${s} call-sites:`);
  show(b, ['Ajax(', 'ajax(', '.ungz', 'meta[name', 'ajax.min', 'req(', 'request('], '');
}

// ---------- B. animelover ----------
console.log('\n===== animelover watch flow =====');
const al = await grab('https://animelover.site/js/al.js?v=fde1674dd8');
const alb = String(al.body || '');
for (const pat of ['watchUrl', 'authHeaders() {', 'function authHeaders', 'X-', 'Authorization']) {
  let i = -1, hits = 0;
  while ((i = alb.indexOf(pat, i + 1)) >= 0 && hits < 2) { console.log(`al.js [${pat}] ...${g(alb.slice(Math.max(0, i - 60), i + 160))}...`); hits++; }
  if (!hits) console.log(`al.js [${pat}] (none)`);
}
const wpage = await grab('https://animelover.site/watch/151807', { 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8', 'Referer': 'https://animelover.site/home' });
const wh = String(wpage.body || '');
console.log(`\n/watch/151807 -> ${wpage.statusCode} ${wh.length}B`);
if (wpage.statusCode === 200) {
  const srcs = [...wh.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]).filter(s => !s.includes('beacon'));
  console.log('watch scripts:', srcs.join(' , ').slice(0, 500));
  for (const s of srcs) {
    const url = s.startsWith('http') ? s : 'https://animelover.site' + s;
    const w = await grab(url);
    const b = String(w.body || '');
    if (/api\/stream|stream\/check/.test(b)) {
      console.log(`\n-- FOUND: ${url.slice(0, 100)} -> ${w.statusCode} ${b.length}B`);
      for (const pat of ['api/stream', 'stream/check', 'credentials', 'headers:', 'fetch(']) {
        let i = -1, hits = 0;
        while ((i = b.indexOf(pat, i + 1)) >= 0 && hits < 4) { console.log(`   [${pat}] ...${g(b.slice(Math.max(0, i - 90), i + 170))}...`); hits++; }
      }
    }
  }
}
