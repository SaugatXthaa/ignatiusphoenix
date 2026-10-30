// Task 162b: full decrypt of anichan servers payload + m3u8 playability check
import crypto from 'crypto';

const BASE = 'https://anichan.to';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const XWK = '6be19f72';
const P = Buffer.from('wuEoOR48/o2oD14z71nB9MG2eC3T5q+uayZj5fb3Xsk=', 'base64');
const I = Buffer.from('0Avpb+a3t0ihtp6DLmBkfB3wStHog0zOAhKALhnfeC4=', 'base64');
const xorKey = Buffer.alloc(P.length);
for (let i = 0; i < P.length; i++) xorKey[i] = P[i] ^ I[i];

async function decryptEnvelopeWc(env, n) {
  const { subtle } = crypto.webcrypto;
  const enc = new TextEncoder();
  const keyHmac = await subtle.importKey('raw', xorKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await subtle.sign('HMAC', keyHmac, enc.encode(String(n)));
  const keyAes = await subtle.importKey('raw', mac, { name: 'AES-GCM' }, false, ['decrypt']);
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(env.i, 'base64') }, keyAes, Buffer.from(env.d, 'base64'));
  return JSON.parse(new TextDecoder().decode(pt));
}

const res0 = await fetch(`${BASE}/api/watch/session`, {
  method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Origin: BASE, Referer: `${BASE}/` },
  body: JSON.stringify({ token: '' }),
});
let cookie = null;
for (const c of (res0.headers.getSetCookie?.() || [])) { const m = c.match(/anichan_ws=([^;]+)/); if (m) cookie = m[1]; }
const sBody = await res0.json();
const n = sBody.n;
console.log('session ok, n =', n);

const ID = process.argv[2] || '154587', EP = process.argv[3] || '1';
const seen = new Set();
const all = [];
for (const category of ['sub', 'dub']) {
  for (const tier of ['fast', 'rest']) {
    const res = await fetch(`${BASE}/api/watch/servers?anilistId=${ID}&ep=${EP}&category=${category}&tier=${tier}`, {
      headers: { 'User-Agent': UA, 'X-Wk': XWK, Cookie: `anichan_ws=${cookie}`, Referer: `${BASE}/anime/${ID}/x/${EP}`, Accept: '*/*' },
    });
    const j = await res.json().catch(() => null);
    if (j?.v === 1) {
      const dec = await decryptEnvelopeWc(j, n).catch(e => ({ err: e.message }));
      for (const sv of dec.servers || []) {
        const k = sv.stream;
        if (!seen.has(k)) { seen.add(k); all.push({ category, tier, ...sv }); }
      }
    }
    await new Promise(r => setTimeout(r, 900));
  }
}
console.log(`total unique servers: ${all.length}`);
for (const s of all) {
  console.log(`- [${s.category}/${s.tier}] name=${s.name} label=${s.label} host=${s.host} rank=${s.rank}`);
  console.log(`  stream: ${(s.stream || '').slice(0, 160)}`);
  const st = (s.subtitles || []).map(x => x.lang || x.label || x.url?.slice(-20));
  if (st?.length) console.log(`  subs: ${st.join(',')}`);
}

// playability: fetch first m3u8
const first = all.find(s => s.stream);
if (first) {
  console.log('\n=== m3u8 playability check ===');
  const m = await fetch(first.stream, { headers: { 'User-Agent': UA, Referer: `${BASE}/` } });
  const body = await m.text();
  console.log(`HTTP ${m.status} | content-type: ${m.headers.get('content-type')} | bytes: ${body.length}`);
  console.log(body.split('\n').slice(0, 12).join('\n'));
}
