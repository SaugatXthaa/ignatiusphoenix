// Task 483 deep-3: (A) anisnatch ajax.min.js string-table decode -> the real
// API paths/auth; (B) animelover.site bundle archaeology -> the token/cookie
// handshake behind {"error":"reload"}.
// Run from repo root: node scripts/task483_deep3.mjs
import { gotScraping } from 'got-scraping';
import vm from 'node:vm';

const UA131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const g = (s, n = 170) => String(s).slice(0, n).replace(/\s+/g, ' ');
const grab = (url) => gotScraping({ url, headers: { 'User-Agent': UA131 }, throwHttpErrors: false, timeout: { request: 15000 } });

// ---------- A. anisnatch string-table decode ----------
console.log('===== anisnatch ajax.min.js string table =====');
const aj = await grab('https://anisnatch.top/assets/script/ajax.min.js?v1.4.7');
const js = String(aj.body || '');
console.log(`bundle ${aj.statusCode} ${js.length}B`);
// decoder shapes: function X(r[,e]){return r-=N,Y()[r]} and RC4-style variants
const decoders = [...js.matchAll(/function (\w+)\((\w+),?(\w+)?\)\{\2-=(\d+),(\w+)\(\)\[\2\]\}/g)];
console.log('index decoders:', decoders.map(m => `${m[1]}(x)=${m[5]}()[x-${m[4]}]`).join(' ; ') || '(none)');
// find array-provider functions: function N(){var r=[...]; return r} (obfuscator style)
const arrays = [...js.matchAll(/function (\w+)\(\)\{(?:const|\var|let)? ?\w+=(\[[^\]]{200,}\])/g)];
console.log('array fns:', arrays.map(m => m[1]).join(',') || '(none)');
for (const m of decoders) {
  const off = Number(m[4]);
  const ctx = { pako: { ungz: () => '', inflate: () => '' }, console, window: {}, document: { querySelector: () => ({ content: '' }), cookie: '' }, XMLHttpRequest: function () {}, location: { href: 'https://anisnatch.top/home' } };
  try {
    vm.createContext(ctx);
    vm.runInContext(js, ctx, { timeout: 5000 });
    // call the decoder inside the same vm context
    const fn = m[1];
    const out = vm.runInContext(`(function(){const f=${fn};const o=[];for(let i=${off};i<${off + 420};i++){try{o.push(i+':'+f(i))}catch(e){}};return o.join(' | ')})()`, ctx, { timeout: 5000 });
    const strings = out.split(' | ').filter(s => /\/|\./.test(s) && s.length > 3);
    console.log(`decoded via ${fn} (offset ${off}): ${strings.length} path-like strings`);
    console.log(strings.slice(0, 60).join('\n'));
  } catch (e) { console.log(`decode ${fn} ERR ${String(e).slice(0, 100)}`); }
}

// ---------- B. animelover bundle archaeology ----------
console.log('\n===== animelover.site bundles =====');
const home = await grab('https://animelover.site/home');
const html = String(home.body || '');
console.log(`/home -> ${home.statusCode} ${html.length}B`);
console.log('meta tags:', [...html.matchAll(/<meta[^>]+>/g)].map(m => m[0]).slice(0, 10).join(' :: ').slice(0, 400));
const srcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]);
const inlines = [...html.matchAll(/<script(?![^>]+src)[^>]*>([\s\S]{0,300})/g)].map(m => g(m[1], 260));
console.log('script srcs:', srcs.join(' , ').slice(0, 400) || '(none)');
console.log('inline scripts:', inlines.length ? inlines.join('\n---\n').slice(0, 700) : '(none)');
for (const s of srcs.slice(0, 6)) {
  const url = s.startsWith('http') ? s : 'https://animelover.site' + (s.startsWith('/') ? s : '/' + s);
  try {
    const r = await grab(url);
    const b = String(r.body || '');
    console.log(`\n-- ${url.slice(0, 90)} -> ${r.statusCode} ${b.length}B`);
    for (const pat of ['api/stream', 'api/live', '/api/', 'stream/check', 'token', 'document.cookie', 'reload', 'headers']) {
      let i = -1, hits = 0;
      while ((i = b.indexOf(pat, i + 1)) >= 0 && hits < 2) {
        console.log(`   [${pat}] ...${g(b.slice(Math.max(0, i - 70), i + 120))}...`);
        hits++;
      }
      if (!hits) console.log(`   [${pat}] (none)`);
    }
  } catch (e) { console.log(`   ${url.slice(0, 60)} ERR ${String(e).slice(0, 60)}`); }
}
