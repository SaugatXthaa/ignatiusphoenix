// Solver v3: tries both paths with the browser's 1s delay
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://multishows.top';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function evalJsfuckArith(expr) {
  if (!/^[+!()\[\]\d\s]+$/.test(expr)) throw new Error('unsafe expr');
  return Function('"use strict"; return (+' + expr + ');')();
}
async function attempt(v, delayMs) {
  const r0 = await fetch(BASE + '/', { headers: { 'user-agent': UA }, redirect: 'manual' });
  const html = await r0.text();
  const ts = ([...html.matchAll(/'ts'\s*,\s*'(\d{10})'/g)].map(m => m[1]))[0];
  const vpath = (html.match(/o='(\/[0-9a-z]{20,60})'/) || [])[1];
  const e = evalJsfuckArith(html.match(/e=\+((?:\((?:[^()]|\([^()]*\))*\))+)/)[1]);
  const L = evalJsfuckArith(html.match(/L=\+((?:\((?:[^()]|\([^()]*\))*\))+)/)[1]);
  const xhrId = ([...html.matchAll(/'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{1,12})'/g)].map(m => m.slice(1).join('')))[0];
  const formId = '7fa3b767c460b54a2be4d49030b349c7';
  await sleep(delayMs);
  const q = v === 'form'
    ? new URLSearchParams({ wsidchk: String(e + L), pdata: 'https://multishows.top', id: formId, ts, cttl: '0' })
    : new URLSearchParams({ id: xhrId, ts, wsidchk: String(e + L), pdata: 'https://multishows.top', cttl: '0', failedChecks: '0' });
  const url = BASE + vpath + '?' + q.toString();
  const r1 = await fetch(url, { headers: { 'user-agent': UA, referer: BASE + '/', accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }, redirect: 'manual' });
  const setc = r1.headers.getSetCookie?.() || [];
  return { v, status: r1.status, loc: r1.headers.get('location'), setc, ts };
}
for (const v of ['form', 'xhr']) {
  for (const d of [1200, 300]) {
    const r = await attempt(v, d);
    console.log(`path=${v} delay=${d} → ${r.status} loc=${r.loc || '-'} cookies=${r.setc.map(c => c.split('=')[0]).join(',')}`);
    if (r.setc.length) { console.log('SET-COOKIE:', r.setc[0].slice(0, 90)); process.exit(0); }
    await sleep(2500);
  }
}
