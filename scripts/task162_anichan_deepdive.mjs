// Task 162: anichan deep-dive — reproduce the site's own servers flow exactly.
// Site JS (chunk 7621): POST /api/watch/session {token:""} → anichan_ws cookie + n
//   GET /api/watch/servers?anilistId=ID&ep=E&category=sub|dub&tier=fast|rest
//   headers: X-Wk: 6be19f72 (+ cookie). If resp {v:1,i,d} → AES-GCM decrypt:
//   key = HMAC-SHA256(key = b64(P) XOR b64(I), msg = n)  → import as AES-GCM key
//   plaintext = JSON with {servers:[...]}
import crypto from 'crypto';

const BASE = 'https://anichan.to';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const XWK = '6be19f72';
const P = Buffer.from('wuEoOR48/o2oD14z71nB9MG2eC3T5q+uayZj5fb3Xsk=', 'base64'); // 32B
const I = Buffer.from('0Avpb+a3t0ihtp6DLmBkfB3wStHog0zOAhKALhnfeC4=', 'base64'); // 32B

const xorKey = Buffer.alloc(P.length);
for (let i = 0; i < P.length; i++) xorKey[i] = P[i] ^ I[i];

function decryptEnvelope(env, n) {
  try {
    const hmac = crypto.createHmac('sha256', xorKey).update(String(n)).digest();
    const key = crypto.importKey ? null : null; // node path below
    const aes = crypto.createDecipheriv('aes-256-gcm', hmac, Buffer.from(env.i, 'base64'));
    aes.setAuthTag(Buffer.from(env.d_auth || '', 'base64')); // placeholder — real tag may be appended
    return null;
  } catch (e) { return null; }
}

// WebCrypto-based decrypt (matches browser exactly — GCM tag inside ciphertext tail)
async function decryptEnvelopeWc(env, n) {
  const { subtle } = crypto.webcrypto;
  const enc = new TextEncoder();
  const keyHmac = await subtle.importKey('raw', xorKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await subtle.sign('HMAC', keyHmac, enc.encode(String(n)));
  const keyAes = await subtle.importKey('raw', mac, { name: 'AES-GCM' }, false, ['decrypt']);
  const pt = await subtle.decrypt(
    { name: 'AES-GCM', iv: Buffer.from(env.i, 'base64') },
    keyAes,
    Buffer.from(env.d, 'base64'),
  );
  return JSON.parse(new TextDecoder().decode(pt));
}

let cookie = null;
async function session() {
  const res = await fetch(`${BASE}/api/watch/session`, {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json', 'Origin': BASE, 'Referer': `${BASE}/` },
    body: JSON.stringify({ token: '' }),
  });
  const sc = res.headers.getSetCookie?.() || [];
  for (const c of sc) { const m = c.match(/anichan_ws=([^;]+)/); if (m) cookie = m[1]; }
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

async function servers(anilistId, ep, category, tier) {
  const url = `${BASE}/api/watch/servers?anilistId=${anilistId}&ep=${ep}&category=${category}${tier ? `&tier=${tier}` : ''}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA, 'Accept': '*/*', 'X-Wk': XWK,
      ...(cookie && { Cookie: `anichan_ws=${cookie}` }),
      'Referer': `${BASE}/anime/${anilistId}/x/${ep}`, 'Sec-Fetch-Site': 'same-origin',
      'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty',
    },
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text: text.slice(0, 200) };
}

const ANILIST_ID = process.argv[2] || '154587'; // Frieren internal id
const EP = process.argv[3] || '1';

console.log('xorKey sha256:', crypto.createHash('sha256').update(xorKey).digest('hex').slice(0, 16));

const s = await session();
console.log('session:', s.status, JSON.stringify(s.body)?.slice(0, 120), 'cookie:', cookie ? cookie.slice(0, 24) + '…' : null);
const n = s.body?.n;

for (const category of ['sub', 'dub']) {
  for (const tier of ['fast', 'rest', '']) {
    const r = await servers(ANILIST_ID, EP, category, tier);
    let out = `servers cat=${category || '-'} tier=${tier || '-'} → HTTP ${r.status} ${r.text.slice(0, 120)}`;
    if (r.json?.v === 1) {
      try {
        const dec = await decryptEnvelopeWc(r.json, n);
        out += ` | DECRYPTED v1: ${JSON.stringify(dec).slice(0, 400)}`;
      } catch (e) {
        out += ` | decrypt FAIL: ${e.message?.slice(0, 80)}`;
      }
    } else if (r.json?.servers?.length) {
      out += ` | PLAIN ${r.json.servers.length} servers: ${r.json.servers.map(x => x.name || x.host).slice(0, 6).join(',')}`;
    }
    console.log(out);
    await new Promise(r2 => setTimeout(r2, 1200));
  }
}
