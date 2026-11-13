// Probe for eawe.me (ECDH v1 API) + ani.eawe.me (plain /v2 API)
// Measures the real wire protocol BEFORE any addon code is written. No guessing.
import { webcrypto as crypto } from 'node:crypto';

const B = 'https://cdn.eawe.me';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => new Uint8Array(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));

let cookieJar = new Map();

function takeCookies(res) {
  // node fetch (undici) exposes getSetCookie on headers
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of sc) {
    const [pair] = c.split(';');
    const eq = pair.indexOf('=');
    if (eq > 0) cookieJar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}
function cookieHeader() {
  return [...cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

async function newKeyPair() { return crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']); }
async function exportPub(kp) { return new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)); }
async function derive(privKey, serverPubB64u) {
  const pub = await crypto.subtle.importKey('raw', unb64u(serverPubB64u), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, privKey, 256);
  const hkdf = async (info) => crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey'])
    .then(base => crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('eawe-handshake-v1'), info: enc.encode(info) },
      base, { name: info.includes('enc') ? 'AES-GCM' : 'HMAC', length: 256 }, false, info.includes('enc') ? ['decrypt'] : ['sign']));
  return { encKey: await hkdf('eawe-enc-v1'), macKey: await hkdf('eawe-mac-v1') };
}
const sign = async (macKey, text) => b64u(new Uint8Array(await crypto.subtle.sign('HMAC', macKey, enc.encode(text))));
async function decrypt(encKey, iv, ct, aad) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv), additionalData: enc.encode(aad) }, encKey, unb64u(ct));
  return JSON.parse(dec.decode(pt));
}

let session = null;
async function handshake() {
  const kp = await newKeyPair();
  const pub = await exportPub(kp);
  const res = await fetch(`${B}/v1/handshake`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Eawe-Client': 'web-v1', Cookie: cookieHeader(), 'User-Agent': UA },
    body: JSON.stringify({ key: b64u(pub) }),
  });
  takeCookies(res);
  const c = await res.json().catch(() => null);
  if (!res.ok || !c || c.v !== 1 || !c.sid || !c.key) {
    console.log('HANDSHAKE FAIL', res.status, JSON.stringify(c).slice(0, 300));
    process.exit(1);
  }
  const keys = await derive(kp.privateKey, c.key);
  session = { sid: c.sid, ...keys, expires: Math.min(Number(c.expires) || Infinity, Date.now() + 1740e3) };
  console.log(`HANDSHAKE ok sid=${c.sid.slice(0, 8)}… expires=${c.expires} cookies=${[...cookieJar.keys()].join(',')}`);
}

async function signed(path, label) {
  const h = 'GET';
  const url = new URL(path.startsWith('http') ? path : B + path);
  const ts = String(Date.now());
  const nonce = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const sig = await sign(session.macKey, `${h}\n${url.pathname}${url.search}\n${ts}\n${nonce}`);
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json', 'X-Eawe-Session': session.sid, 'X-Eawe-Ts': ts,
      'X-Eawe-Nonce': nonce, 'X-Eawe-Sig': sig, 'X-Eawe-Client': 'web-v1',
      Cookie: cookieHeader(), 'User-Agent': UA,
    },
  });
  takeCookies(res);
  const body = await res.json().catch(() => null);
  if (!res.ok) { console.log(`${label}: HTTP ${res.status}`, JSON.stringify(body).slice(0, 200)); return { status: res.status, body }; }
  if (body && body.v === 1 && typeof body.iv === 'string' && typeof body.ct === 'string') {
    try { return { status: res.status, data: await decrypt(session.encKey, body.iv, body.ct, session.sid) }; }
    catch (e) { console.log(`${label}: DECRYPT FAIL`, e.message); return { status: res.status, data: null }; }
  }
  return { status: res.status, data: body };
}

// ---------- ani.eawe.me /v2 (plain JSON) ----------
async function v2(path, params, label) {
  const url = new URL(`${B}/v2${path}`);
  for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, String(v));
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 45000);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json', Cookie: cookieHeader(), 'User-Agent': UA } });
    takeCookies(res);
    const body = await res.json().catch(() => null);
    return { status: res.status, data: body };
  } catch (e) {
    return { status: 0, data: null, error: e.message };
  } finally { clearTimeout(t); }
}

const show = (label, v, d = 2) => console.log(label, JSON.stringify(v, null, d)?.slice(0, d ? 3000 : 300) || v);

// ================= RUN =================
console.log('=== 1. GEO (sets eawe_sid cookie) ===');
const geoRes = await fetch(`${B}/v1/geo`, { headers: { Accept: 'application/json', 'User-Agent': UA, Origin: 'https://eawe.me' } });
takeCookies(geoRes);
const geo = await geoRes.json().catch(e => ({ err: e.message }));
console.log('geo:', JSON.stringify(geo), 'cookies:', [...cookieJar.keys()].join(','));

