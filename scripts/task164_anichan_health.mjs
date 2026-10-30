// Task 164: anichan.to direct API health from sandbox egress
// Mirrors the Task 162 protocol: session → episodes → servers(sub/dub × fast/rest)
import { gotScraping } from 'got-scraping';
import crypto from 'crypto';

const BASE = 'https://anichan.to';
const XWK = '6be19f72';
const P = 'wuEoOR48/o2oD14z71nB9MG2eC3T5q+uayZj5fb3Xsk=';
const I = '0Avpb+a3t0ihtp6DLmBkfB3wStHog0zOAhKALhnfeC4=';
const ANILIST_ID = 154587; // Frieren internal id (Task 162)

const t = async (label, fn) => {
  const t0 = Date.now();
  try { const out = await fn(); console.log(`${label}: ${((Date.now() - t0) / 1000).toFixed(1)}s ${out}`); return out; }
  catch (e) { console.log(`${label}: FAIL ${((Date.now() - t0) / 1000).toFixed(1)}s ${String(e?.message || e).slice(0, 90)}`); return null; }
};

// 1. session
let cookie = null, n = null;
await t('session', async () => {
  const r = await gotScraping.post(`${BASE}/api/watch/session`, {
    json: { token: '' }, headers: { 'X-Wk': XWK, Origin: BASE, Referer: `${BASE}/` },
    timeout: { request: 15000 }, throwHttpErrors: false,
  });
  const set = r.headers['set-cookie'];
  cookie = (Array.isArray(set) ? set : [set]).filter(Boolean).map(c => c.split(';')[0]).join('; ');
  const j = JSON.parse(r.body || '{}');
  n = j.n;
  return `status=${r.statusCode} ok=${j.ok} n=${j.n} cookie=${cookie ? cookie.slice(0, 24) + '…' : 'none'}`;
});

if (!cookie || n === undefined) { console.log('session mint failed — upstream down/gated'); process.exit(0); }

// 2. episodes
await t('episodes', async () => {
  const r = await gotScraping.get(`${BASE}/api/watch/episodes?anilistId=${ANILIST_ID}`, {
    headers: { 'X-Wk': XWK, Cookie: cookie, Referer: `${BASE}/watch/${ANILIST_ID}` },
    timeout: { request: 15000 }, throwHttpErrors: false,
  });
  return `status=${r.statusCode} body=${(r.body || '').slice(0, 80)}`;
});

// 3. servers envelope + decrypt (webcrypto) — with the addon's 401→re-mint retry
async function mint() {
  const r = await gotScraping.post(`${BASE}/api/watch/session`, {
    json: { token: '' }, headers: { 'X-Wk': XWK, Origin: BASE, Referer: `${BASE}/` },
    timeout: { request: 15000 }, throwHttpErrors: false,
  });
  const set = r.headers['set-cookie'];
  const ck = (Array.isArray(set) ? set : [set]).filter(Boolean).map(c => c.split(';')[0]).join('; ');
  return { ck, n: JSON.parse(r.body || '{}').n };
}
async function serversOnce(ck, n, category, tier) {
  const r = await gotScraping.get(`${BASE}/api/watch/servers?anilistId=${ANILIST_ID}&ep=1&category=${category}&tier=${tier}`, {
    headers: { 'X-Wk': XWK, Cookie: ck, Referer: `${BASE}/watch/${ANILIST_ID}`, Origin: BASE },
    timeout: { request: 15000 }, throwHttpErrors: false,
  });
  return r;
}
function decrypt(env, n) {
  // key = HMAC-SHA256(secret = P⊕I, msg = String(n)) — Task 162 protocol
  const Pb = Buffer.from(P, 'base64'), Ib = Buffer.from(I, 'base64');
  const xk = Buffer.alloc(Pb.length);
  for (let i = 0; i < Pb.length; i++) xk[i] = Pb[i] ^ Ib[i];
  const key = crypto.createHmac('sha256', xk).update(String(n)).digest();
  const ckd = crypto.webcrypto.subtle;
  return ckd.importKey('raw', key, 'AES-GCM', false, ['decrypt'])
    .then(aes => ckd.decrypt({ name: 'AES-GCM', iv: Buffer.from(env.i, 'base64') }, aes, Buffer.from(env.d, 'base64')))
    .then(pt => JSON.parse(Buffer.from(pt).toString()));
}

const dec = await t('servers sub/fast (with retry)', async () => {
  let { ck, n } = await mint();
  let r = await serversOnce(ck, n, 'sub', 'fast');
  if (r.statusCode === 401) { // session burn → re-mint + retry (addon pattern)
    ({ ck, n } = await mint());
    r = await serversOnce(ck, n, 'sub', 'fast');
  }
  if (r.statusCode !== 200) return `status=${r.statusCode} body=${(r.body || '').slice(0, 60)}`;
  const j = await decrypt(JSON.parse(r.body), n);
  return `status=200 servers=${(j.servers || []).length} first=${(j.servers?.[0]?.host || j.servers?.[0]?.name || '?')}`;
});
