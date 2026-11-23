// Full cookie-session flow against vivarium.st: homepage warm → cookies → /api/n → signed /api/es.
const BASE = 'https://vivarium.st';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const p = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

// manual cookie jar
const jar = new Map();
function storeCookies(res) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const line of raw) {
    const [pair] = line.split(';');
    const eq = pair.indexOf('=');
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}
const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');

// Step 1: homepage warm
const t0 = Date.now();
const home = await fetch(BASE + '/', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
storeCookies(home);
const homeBody = await home.text();
console.log(`homepage ${home.status} ${homeBody.length}B in ${Date.now() - t0}ms cookies: ${[...jar.keys()].join(',')}`);

// Step 2: /api/n with cookies
const nres = await fetch(BASE + '/api/n', { headers: { 'User-Agent': UA, 'Referer': BASE + '/', 'Cookie': cookieHeader() }, signal: AbortSignal.timeout(15000) });
storeCookies(nres);
const nonces = await nres.json().catch(() => []);
console.log('api/n', nres.status, 'nonces:', Array.isArray(nonces) ? nonces.length : 'not-array', 'cookies now:', [...jar.keys()].join(','));

// Step 3: signed /api/es with cookies
const n = Array.isArray(nonces) ? (nonces[0] || '') : '';
const path = '/api/es?id=1339713&type=movie';
const ts = String(Math.floor(Date.now() / 1000));
const headers = {
  'User-Agent': UA, 'Referer': BASE + '/', 'Accept': '*/*',
  'x-ts': ts, 'x-cv': '94092f52501e',
  'Cookie': cookieHeader(),
};
if (n) headers['x-nonce'] = n;
headers['x-sig'] = p.signRequest('GET', path, ts, n || '');
const es = await fetch(BASE + path, { headers, signal: AbortSignal.timeout(20000) });
storeCookies(es);
const text = await es.text();
console.log('api/es', es.status, 'len:', text.length, 'in', Date.now() - t0, 'ms');
console.log('body head:', text.slice(0, 400));
