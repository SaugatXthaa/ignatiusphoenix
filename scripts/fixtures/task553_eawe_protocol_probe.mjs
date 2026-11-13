// Task 554 probe 1 — eawe.me main-site encrypted API: handshake + signed GET, from the sandbox.
// Protocol extracted from the site's own bundles (eawe.me/assets/index-DQRrPiZo.js + watch chunk):
//   POST /v1/handshake {key: b64u(P-256 raw pub)} X-Eawe-Client: web-v1
//     → {v:1, sid, key, expires}; ECDH→HKDF(salt "eawe-handshake-v1", info "eawe-enc-v1")=AES-GCM-256,
//       info "eawe-mac-v1"=HMAC-SHA256.
//   Signed GET: X-Eawe-Session sid, X-Eawe-Ts ms, X-Eawe-Nonce b64u(rand16),
//     X-Eawe-Sig = HMAC(macKey, `${METHOD}\n${path}${search}\n${ts}\n${nonce}`), X-Eawe-Client: web-v1.
//   Response either plain JSON or {v:1, iv, ct} → AES-GCM decrypt, additionalData = sid.

const B64U = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const UNB64U = (s) => {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  return new Uint8Array(Buffer.from(b64, 'base64'));
};
const enc = new TextEncoder();
const BASE = 'https://cdn.eawe.me';

async function handshake() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const r = await fetch(`${BASE}/v1/handshake`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Eawe-Client': 'web-v1' },
    body: JSON.stringify({ key: B64U(pubRaw) }),
  });
  console.log('handshake status', r.status);
  const c = await r.json();
  console.log('handshake keys:', Object.keys(c), 'v=', c.v, 'sid=', c.sid ? `${c.sid.slice(0, 8)}…` : null, 'expires=', c.expires);
  // set-cookie presence (browser rides credentials:include; Node must know if it's required)
  const setCookie = r.headers.get('set-cookie');
  console.log('set-cookie:', setCookie ? setCookie.split(';')[0] : '(none)');
  // ECDH derive
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', UNB64U(c.key), { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, pair.privateKey, 256);
  const hkdf = async (info) => crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey'])
    .then((base) => crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('eawe-handshake-v1'), info: enc.encode(info) }, base, info.includes('enc') ? { name: 'AES-GCM', length: 256 } : { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, info.includes('enc') ? ['decrypt'] : ['sign']));
  const encKey = await hkdf('eawe-enc-v1');
  const macKey = await hkdf('eawe-mac-v1');
  return { sid: c.sid, encKey, macKey };
}

async function signedGet(sess, path) {
  const u = new URL(path, BASE);
  const ts = String(Date.now());
  const nonce = B64U(crypto.getRandomValues(new Uint8Array(16)));
  const sig = await crypto.subtle.sign('HMAC', sess.macKey, enc.encode(`GET\n${u.pathname}${u.search}\n${ts}\n${nonce}`));
  const r = await fetch(u.href, {
    headers: {
      Accept: 'application/json',
      'X-Eawe-Session': sess.sid, 'X-Eawe-Ts': ts, 'X-Eawe-Nonce': nonce,
      'X-Eawe-Sig': B64U(new Uint8Array(sig)), 'X-Eawe-Client': 'web-v1',
    },
  });
  console.log('GET', u.pathname + u.search.slice(0, 40), '→', r.status, r.headers.get('content-type') || '');
  const j = await r.json();
  if (j && j.v === 1 && typeof j.iv === 'string' && typeof j.ct === 'string') {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: UNB64U(j.iv), additionalData: enc.encode(sess.sid) }, sess.encKey, UNB64U(j.ct));
    return JSON.parse(new TextDecoder().decode(plain));
  }
  return j;
}

const sess = await handshake();
const q = process.argv[2] || 'Inception';
const s = await signedGet(sess, `/v1/db/search/movie?q=${encodeURIComponent(q)}`);
console.log('search result:', JSON.stringify(s).slice(0, 900));
