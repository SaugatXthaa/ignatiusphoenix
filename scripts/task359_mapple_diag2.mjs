// Task 359 mapple diag 2 — full session-shaped probe with cookie jar.
import { gotScraping } from 'got-scraping';

const BASE = 'https://mapple.fun';
const MBILE_UA = 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';
const jar = {};

function absorb(h) {
  const sc = h?.['set-cookie'];
  if (!sc) return;
  for (const line of (Array.isArray(sc) ? sc : [sc])) {
    const [pair] = String(line).split(';');
    const i = pair.indexOf('=');
    if (i > 0) jar[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  }
}
const cookie = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

// 1. home (seeds cookies)
const home = await gotScraping({ url: `${BASE}/`, headers: { 'User-Agent': MBILE_UA, Accept: 'text/html' }, timeout: { request: 15000 }, throwHttpErrors: false, http2: false });
console.log('home:', home.statusCode, 'cookies:', Object.keys(jar).join(',') || 'none');
absorb(home.headers);

const hh = () => ({ 'User-Agent': MBILE_UA, 'Content-Type': 'application/json', Accept: 'application/json', Referer: `${BASE}/`, Origin: BASE, ...(cookie() ? { Cookie: cookie() } : {}) });

// 2. request-token WITH cookies
const rt = await gotScraping.post(`${BASE}/api/request-token`, { headers: hh(), timeout: { request: 15000 }, throwHttpErrors: false, http2: false });
console.log('request-token:', rt.statusCode, String(rt.body || '').slice(0, 400));
absorb(rt.headers);

// 3. playback-init with the minted token
let token = null; try { token = JSON.parse(String(rt.body))?.token; } catch {}
if (token) {
  console.log('token head:', String(token).slice(0, 60));
  const pi = await gotScraping.post(`${BASE}/api/playback-init`, { headers: hh(), json: { mediaId: 27205, mediaType: 'movie', requestToken: token }, timeout: { request: 15000 }, throwHttpErrors: false, http2: false });
  console.log('playback-init:', pi.statusCode, String(pi.body || '').slice(0, 400));
  absorb(pi.headers);
  // 4. does verify-turnstile exist / what shape?
  const vt = await gotScraping.post(`${BASE}/api/verify-turnstile`, { headers: hh(), json: { token: 'probe' }, timeout: { request: 15000 }, throwHttpErrors: false, http2: false });
  console.log('verify-turnstile:', vt.statusCode, String(vt.body || '').slice(0, 300));
} else {
  console.log('no token minted — request-token did not return JSON token');
}
