// multishows.top client v3 — full cookie jar (challenge + session)
import { got } from 'got-scraping';
import fs from 'fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://multishows.top';
const CACHE = '/tmp/ms_jar.json';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function evalJsfuckArith(expr) {
  if (!/^[+!()\[\]\d\s]+$/.test(expr)) throw new Error('unsafe expr');
  return Function('"use strict"; return (+' + expr + ');')();
}
const jar = { challenge: '', session: new Map() };
function saveJar() { fs.writeFileSync(CACHE, JSON.stringify({ challenge: jar.challenge, session: [...jar.session.entries()] })); }
function loadJar() {
  if (fs.existsSync(CACHE)) { try { const j = JSON.parse(fs.readFileSync(CACHE, 'utf8')); jar.challenge = j.challenge || ''; jar.session = new Map(j.session || []); } catch {} }
}
const ckHeader = () => [jar.challenge, ...[...jar.session.entries()].map(([k, v]) => `${k}=${v}`)].filter(Boolean).join('; ');
async function solveChallenge() {
  const r0 = await got(BASE + '/', { headers: { 'user-agent': UA }, throwHttpErrors: false, https: { rejectUnauthorized: false } });
  const html = r0.body;
  if (!html.includes('wsidchk')) return html;
  const ts = ([...html.matchAll(/'ts'\s*,\s*'(\d{10})'/g)].map(m => m[1]))[0];
  const vpath = (html.match(/o='(\/[0-9a-z]{20,60})'/) || [])[1];
  const e = evalJsfuckArith(html.match(/e=\+((?:\((?:[^()]|\([^()]*\))*\))+)/)[1]);
  const L = evalJsfuckArith(html.match(/L=\+((?:\((?:[^()]|\([^()]*\))*\))+)/)[1]);
  await sleep(1250);
  const q = new URLSearchParams({ wsidchk: String(e + L), pdata: BASE, id: '7fa3b767c460b54a2be4d49030b349c7', ts, cttl: '0' });
  const r1 = await got(BASE + vpath + '?' + q.toString(), { headers: { 'user-agent': UA, referer: BASE + '/' }, throwHttpErrors: false, followRedirect: false, https: { rejectUnauthorized: false } });
  const sc = (r1.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith('wssplashchk='));
  if (!sc) throw new Error('solve failed: ' + r1.statusCode);
  jar.challenge = sc;
  saveJar();
  return '';
}
export async function ensureSession() {
  loadJar();
  const exp = Number((jar.challenge.split('=')[1] || '').split('.')[1]);
  if (!jar.challenge || !(exp > Math.floor(Date.now() / 1000) + 120)) { await solveChallenge(); }
  // fetch home to get session cookies (XSRF-TOKEN, multishows_session)
  const r = await got(BASE + '/', { headers: { 'user-agent': UA, cookie: ckHeader() }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 35000 } });
  if (r.body.includes('wsidchk') || r.body.includes('One moment, please')) { await solveChallenge(); return ensureSession(); }
  for (const c of (r.headers['set-cookie'] || [])) {
    const [kv] = c.split(';');
    const i = kv.indexOf('=');
    if (kv.slice(0, i).trim() !== 'wssplashchk') jar.session.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
  }
  saveJar();
  return r.body;
}
export async function msGet(path, { headers = {} } = {}) {
  await ensureSession();
  const url = path.startsWith('http') ? path : BASE + path;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await got(url, { headers: { 'user-agent': UA, cookie: ckHeader(), referer: BASE + '/', ...headers }, throwHttpErrors: false, timeout: { request: 35000 }, https: { rejectUnauthorized: false } });
    if (r.body.includes('wsidchk') || r.body.includes('One moment, please')) { jar.challenge = ''; saveJar(); await ensureSession(); continue; }
    for (const c of (r.headers['set-cookie'] || [])) { const [kv] = c.split(';'); const i = kv.indexOf('='); if (kv.slice(0, i).trim() !== 'wssplashchk') jar.session.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); }
    saveJar();
    return { status: r.statusCode, body: r.body };
  }
  return { status: 503, body: '' };
}
export async function msPost(path, payload, { headers = {} } = {}) {
  await ensureSession();
  const url = path.startsWith('http') ? path : BASE + path;
  const r = await got(url, {
    method: 'POST', json: payload,
    headers: { 'user-agent': UA, cookie: ckHeader(), referer: BASE + '/', ...headers },
    throwHttpErrors: false, timeout: { request: 35000 }, https: { rejectUnauthorized: false },
  });
  for (const c of (r.headers['set-cookie'] || [])) { const [kv] = c.split(';'); const i = kv.indexOf('='); if (kv.slice(0, i).trim() !== 'wssplashchk') jar.session.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); }
  saveJar();
  return { status: r.statusCode, body: r.body };
}
export { ckHeader as cookieHeader, BASE as MS_BASE, UA as MS_UA };
