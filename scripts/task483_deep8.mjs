// Task 483 deep-8: (A) anisnatch main.min.js — the real SPA logic bundle;
// (B) animelover watch.js — the reload/turnstile/token handling around
// /api/stream/check.
// Run from repo root: node scripts/task483_deep8.mjs
import { gotScraping } from 'got-scraping';
import vm from 'node:vm';

const UA131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const g = (s, n = 220) => String(s).slice(0, n).replace(/\s+/g, ' ');
const grab = (url, extra = {}) => gotScraping({ url, headers: { 'User-Agent': UA131, ...extra }, throwHttpErrors: false, timeout: { request: 20000 } });

// ---------- A. anisnatch main.min.js ----------
console.log('===== anisnatch main.min.js =====');
const m = await grab('https://anisnatch.top/assets/script/main.min.js?v1.4.7');
const mb = String(m.body || '');
console.log(`main.min.js -> ${m.statusCode} ${mb.length}B head: ${g(mb, 150)}`);
// plain-string endpoint hits first
for (const pat of ['/api/', 'api/search', '/search', 'video/', 'gateway', 'ungzip', 'meta[name', 'token', 'XMLHttp', 'fetch(', 'XHR']) {
  let i = -1, hits = 0;
  while ((i = mb.indexOf(pat, i + 1)) >= 0 && hits < 3) { console.log(`   [${pat}] ...${g(mb.slice(Math.max(0, i - 70), i + 130))}...`); hits++; }
  if (!hits) console.log(`   [${pat}] (none)`);
}
// obfuscated? find its string array + decoders and decode like before
const arrFnM = mb.match(/function (\w+)\(\)\{var (\w+)=\[/);
if (arrFnM) {
  console.log(`\nmain is obfuscated too (array fn ${arrFnM[1]}) — brute-decoding:`);
  const ai = mb.indexOf(`function ${arrFnM[1]}(){`);
  const arrStart = mb.indexOf('[', ai);
  console.log('array region head:', g(mb.slice(ai, ai + 150)));
  let depth = 0, end = -1, inStr = false, esc = false;
  for (let i = arrStart; i < mb.length; i++) {
    const c = mb[i];
    if (esc) { esc = false; continue; }
    if (c === '\\') { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === '[') depth++;
    if (c === ']') { depth--; if (!depth) { end = i; break; } }
  }
  console.log(`array literal ${arrStart}..${end} (${end - arrStart + 1}B)`);
  let arr = null;
  try { arr = JSON.parse(mb.slice(arrStart, end + 1)); } catch (e) { console.log('JSON.parse failed:', String(e).slice(0, 80)); }
  if (!Array.isArray(arr)) { try { arr = eval(`(${mb.slice(arrStart, end + 1)})`); } catch (e) { console.log('eval failed:', String(e).slice(0, 80)); } }
  if (!Array.isArray(arr)) { console.log('array extraction failed — skipping decode'); process.exit(0); }
  const decs = [...mb.matchAll(/function (\w+)\((\w+),?(\w+)?\)\{return \2-=(\d+),(\w+)\(\)\[\2\]\}/g)];
  console.log(`array ${arr.length} strings; decoders: ${decs.map(d => `${d[1]}@${d[4]}`).join(',')}`);
  const ctx = { console, window: {}, document: { querySelector: () => ({ content: '' }), cookie: '', addEventListener: () => {} }, XMLHttpRequest: function () {}, location: { href: 'https://anisnatch.top/home' }, pako: { ungz: () => '', inflate: () => '' }, navigator: { userAgent: UA131 }, setTimeout, setInterval, clearTimeout };
  try {
    vm.createContext(ctx);
    vm.runInContext(mb, ctx, { timeout: 8000 });
    for (const d of decs) {
      const out = vm.runInContext(`(function(){const f=${d[1]};const o=[];for(let i=${d[4]};i<${Number(d[4]) + arr.length};i++){try{const s=f(i);if(typeof s==='string')o.push(i+':'+s)}catch(e){}};return o.join('|')})()`, ctx, { timeout: 8000 });
      const interesting = out.split('|').filter(s => /api|search|video|stream|token|\.php|gateway|watch|episode|Referer|Content|auth|\/|\.|\?|&/i.test(s));
      console.log(`decoded via ${d[1]}: ${interesting.length}`);
      console.log(interesting.slice(0, 80).join('\n'));
    }
  } catch (e) { console.log('vm ERR', String(e).slice(0, 120)); }
}

// ---------- B. animelover watch.js reload handling ----------
console.log('\n===== animelover watch.js reload/turnstile handling =====');
const w = await grab('https://animelover.site/js/pages/watch.js?v=f1c1178801');
const wb = String(w.body || '');
console.log(`watch.js -> ${w.statusCode} ${wb.length}B`);
for (const pat of ['turnstile', 'reload', 'waitOf', 'checkSources', 'retry', 'nocache', 'X-', 'credentials']) {
  let i = -1, hits = 0;
  while ((i = wb.indexOf(pat, i + 1)) >= 0 && hits < 3) { console.log(`   [${pat}] ...${g(wb.slice(Math.max(0, i - 90), i + 150))}...`); hits++; }
  if (!hits) console.log(`   [${pat}] (none)`);
}
