// Task 116 — full nxsha API flow through the cors-lol relay (sandbox egress).
// Measures rate-limit shape + end-to-end feasibility: servers -> sources -> subtitles.
import { createRequire } from 'node:module';
const CryptoJS = createRequire(import.meta.url)('/home/z/my-project/phoenix-analysis/node_modules/crypto-js');

const PASSPHRASE = String.fromCharCode(83,56,120,33,74,107,52,90,80,49,117,71,56,36,109,121);
function encodeData(e) {
  const r = { ...e, _req_ts: Date.now(), _req_salt: Math.random().toString(36).substring(2, 12) };
  return CryptoJS.AES.encrypt(JSON.stringify(r), PASSPHRASE).toString().replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}
function decodeData(e) {
  try {
    let x = e.replace(/-/g, '+').replace(/_/g, '/');
    for (; x.length % 4 != 0;) x += '=';
    const t = CryptoJS.AES.decrypt(x, PASSPHRASE).toString(CryptoJS.enc.Utf8);
    if (!t) return null;
    const c = JSON.parse(t);
    delete c._req_ts; delete c._req_salt;
    return c;
  } catch { return null; }
}

const RELAY = (target) => `https://api.cors.lol/?url=${encodeURIComponent(target)}`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
let callCount = 0, rateLimited = 0;

async function relayFetch(target, { ms = 12000 } = {}) {
  callCount++;
  const t0 = Date.now();
  try {
    const r = await fetch(RELAY(target), { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(ms) });
    const dur = Date.now() - t0;
    if (r.status === 429) { rateLimited++; return { status: 429, dur }; }
    if (!r.ok) return { status: r.status, dur };
    const body = await r.text();
    return { status: 200, dur, body };
  } catch (e) { return { status: 0, dur: Date.now() - t0, err: String(e.message).slice(0, 60) }; }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── 1. servers ──
const q1 = encodeURIComponent(encodeData({ tmdbId: '27205', imdb_id: 'tt1375666', type: 'movie', season: null, episode: null }));
let r = await relayFetch(`https://nxsha.space/api/servers?q=${q1}`);
console.log(`[servers] status=${r.status} ${r.dur}ms`);
if (r.status !== 200) { console.log('servers failed — aborting flow test'); process.exit(1); }
const serversDec = decodeData(JSON.parse(r.body)?._hash);
const servers = serversDec?.servers || [];
console.log(`[servers] decoded ${servers.length} servers; web_support=${servers.filter(s => s.web_support).length}, online=${servers.filter(s => s.status === 'online').length}`);
const web = servers.filter(s => s.web_support !== false && !s.isDisable && s.status === 'online');
console.log(`[servers] target list: ${web.slice(0, 6).map(s => s.name).join(', ')}`);

await sleep(1200);

// ── 2. sources for the first 3 web-support servers (paced) ──
for (const s of web.slice(0, 3)) {
  const q2 = encodeURIComponent(encodeData({ provider: s.scraper, tmdbId: '27205', imdb_id: 'tt1375666', type: 'movie', season: null, episode: null }));
  r = await relayFetch(`https://nxsha.space/api/sources?q=${q2}`);
  let n = 0, sample = '';
  if (r.status === 200) {
    const dec = decodeData(JSON.parse(r.body)?._hash);
    const srcs = dec?.sources || [];
    n = srcs.length;
    sample = srcs[0]?.url ? String(srcs[0].url).slice(0, 70) : '(no url)';
  }
  console.log(`[sources ${s.name}] status=${r.status} ${r.dur}ms sources=${n} ${sample}`);
  await sleep(1200);
}

// ── 3. subtitles ──
const q3 = encodeURIComponent(encodeData({ tmdbId: '27205', type: 'movie', season: null, episode: null }));
r = await relayFetch(`https://nxsha.space/api/subtitles?q=${q3}`);
let subN = 0, subLangs = [];
if (r.status === 200) {
  const dec = decodeData(JSON.parse(r.body)?._hash);
  const subs = dec?.subtitles || [];
  subN = subs.length;
  subLangs = [...new Set(subs.map(s => s.language || s.lang).filter(Boolean))].slice(0, 12);
}
console.log(`[subtitles] status=${r.status} ${r.dur}ms count=${subN} langs=${subLangs.join(',')}`);

console.log(`\nTotal relay calls=${callCount}, 429s=${rateLimited}`);
