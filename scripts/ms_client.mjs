// Shared multishows.top client: challenge solver + cookie cache with auto-refresh
import fs from 'fs';
import { createHash } from 'crypto';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://multishows.top';
const CACHE = '/tmp/ms_cookie.json';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function evalJsfuckArith(expr) {
  if (!/^[+!()\[\]\d\s]+$/.test(expr)) throw new Error('unsafe expr');
  return Function('"use strict"; return (+' + expr + ');')();
}
export function cookieExpiry(cookieVal) {
  const parts = String(cookieVal).split('.');
  const t = Number(parts[1]);
  return Number.isFinite(t) ? t : 0;
}
export async function solveChallenge() {
  const r0 = await fetch(BASE + '/', { headers: { 'user-agent': UA }, redirect: 'manual' });
  const html = await r0.text();
  if (!html.includes('wsidchk')) return { cookieHeader: '', html, status: r0.status };
  const ts = ([...html.matchAll(/'ts'\s*,\s*'(\d{10})'/g)].map(m => m[1]))[0];
  const vpath = (html.match(/o='(\/[0-9a-z]{20,60})'/) || [])[1];
  const e = evalJsfuckArith(html.match(/e=\+((?:\((?:[^()]|\([^()]*\))*\))+)/)[1]);
  const L = evalJsfuckArith(html.match(/L=\+((?:\((?:[^()]|\([^()]*\))*\))+)/)[1]);
  await sleep(1200); // browser-equivalent 1s setTimeout — server rejects faster arrivals
  const q = new URLSearchParams({ wsidchk: String(e + L), pdata: BASE, id: '7fa3b767c460b54a2be4d49030b349c7', ts, cttl: '0' });
  const r1 = await fetch(BASE + vpath + '?' + q.toString(), { headers: { 'user-agent': UA, referer: BASE + '/' }, redirect: 'manual' });
  const setc = r1.headers.getSetCookie?.() || [];
  let cookie = '';
  for (const c of setc) { const [kv] = c.split(';'); cookie = kv.trim(); }
  if (!cookie.startsWith('wssplashchk=')) throw new Error('challenge solve failed: ' + r1.status);
  return { cookieHeader: cookie, html: '', status: r1.status };
}
export async function getCookie(force = false) {
  if (!force && fs.existsSync(CACHE)) {
    try {
      const { v } = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
      if (v && cookieExpiry(v.split('=')[1]) > Math.floor(Date.now() / 1000) + 120) return v.split('=')[1];
    } catch {}
  }
  const { cookieHeader } = await solveChallenge();
  const val = cookieHeader.split('=')[1];
  fs.writeFileSync(CACHE, JSON.stringify({ v: cookieHeader, at: Date.now() }));
  return val;
}
export async function msGet(path, { raw = false, forceSolve = false } = {}) {
  const url = path.startsWith('http') ? path : BASE + path;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ck = await getCookie(forceSolve && attempt === 0);
    const r = await fetch(url, { headers: { 'user-agent': UA, cookie: `wssplashchk=${ck}`, referer: BASE + '/', 'accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8' }, redirect: 'manual' });
    if (r.status === 301 || r.status === 302) {
      const loc = r.headers.get('location');
      const r2 = await fetch(loc, { headers: { 'user-agent': UA, cookie: `wssplashchk=${ck}` } });
      const body = await r2.text();
      return { status: r2.status, body };
    }
    const body = await r.text();
    if (body.includes('wsidchk') || body.includes('One moment, please')) {
      await getCookie(true); // refresh and retry once
      continue;
    }
    return { status: r.status, body };
  }
  return { status: 503, body: '' };
}
