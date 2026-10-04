// Full challenge solver: form path (browser-equivalent) with fallback to XHR path
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://multishows.top';
function evalJsfuckArith(expr) {
  if (!/^[+!()\[\]\d\s]+$/.test(expr)) throw new Error('unsafe expr');
  return Function('"use strict"; return (+' + expr + ');')();
}
function extractParams(html) {
  const ts = ([...html.matchAll(/'ts'\s*,\s*'(\d{10})'/g)].map(m => m[1]))[0];
  const vpath = (html.match(/o='(\/[0-9a-z]{20,60})'/) || [])[1];
  const e = evalJsfuckArith(html.match(/e=\+((?:\((?:[^()]|\([^()]*\))*\))+)/)[1]);
  const L = evalJsfuckArith(html.match(/L=\+((?:\((?:[^()]|\([^()]*\))*\))+)/)[1]);
  // form-path id: '7fa3b767c4'+C(Y)+C(0xce)+'c7' — resolve via table rotation
  const targetM = html.match(/\}\(a0d,0x([0-9a-f]+)\)\);/);
  const arr = Function('"use strict"; return ' + html.match(/function a0d\(\)\{var j=(\[[\s\S]*?\]);a0d=/)[1])();
  const loopM = html.match(/var a0k=\{u:(0x[0-9a-f]+),e:(0x[0-9a-f]+),d:(0x[0-9a-f]+),H:(0x[0-9a-f]+),J:(0x[0-9a-f]+)\},D=a0H,d=u\(\);while\(!!\[\]\)\{try\{var H=([^;]+);if\(H===e\)break/);
  const kk = { u: parseInt(loopM[1], 16), e: parseInt(loopM[2], 16), d: parseInt(loopM[3], 16), H: parseInt(loopM[4], 16), J: parseInt(loopM[5], 16) };
  let expr = loopM[6].replace(/a0k\.u/g, kk.u).replace(/a0k\.e/g, kk.e).replace(/a0k\.d/g, kk.d).replace(/a0k\.H/g, kk.H).replace(/a0k\.J/g, kk.J);
  const D_ = (i) => { const s = arr[i - 0xcc] ?? ''; const m = s.match(/^\d+/); return m ? m[0] : 'NaN'; };
  const fn = Function('D_', '"use strict"; return (' + expr.replace(/D\(/g, 'D_(') + ');');
  for (let rot = 0; rot < arr.length * 3; rot++) {
    let H; try { H = fn(D_); } catch { H = NaN; }
    if (H === parseInt(targetM[1], 16)) { break; }
    arr.push(arr.shift());
  }
  const tbl = (i) => arr[i - 0xcc] ?? '';
  const formId = '7fa3b767c4' + tbl(0xde) + tbl(0xce) + 'c7';
  const xhrId = ([...html.matchAll(/'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{1,12})'/g)].map(m => m.slice(1).join('')))[0];
  return { ts, vpath, wsidchk: e + L, formId, xhrId };
}
export async function solveChallenge(verbose = false) {
  const r0 = await fetch(BASE + '/', { headers: { 'user-agent': UA }, redirect: 'manual' });
  const html = await r0.text();
  const cookies = new Map();
  for (const c of (r0.headers.getSetCookie?.() || [])) { const [kv] = c.split(';'); const eq = kv.indexOf('='); cookies.set(kv.slice(0, eq).trim(), kv.slice(eq + 1).trim()); }
  const p = extractParams(html);
  if (verbose) console.log('params:', p);
  // FORM path (browser-equivalent): GET vpath?wsidchk&pdata&id&ts&cttl=0
  const q = new URLSearchParams({ wsidchk: String(p.wsidchk), pdata: 'https://multishows.top', id: p.formId, ts: p.ts, cttl: '0' });
  const url = BASE + p.vpath + '?' + q.toString();
  if (verbose) console.log('form verify:', url);
  const r1 = await fetch(url, { headers: { 'user-agent': UA, referer: BASE + '/', accept: 'text/html,application/xhtml+xml,*/*' }, redirect: 'manual' });
  const body1 = await r1.text();
  for (const c of (r1.headers.getSetCookie?.() || [])) { const [kv] = c.split(';'); const eq = kv.indexOf('='); cookies.set(kv.slice(0, eq).trim(), kv.slice(eq + 1).trim()); }
  if (verbose) { console.log('verify status:', r1.status, 'loc:', r1.headers.get('location'), 'body:', body1.slice(0, 120)); console.log('cookies:', [...cookies.keys()].join(',')); }
  const cookieHeader = [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  const r2 = await fetch(BASE + '/', { headers: { 'user-agent': UA, cookie: cookieHeader }, redirect: 'manual' });
  const html2 = await r2.text();
  const passed = !html2.includes('One moment, please') && !html2.includes('wsidchk');
  if (verbose) console.log('homepage retry:', r2.status, 'passed:', passed, 'len:', html2.length, html2.slice(0, 300));
  return { passed, cookieHeader, html: html2, status: r2.status };
}
const out = await solveChallenge(process.argv.includes('-v'));
console.log('PASSED:', out.passed, '| COOKIE:', out.cookieHeader.slice(0, 150));
