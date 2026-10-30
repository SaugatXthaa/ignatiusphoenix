// Task 208 — live proof: rotated constants revive the anichan servers gate.
// Mint session (token:"") → GET servers with NEW X-Wk → decrypt envelope with
// session n and NEW P⊕I → count servers + first stream URL. Frieren ep1.
import { gotScraping } from 'got-scraping';
import { webcrypto } from 'node:crypto';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anichan.to';
const XWK_NEW = 'e0f57fa5';
const XWK_OLD = '98f5a548';
const P = Buffer.from('+T+vxHNovMhrFRUhfSCkfkl6ddSxETpTTON7ThqbLos=', 'base64'); // bundle var I (Task 259 rotation)
const I = Buffer.from('HbG/7KBQPwGap3ObWFNnH6O0EceBnoKZknNl4OZcCzU=', 'base64'); // bundle var b (Task 259 rotation)
const XOR = Buffer.alloc(P.length);
for (let i = 0; i < P.length; i++) XOR[i] = P[i] ^ I[i];

async function mint() {
  const r = await gotScraping.post(`${BASE}/api/watch/session`, {
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Origin: BASE, Referer: `${BASE}/` },
    body: JSON.stringify({ token: '' }),
    timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
  });
  let setCookies = r.headers['set-cookie'] || [];
  if (typeof setCookies === 'string') setCookies = [setCookies];
  const cookie = (setCookies.map(String).map((s) => s.match(/anichan_ws=([^;]+)/)).find(Boolean) || [])[1];
  const body = (() => { try { return JSON.parse(r.body); } catch { return null; } })();
  return { cookie, n: body?.n ? String(body.n) : '', status: r.statusCode };
}

async function decrypt(env, n) {
  const subtle = webcrypto.subtle;
  const hmacKey = await subtle.importKey('raw', XOR, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await subtle.sign('HMAC', hmacKey, new TextEncoder().encode(n));
  const aesKey = await subtle.importKey('raw', mac, { name: 'AES-GCM' }, false, ['decrypt']);
  const pt = await subtle.decrypt(
    { name: 'AES-GCM', iv: Buffer.from(env.i, 'base64') },
    aesKey,
    Buffer.from(env.d, 'base64'),
  );
  return JSON.parse(new TextDecoder().decode(pt));
}

async function servers(anilistId, ep, category, tier, session, xwk) {
  const r = await gotScraping.get(`${BASE}/api/watch/servers?anilistId=${anilistId}&ep=${ep}&category=${category}&tier=${tier}`, {
    headers: { 'User-Agent': UA, Accept: 'application/json', 'X-Wk': xwk, Cookie: `anichan_ws=${session.cookie}`, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' },
    timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
  });
  let body;
  try { body = JSON.parse(r.body); } catch { return { raw: String(r.body).slice(0, 60), status: r.statusCode }; }
  if (body?.v === 1) {
    try { body = await decrypt(body, session.n); } catch (e) { return { decryptFail: e.message, status: r.statusCode }; }
  }
  return { status: r.statusCode, body };
}

const anilistId = 154587; // Frieren internal id (site search hit)
for (const [tag, xwk] of [['NEW 98f5a548', XWK_NEW], ['OLD 6be19f72', XWK_OLD]]) {
  const s = await mint();
  if (!s.cookie) { console.log(`${tag}: session mint FAILED (HTTP ${s.status})`); continue; }
  let total = 0;
  const firstUrls = [];
  for (const [cat, tier] of [['sub', 'fast'], ['sub', 'rest'], ['dub', 'fast'], ['dub', 'rest']]) {
    const out = await servers(anilistId, 1, cat, tier, s, xwk);
    const n = Array.isArray(out?.body?.servers) ? out.body.servers.length : -1;
    total += Math.max(0, n);
    if (n > 0 && !firstUrls.length) firstUrls.push(out.body.servers[0]?.stream?.slice(0, 100));
    console.log(`${tag} ${cat}/${tier}: HTTP ${out.status} servers=${n}${out.decryptFail ? ' DECRYPT_FAIL ' + out.decryptFail : ''}${out.raw ? ' raw=' + out.raw : ''}`);
  }
  console.log(`${tag} TOTAL servers: ${total} ${firstUrls[0] ? '| first: ' + firstUrls[0] : ''}\n`);
}
