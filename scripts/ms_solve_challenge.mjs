// wsidchk challenge solver for multishows.top
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://multishows.top';

function evalJsfuckArith(expr) {
  // expr contains only + ! ( ) [ ] digits after normalization — safe to eval as arithmetic
  if (!/^[+!()\[\]\d\s]+$/.test(expr)) throw new Error('unsafe expr: ' + expr.slice(0, 80));
  return Function('"use strict"; return (+' + expr + ');')();
}

export async function solveChallenge(verbose = false) {
  const r0 = await fetch(BASE + '/', { headers: { 'user-agent': UA }, redirect: 'manual' });
  const html = await r0.text();
  const cookies = new Map();
  for (const c of (r0.headers.getSetCookie?.() || [])) {
    const [kv] = c.split(';'); const eq = kv.indexOf('=');
    cookies.set(kv.slice(0, eq).trim(), kv.slice(eq + 1).trim());
  }
  // id (xhr path): 'a6105c0a61'+'1b41b08f12'+... concat of 4 hex strings
  const idConcat = [...html.matchAll(/'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{1,12})'/g)].map(m => m.slice(1).join(''));
  const id = idConcat[0];
  const ts = ([...html.matchAll(/'ts'\s*,\s*'(\d{10})'/g)].map(m => m[1]))[0];
  // verify path: single-quoted /xxxx (>=20 chars, letters+digits)
  const pathM = [...html.matchAll(/'(\/[0-9a-z]{20,})'/g)].map(m => m[1]).filter(p => !/^(http|\/api|\/search)/.test(p));
  const vpath = pathM[0];
  // e and L expressions: e=+((...)), find assignments
  const eM = html.match(/e=\+((?:\((?:[^()]|\([^()]*\))*\))+)/);
  const lM = html.match(/L=\+((?:\((?:[^()]|\([^()]*\))*\))+)/);
  if (verbose) { console.log({ id, ts, vpath, eFound: !!eM, lFound: !!lM }); }
  const e = evalJsfuckArith(eM[1]);
  const L = evalJsfuckArith(lM[1]);
  const wsidchk = e + L; // numeric addition (both numbers)
  const url = `${BASE}${vpath}?id=${id}&ts=${ts}&wsidchk=${wsidchk}&pdata=${encodeURIComponent('https://multishows.top')}&failedChecks=0`;
  if (verbose) console.log('verify url:', url);
  const r1 = await fetch(url, { headers: { 'user-agent': UA, 'referer': BASE + '/', 'accept': '*/*' }, redirect: 'manual' });
  const body1 = await r1.text();
  for (const c of (r1.headers.getSetCookie?.() || [])) {
    const [kv] = c.split(';'); const eq = kv.indexOf('=');
    cookies.set(kv.slice(0, eq).trim(), kv.slice(eq + 1).trim());
  }
  if (verbose) {
    console.log('verify status:', r1.status, 'body:', body1.slice(0, 200));
    console.log('cookies after verify:', [...cookies.entries()].map(([k, v]) => k + '=' + v.slice(0, 24)).join('; '));
  }
  const cookieHeader = [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  // retry homepage with cookies
  const r2 = await fetch(BASE + '/', { headers: { 'user-agent': UA, 'cookie': cookieHeader }, redirect: 'manual' });
  const html2 = await r2.text();
  const passed = !html2.includes('One moment, please') && !html2.includes('wsidchk');
  if (verbose) { console.log('homepage retry status:', r2.status, 'passed:', passed, 'len:', html2.length); console.log(html2.slice(0, 600)); }
  return { passed, cookieHeader, html: html2, status: r2.status };
}

const arg = process.argv[2];
const out = await solveChallenge(arg === '-v');
if (arg !== '-v') { console.log('PASSED:', out.passed); console.log('COOKIE:', out.cookieHeader.slice(0, 120)); }
