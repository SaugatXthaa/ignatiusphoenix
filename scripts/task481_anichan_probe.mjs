// Task 481: AniChan end-to-end probe from SANDBOX egress (discriminator:
// IP-reputation gate on Render vs code/bundle drift).
// Replicates src/source/AniChan.js step by step with per-gate logging.
import { webcrypto } from 'node:crypto';

const BASE = 'https://anichan.to';
const ANILIST_GQL = 'https://graphql.anilist.co';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const XWK_SEED = 'e575c4d3';
const AC_P_SEED = Buffer.from('sdbVqbc9H/L0v74AWUih1hgbGQeat/EsYTrqPwApl2w=', 'base64');
const AC_I_SEED = Buffer.from('gGBor1uJajZ1LEWRJtgV2mn8/1Fq44mV4rYDQFP6l04=', 'base64');

const { gotScraping } = await import('got-scraping');

function xorKeys(a, b) { const o = Buffer.alloc(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] ^ b[i]; return o; }

async function mintSession() {
  const res = await gotScraping.post(`${BASE}/api/watch/session`, {
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Origin: BASE, Referer: `${BASE}/` },
    body: JSON.stringify({ token: '' }), timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
  });
  let setCookies = res.headers['set-cookie'] || [];
  if (typeof setCookies === 'string') setCookies = [setCookies];
  let cookie = null;
  for (const sc of setCookies) { const m = String(sc).match(/anichan_ws=([^;]+)/); if (m) { cookie = m[1]; break; } }
  let body = null; try { body = JSON.parse(res.body); } catch {}
  console.log(`[mint] status=${res.statusCode} cookie=${cookie ? 'OK(' + cookie.slice(0, 8) + '…)' : 'NONE'} body=${JSON.stringify(body).slice(0, 160)}`);
  return cookie ? { cookie, n: body?.n ? String(body.n) : '', exp: body?.exp } : null;
}

async function apiGet(path, session, xwk) {
  const res = await gotScraping.get(`${BASE}${path}`, {
    headers: { 'User-Agent': UA, Accept: 'application/json', 'X-Wk': xwk, Cookie: `anichan_ws=${session.cookie}`, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' },
    timeout: { request: 15000 }, throwHttpErrors: false, followRedirect: true, http2: false,
  });
  let parsed = null; try { parsed = JSON.parse(res.body); } catch {}
  return { status: res.statusCode, parsed, raw: String(res.body).slice(0, 200) };
}

async function decryptServersEnvelope(env, n, xor) {
  const subtle = webcrypto.subtle, enc = new TextEncoder();
  const hmacKey = await subtle.importKey('raw', xor, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await subtle.sign('HMAC', hmacKey, enc.encode(String(n)));
  const aesKey = await subtle.importKey('raw', mac, { name: 'AES-GCM' }, false, ['decrypt']);
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(env.i, 'base64') }, aesKey, Buffer.from(env.d, 'base64'));
  return JSON.parse(new TextDecoder().decode(pt));
}

