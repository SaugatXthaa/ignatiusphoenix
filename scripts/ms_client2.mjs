// multishows.top client v2 — all requests through got-scraping (consistent TLS fingerprint)
import { got } from 'got-scraping';
import fs from 'fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://multishows.top';
const CACHE = '/tmp/ms_cookie2.json';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function evalJsfuckArith(expr) {
  if (!/^[+!()\[\]\d\s]+$/.test(expr)) throw new Error('unsafe expr');
  return Function('"use strict"; return (+' + expr + ');')();
}
export async function solveChallenge() {
  const r0 = await got(BASE + '/', { headers: { 'user-agent': UA }, throwHttpErrors: false, https: { rejectUnauthorized: false } });
  const html = r0.body;
  if (!html.includes('wsidchk')) return { cookie: (r0.headers['set-cookie'] || [])[0]?.split(';')[0], html };
  const ts = ([...html.matchAll(/'ts'\s*,\s*'(\d{10})'/g)].map(m => m[1]))[0];
  const vpath = (html.match(/o='(\/[0-9a-z]{20,60})'/) || [])[1];
  const e = evalJsfuckArith(html.match(/e=\+((?:\((?:[^()]|\([^()]*\))*\))+)/)[1]);
  const L = evalJsfuckArith(html.match(/L=\+((?:\((?:[^()]|\([^()]*\))*\))+)/)[1]);
  await sleep(1200);
  const q = new URLSearchParams({ wsidchk: String(e + L), pdata: BASE, id: '7fa3b767c460b54a2be4d49030b349c7', ts, cttl: '0' });
  const r1 = await got(BASE + vpath + '?' + q.toString(), { headers: { 'user-agent': UA, referer: BASE + '/' }, throwHttpErrors: false, followRedirect: false, https: { rejectUnauthorized: false } });
  const sc = (r1.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith('wssplashchk='));
  if (!sc) throw new Error('solve failed: ' + r1.statusCode);
  return { cookie: sc, html: '' };
}
export async function getCookie(force = false) {
  if (!force && fs.existsSync(CACHE)) {
    try {
      const { v, at } = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
      const exp = Number(v.split('=')[1]?.split('.')[1]);
      if (v && exp > Math.floor(Date.now() / 1000) + 120) return v;
    } catch {}
  }
  const { cookie } = await solveChallenge();
  fs.writeFileSync(CACHE, JSON.stringify({ v: cookie, at: Date.now() }));
  return cookie;
}
export async function msGet(path, { forceSolve = false, headers = {} } = {}) {
  const url = path.startsWith('http') ? path : BASE + path;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ck = await getCookie(forceSolve && attempt === 0);
    const res = await got(url, {
      headers: { 'user-agent': UA, cookie: ck, referer: BASE + '/', ...headers },
      throwHttpErrors: false, timeout: { request: 35000 }, https: { rejectUnauthorized: false },
      followRedirect: true,
    });
    if (res.body.includes('wsidchk') || res.body.includes('One moment, please')) {
      if (attempt === 0) { await getCookie(true); continue; }
    }
    return { status: res.statusCode, body: res.body, headers: res.headers };
  }
  return { status: 503, body: '', headers: {} };
}
export async function msPost(path, payload, { headers = {} } = {}) {
  const url = path.startsWith('http') ? path : BASE + path;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ck = await getCookie(attempt === 1);
    const res = await got(url, {
      method: 'POST', json: payload,
      headers: { 'user-agent': UA, cookie: ck, referer: BASE + '/', 'x-csrf-token': payload?._token || '', ...headers },
      throwHttpErrors: false, timeout: { request: 35000 }, https: { rejectUnauthorized: false },
    });
    if (typeof res.body === 'string' && (res.body.includes('wsidchk') || res.body.includes('One moment, please'))) {
      await getCookie(true);
      continue;
    }
    return { status: res.statusCode, body: res.body };
  }
  return { status: 503, body: '' };
}
