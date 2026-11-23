// Header-shape experiment: does a complete Chrome header set clear the wall?
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const p = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

const BASE = 'https://vivarium.st';
const jar = new Map();
const storeCookies = (res) => {
  for (const line of (res.headers.getSetCookie ? res.headers.getSetCookie() : [])) {
    const [pair] = line.split(';');
    const eq = pair.indexOf('=');
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
};
const ck = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');

const fullHeaders = (extra = {}) => ({
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  'Accept': 'text/event-stream, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  'sec-ch-ua': '"Chromium";v="155", "Not:A-Brand";v="24"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'same-origin',
  ...extra,
});

// warm
const home = await fetch(BASE + '/', { headers: fullHeaders({ 'Accept': 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'none', 'Sec-Fetch-User': '?1' }), signal: AbortSignal.timeout(15000) });
storeCookies(home);
await home.text();
console.log('cookies:', [...jar.keys()].join(','));

const nres = await fetch(BASE + '/api/n', { headers: fullHeaders({ 'Referer': BASE + '/', 'Cookie': ck() }), signal: AbortSignal.timeout(15000) });
storeCookies(nres);
const nonces = await nres.json().catch(() => []);
const n = Array.isArray(nonces) ? (nonces[0] || '') : '';
const path = '/api/es?id=1339713&type=movie';
const ts = String(Math.floor(Date.now() / 1000));
const h = fullHeaders({ 'Referer': BASE + '/', 'Origin': BASE, 'Cookie': ck(), 'x-ts': ts, 'x-cv': '94092f52501e' });
if (n) h['x-nonce'] = n;
h['x-sig'] = p.signRequest('GET', path, ts, n || '');
const es = await fetch(BASE + path, { headers: h, signal: AbortSignal.timeout(20000) });
const text = await es.text();
console.log('api/es', es.status, 'len', text.length, ':', text.slice(0, 200));