console.log('=== 1b. VISITORS/JOIN (sets eawe_sid cookie) ===');
const vj = await fetch(`${B}/v1/visitors/join`, { method: 'POST', headers: { 'User-Agent': UA } });
takeCookies(vj);
console.log('visitors/join status:', vj.status, 'body:', JSON.stringify(await vj.json().catch(() => null)), 'cookies now:', [...cookieJar.keys()].join(','));

console.log('=== 2. HANDSHAKE (v1) ===');
await handshake();

console.log('=== 3. CATALOG /v1/db/trending ===');
const trend = await signed('/v1/db/trending', 'trending');
console.log('trending status:', trend.status, 'encrypted-decrypted:', !!trend.data);
if (trend.data?.results?.length) {
  const movies = trend.data.results.filter(r => r.media_type === 'movie');
  const tvs = trend.data.results.filter(r => r.media_type === 'tv');
  console.log('results:', trend.data.results.length, 'movies:', movies.length, 'tv:', tvs.length);
  console.log('first movie:', JSON.stringify(movies[0])?.slice(0, 300));
  console.log('first tv:', JSON.stringify(tvs[0])?.slice(0, 300));

  console.log('=== 4. MOVIE STREAMS ===');
  const mv = movies[0]?.id;
  if (mv) {
    for (const src of ['everest-beta', 'manaslu', 'everest']) {
      const r = await signed(`/v1/movies/${mv}?source=${src}&hevc=1`, `movie-${src}`);
      console.log(`-- source=${src} status=${r.status} keys=`, r.data ? Object.keys(r.data).join(',') : JSON.stringify(r.body).slice(0, 120));
      if (r.data) show('payload', { server: r.data.server, format: r.data.format, playlist: r.data.playlist, audio: r.data.audio, streams: r.data.streams?.slice(0, 8), id: r.data.id });
    }
    console.log('=== 5. MOVIE SUBTITLES ===');
    const sr = await signed(`/v1/movies/${mv}/subtitles`, 'movie-subs');
    console.log('subs status:', sr.status, sr.data ? JSON.stringify(sr.data).slice(0, 800) : JSON.stringify(sr.body).slice(0, 200));
  }

  console.log('=== 6. TV EPISODE STREAMS ===');
  const tv = tvs[0]?.id;
  if (tv) {
    const r = await signed(`/v1/shows/${tv}/seasons/1/episodes/1?source=everest-beta&hevc=1`, 'tv-ep');
    console.log('tv status:', r.status, 'keys=', r.data ? Object.keys(r.data).join(',') : JSON.stringify(r.body).slice(0, 120));
    if (r.data) show('payload', { server: r.data.server, format: r.data.format, playlist: r.data.playlist, streams: r.data.streams?.slice(0, 8) });
    const sr2 = await signed(`/v1/shows/${tv}/seasons/1/episodes/1/subtitles`, 'tv-subs');
    console.log('tv subs status:', sr2.status, sr2.data ? JSON.stringify(sr2.data).slice(0, 800) : '');
  }
}

console.log('=== 7. ANI /v2/streams (AniList id 21 = One Piece, sub) ===');
const ani1 = await v2('/streams', { anilistID: 21, ep: 1, audio: 'sub' }, 'ani-streams-sub');
console.log('status:', ani1.status, 'error:', ani1.error || '');
if (ani1.data) {
  const d = ani1.data;
  console.log('keys:', Object.keys(d).join(','));
  console.log('providers:', JSON.stringify(d.providers), 'providerCount:', d.providerCount, 'audio:', d.audio, 'audioAvailable:', JSON.stringify(d.audioAvailable), 'season:', d.season);
  console.log('streams:', JSON.stringify((d.streams || []).slice(0, 6), null, 1).slice(0, 2500));
  console.log('rejected:', JSON.stringify(d.rejected)?.slice(0, 400));
  console.log('inline subtitles:', JSON.stringify((d.subtitles || []).slice(0, 4))?.slice(0, 500));
}

console.log('=== 8. ANI /v2/subtitles (dub) ===');
const ani2 = await v2('/subtitles', { anilistID: 21, ep: 1, audio: 'dub' }, 'ani-subs-dub');
console.log('status:', ani2.status);
if (ani2.data) console.log(JSON.stringify(ani2.data).slice(0, 900));

console.log('=== 9. ANI /v2/streams (dub) ===');
const ani3 = await v2('/streams', { anilistID: 21, ep: 1, audio: 'dub' }, 'ani-streams-dub');
console.log('status:', ani3.status);
if (ani3.data) {
  console.log('audio:', ani3.data.audio, 'audioAvailable:', JSON.stringify(ani3.data.audioAvailable), 'providers:', JSON.stringify(ani3.data.providers));
  console.log('streams:', JSON.stringify((ani3.data.streams || []).slice(0, 4), null, 1).slice(0, 1600));
}
console.log('DONE');