// Step A: home + chunk scan (does the heal path still match today's bundle?)
console.log('== STEP A: home + watch-chunk key extraction ==');
const home = await gotScraping.get(`${BASE}/`, { headers: { 'User-Agent': UA, Accept: 'text/html' }, timeout: { request: 12000 }, throwHttpErrors: false, http2: false });
console.log(`[home] status=${home.statusCode} bytes=${String(home.body).length}`);
const chunks = [...String(home.body).matchAll(/\/_next\/static\/(?:[a-z0-9-]+\/)?chunks\/[a-z0-9-]+\.js/gi)].map(m => `${BASE}${m[0]}`);
const unique = [...new Set(chunks)].slice(0, 16);
console.log(`[chunks] found=${unique.length}`);
let healed = null;
for (const chunkUrl of unique) {
  const res = await gotScraping.get(chunkUrl, { headers: { 'User-Agent': UA }, timeout: { request: 12000 }, throwHttpErrors: false, http2: false });
  if (res.statusCode !== 200) continue;
  const js = String(res.body);
  if (!js.includes('anichan_ws_exp')) continue;
  console.log(`[watch-chunk] FOUND ${chunkUrl.split('/').pop()} bytes=${js.length}`);
  const xwkRef = js.match(/["']X-Wk["']\s*[:}]\s*(\w+)/) || js.match(/["']X-Wk["'][^\w]{0,4}(\w+)/);
  let xwk = null;
  if (xwkRef) {
    const nm = xwkRef[1].replace(/[:}]/g, '');
    const v = js.match(new RegExp('\\b' + nm.replace(/[$]/g, '\\$') + '\\s*=\\s*"([0-9a-f]{6,16})"'));
    if (v) xwk = v[1];
  }
  if (!xwk) { const v = js.match(/\b([0-9a-f]{8})\b(?=[,;])/); if (v) xwk = v[1]; }
  const pairRef = js.match(/=G\((\w+)\)\s*,\s*\w+=G\((\w+)\)/);
  let p = null, iv = null;
  if (pairRef) {
    const vk = js.match(new RegExp('\\b' + pairRef[1].replace(/[$]/g, '\\$') + '\\s*=\\s*"([A-Za-z0-9+/]{40,50}={0,2})"'));
    const vi = js.match(new RegExp('\\b' + pairRef[2].replace(/[$]/g, '\\$') + '\\s*=\\s*"([A-Za-z0-9+/]{40,50}={0,2})"'));
    if (vk && vi) { p = Buffer.from(vk[1], 'base64'); iv = Buffer.from(vi[1], 'base64'); }
  }
  console.log(`[extract] xwk=${xwk || 'NONE'} pair=${p && iv ? `OK(${p.length}/${iv.length} bytes)` : 'NONE'} (pairRef=${pairRef ? 'matched' : 'no-match'})`);
  healed = { xwk: xwk || XWK_SEED, p: p || AC_P_SEED, iv: iv || AC_I_SEED, healedFromBundle: !!(xwk && p && iv) };
  break;
}
if (!healed) { console.log('[watch-chunk] NOT FOUND — heal would fail, seeds stay'); healed = { xwk: XWK_SEED, p: AC_P_SEED, iv: AC_I_SEED, healedFromBundle: false }; }
const XOR = xorKeys(healed.p, healed.iv);
console.log(`[keys] using xwk=${healed.xwk} healedFromBundle=${healed.healedFromBundle} (seed was ${XWK_SEED})`);

// Step B: session mint
console.log('\n== STEP B: session mint ==');
let session = await mintSession();
if (!session) { console.log('VERDICT: session mint FAILED from sandbox'); process.exit(0); }

// Step C: site search (Frieren)
console.log('\n== STEP C: site search ==');
const search = await gotScraping.get(`${BASE}/search?q=${encodeURIComponent('frieren')}`, { headers: { 'User-Agent': UA, Accept: 'text/html' }, timeout: { request: 10000 }, throwHttpErrors: false, http2: false });
const matches = [...String(search.body).matchAll(/\/anime\/(\d+)\/([a-z0-9-]+)/gi)];
console.log(`[search] status=${search.statusCode} links=${matches.length} first=${matches[0] ? matches[0][1] + '/' + matches[0][2] : 'none'}`);
if (!matches.length) { console.log('VERDICT: search rot from sandbox'); process.exit(0); }
const internalId = parseInt(matches[0][1]);

// Step D: episodes
console.log('\n== STEP D: episodes ==');
const ep = await apiGet(`/api/watch/episodes?anilistId=${internalId}`, session, healed.xwk);
console.log(`[episodes] status=${ep.status} parsed=${ep.parsed ? JSON.stringify({ episodes: ep.parsed.episodes, dubAvailable: ep.parsed.dubAvailable }) : 'PARSE-FAIL raw=' + ep.raw}`);

// Step E: servers sub×fast (the gated route)
console.log('\n== STEP E: servers (sub/fast) ==');
const sv = await apiGet(`/api/watch/servers?anilistId=${internalId}&ep=1&category=sub&tier=fast`, session, healed.xwk);
if (sv.status !== 200) {
  console.log(`[servers] HTTP ${sv.status} raw=${sv.raw}`);
} else if (sv.parsed?.v === 1) {
  try {
    const dec = await decryptServersEnvelope(sv.parsed, session.n, XOR);
    const servers = Array.isArray(dec?.servers) ? dec.servers : [];
    console.log(`[servers] ENVELOPE decrypted: ${servers.length} servers: ${servers.slice(0, 4).map(s => s.label || s.name).join(', ')}`);
  } catch (e) { console.log(`[servers] envelope DECRYPT FAIL: ${e.message} (key rotation the heal regexes missed?)`); }
} else {
  console.log(`[servers] PLAINTEXT: raw=${sv.raw} (silent gate — wrong X-Wk or session/IP gate)`);
}
console.log('\nDone.');
