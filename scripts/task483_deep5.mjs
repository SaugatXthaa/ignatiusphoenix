// Task 483 deep-5: (A) anisnatch — extract string array, brute-force the
// rotation, print the decoded contract strings; (B) animelover — guest
// session token + watch page discovery + the exact stream API shape.
// Run from repo root: node scripts/task483_deep5.mjs
import { gotScraping } from 'got-scraping';

const UA131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const g = (s, n = 200) => String(s).slice(0, n).replace(/\s+/g, ' ');
const grab = (url, extra = {}) => gotScraping({ url, headers: { 'User-Agent': UA131, ...extra }, throwHttpErrors: false, timeout: { request: 15000 } });

// ---------- A. anisnatch string array brute decode ----------
console.log('===== anisnatch string-array brute decode =====');
const ajx = await grab('https://anisnatch.top/assets/script/ajax.min.js?v1.4.7');
const js = String(ajx.body || '');
const ai = js.indexOf('function a(){');
const arrStart = js.indexOf('[', ai);
// bracket-match the array literal
let depth = 0, end = -1, inStr = false, esc = false;
for (let i = arrStart; i < js.length; i++) {
  const c = js[i];
  if (esc) { esc = false; continue; }
  if (c === '\\') { esc = true; continue; }
  if (c === '"') { inStr = !inStr; continue; }
  if (inStr) continue;
  if (c === '[') depth++;
  if (c === ']') { depth--; if (!depth) { end = i; break; } }
}
const lit = js.slice(arrStart, end + 1);
let arr = [];
try { arr = JSON.parse(lit.replace(/(?<![:,\[]\s*)'/g, '"')); } catch { arr = eval(lit); } // array of plain strings
console.log(`array strings: ${arr.length}`);
function score(rot) {
  const r = arr.slice(rot).concat(arr.slice(0, rot));
  let s = 0;
  for (let i = 0; i < Math.min(60, r.length); i++) if (/^[\x20-\x7e]+$/.test(r[i])) s++;
  return s;
}
let best = 0, bestScore = -1;
for (let k = 0; k < arr.length; k++) { const s = score(k); if (s > bestScore) { bestScore = s; best = k; } }
const rot = arr.slice(best).concat(arr.slice(0, best));
console.log(`best rotation ${best} (score ${bestScore}/${Math.min(60, arr.length)})`);
const dec = (i) => rot[i - 257];
const interesting = [];
for (let i = 257; i < 257 + arr.length; i++) {
  let s; try { s = dec(i); } catch { continue; }
  if (typeof s === 'string' && /api|search|video|stream|token|\.php|gateway|watch|check|Referer|Content|auth|XMLHttp|GET|POST|open|send|setRe|respon|\/|\./i.test(s)) interesting.push(`${i}:${s}`);
}
console.log(interesting.join('\n'));

// ---------- B. animelover guest session + watch page ----------
console.log('\n===== animelover session + watch flow =====');
let tok = null;
try {
  const r = await grab('https://animelover.site/api/session', { 'Accept': 'application/json', 'Referer': 'https://animelover.site/home' });
  const b = String(r.body || '');
  console.log(`GET /api/session -> ${r.statusCode} head: ${g(b, 240)}`);
  try { tok = JSON.parse(b)?.token || null; } catch {}
} catch (e) { console.log('session ERR', String(e).slice(0, 80)); }
// watch page path discovery from topbar.js navigation
try {
  const r = await grab('https://animelover.site/js/topbar.js?v=874eaada98');
  const b = String(r.body || '');
  for (const pat of ['location.href', 'window.open', '/watch', 'history.push']) {
    let i = -1, hits = 0;
    while ((i = b.indexOf(pat, i + 1)) >= 0 && hits < 3) { console.log(`topbar [${pat}] ...${g(b.slice(Math.max(0, i - 60), i + 110))}...`); hits++; }
  }
} catch (e) { console.log('topbar ERR', String(e).slice(0, 80)); }
// check endpoint with Authorization variants
const CHECK = 'https://animelover.site/api/stream/check/151807/1';
for (const [tag, hdrs] of [
  ['no-auth             ', { 'Accept': 'application/json', 'Referer': 'https://animelover.site/watch/151807' }],
  ['Authorization bearer', { 'Accept': 'application/json', 'Referer': 'https://animelover.site/watch/151807', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }],
  ['X-Requested-With    ', { 'Accept': 'application/json', 'Referer': 'https://animelover.site/watch/151807', 'X-Requested-With': 'XMLHttpRequest' }],
]) {
  try {
    const r = await grab(CHECK, hdrs);
    console.log(`check ${tag}: ${r.statusCode} head: ${g(r.body, 140)}`);
  } catch (e) { console.log(`check ${tag} ERR ${String(e).slice(0, 60)}`); }
}
