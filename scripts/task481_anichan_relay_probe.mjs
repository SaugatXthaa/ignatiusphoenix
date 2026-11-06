// Task 481 r2: AniChan RELAY-LANE feasibility probe (vidy-pattern fix candidate).
// Matrix: relay-mint → relay-servers (full relay path) + cookie-forwarding check.
// cors.eu.org is the repo's measured builtin relay (vidy.cjs BUILTIN_RELAY_PREFIX).
import { webcrypto } from 'node:crypto';

const BASE = 'https://anichan.to';
const RELAY = 'https://cors.eu.org/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const XWK = '9b80a6b7'; // extracted from today's live watch chunk (sandbox probe)
const AC_P = Buffer.from('jCVKPXidbBpTnPSJlh6ZLPxPPIlJZ0rxKNyg9oQFm+I=', 'base64'); // placeholder — re-extract below
const { gotScraping } = await import('got-scraping');

// re-extract pair from bundle for correct XOR
const home = await gotScraping.get(`${BASE}/`, { headers: { 'User-Agent': UA }, timeout: { request: 12000 }, throwHttpErrors: false, http2: false });
const chunks = [...String(home.body).matchAll(/\/_next\/static\/(?:[a-z0-9-]+\/)?chunks\/[a-z0-9-]+\.js/gi)].map(m => `${BASE}${m[0]}`);
let P = null, I = null;
for (const cu of [...new Set(chunks)].slice(0, 16)) {
  const r = await gotScraping.get(cu, { headers: { 'User-Agent': UA }, timeout: { request: 12000 }, throwHttpErrors: false, http2: false });
  if (r.statusCode !== 200) continue;
  const js = String(r.body);
  if (!js.includes('anichan_ws_exp')) continue;
  const pr = js.match(/=G\((\w+)\)\s*,\s*\w+=G\((\w+)\)/);
  if (pr) {
    const vk = js.match(new RegExp('\\b' + pr[1] + '\\s*=\\s*"([A-Za-z0-9+/]{40,50}={0,2})"'));
    const vi = js.match(new RegExp('\\b' + pr[2] + '\\s*=\\s*"([A-Za-z0-9+/]{40,50}={0,2})"'));
    if (vk && vi) { P = Buffer.from(vk[1], 'base64'); I = Buffer.from(vi[1], 'base64'); }
  }
  break;
}
if (!P) { console.log('pair extraction failed'); process.exit(1); }
const XOR = Buffer.alloc(P.length); for (let i = 0; i < P.length; i++) XOR[i] = P[i] ^ I[i];
console.log('[keys] pair extracted OK');

async function relayGet(url, extraHeaders = {}) {
  const res = await gotScraping.get(RELAY + url, {
    headers: { 'User-Agent': UA, Accept: 'application/json', ...extraHeaders },
    timeout: { request: 20000 }, throwHttpErrors: false, http2: false,
  });
  return res;
}
async function relayPost(url, bodyObj, extraHeaders = {}) {
  const res = await gotScraping.post(RELAY + url, {
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(bodyObj),
    timeout: { request: 20000 }, throwHttpErrors: false, http2: false,
  });
  return res;
}

// 1) relay-mint session — check Set-Cookie forwarding through the relay
console.log('\n== relay session mint ==');
const mint = await relayPost(`${BASE}/api/watch/session`, { token: '' }, { Origin: BASE, Referer: `${BASE}/` });
let setCookies = mint.headers['set-cookie'] || [];
if (typeof setCookies === 'string') setCookies = [setCookies];
let cookie = null;
for (const sc of setCookies) { const m = String(sc).match(/anichan_ws=([^;]+)/); if (m) { cookie = m[1]; break; } }
let mintBody = null; try { mintBody = JSON.parse(mint.body); } catch {}
console.log(`[relay-mint] status=${mint.statusCode} setCookieForwarded=${cookie ? 'YES' : 'NO'} body=${String(mint.body).slice(0, 120)}`);
if (!cookie) {
  console.log('→ relay strips Set-Cookie. Checking if body still carries n and whether cookie can ride a custom header…');
  process.exit(0);
}
const n = mintBody?.n ? String(mintBody.n) : '';
console.log(`[relay-mint] n=${n ? 'OK' : 'MISSING'}`);

// 2) relay-servers with relay-minted cookie
console.log('\n== relay servers (sub/fast) ==');
const sv = await relayGet(`${BASE}/api/watch/servers?anilistId=154587&ep=1&category=sub&tier=fast`, { Cookie: `anichan_ws=${cookie}`, 'X-Wk': XWK });
console.log(`[relay-servers] status=${sv.statusCode} raw=${String(sv.body).slice(0, 150)}`);
if (sv.statusCode === 200 && sv.body?.v === 1) {
  const subtle = webcrypto.subtle, enc = new TextEncoder();
  const hk = await subtle.importKey('raw', XOR, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await subtle.sign('HMAC', hk, enc.encode(n));
  const ak = await subtle.importKey('raw', mac, { name: 'AES-GCM' }, false, ['decrypt']);
  try {
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(sv.body.i, 'base64') }, ak, Buffer.from(sv.body.d, 'base64'));
    const dec = JSON.parse(new TextDecoder().decode(pt));
    console.log(`[relay-servers] DECRYPTED: ${dec?.servers?.length ?? 0} servers → ${dec?.servers?.slice(0, 4).map(s => s.label || s.name).join(', ')}`);
  } catch (e) { console.log(`[relay-servers] decrypt fail: ${e.message}`); }
}
console.log('\nDone.');
