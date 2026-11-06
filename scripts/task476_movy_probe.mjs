// Task 476 research probe — movy.sx stream API (api.wecollege.net).
// Ports the site's own decryptor (chunk 1l3x6vtezyohg.js) byte-faithfully and
// exercises the /seed + /<city>/sources lanes for movie / tv / anime probes.
// RESEARCH ONLY — no addon code paths touched.
const STREAM_API = 'https://api.wecollege.net';
const D = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174];
const MAGIC = [109,118,109,49];
const alwaysTrue = (e) => ((e * (e + 1)) & 1) === 0;
const rotl = (e, a) => { a &= 31; return a === 0 ? e >>> 0 : ((e << a) | (e >>> (32 - a))) >>> 0; };
const fmix = (e) => { e >>>= 0; e ^= e >>> 16; e = Math.imul(e, 0x85ebca6b) >>> 0; e ^= e >>> 13; e = Math.imul(e, 0xc2b2ae35) >>> 0; e ^= e >>> 16; return e >>> 0; };

function seedBytes(str) {
  const a = str.replace(/-/g, '+').replace(/_/g, '/').padEnd(4 * Math.ceil(str.length / 4), '=');
  return new Uint8Array(Buffer.from(a, 'base64'));
}
// inner(e=seedString, a=mediaId) → {S, acc}
function cipherInit(seedStr, mediaId) {
  if ((seedStr.length * (seedStr.length + 1) & 1) === 1) { // odd length → RC4 path
    const S = Array.from({ length: 256 }, (_, i) => i);
    let t = 0;
    for (let s = 0; s < 256; s++) {
      t = (t + S[s] + seedStr.charCodeAt(s % seedStr.length)) & 255;
      const tmp = S[s]; S[s] = S[t]; S[t] = tmp;
    }
    let acc = 0x67452301;
    for (let i = 0; i < seedStr.length; i++) acc = rotl((acc ^ Math.imul(seedStr.charCodeAt(i), D[15 & i])) >>> 0, 5);
    return { S, acc: fmix(acc) };
  }
  const S = Array(61);
  const fnv = (() => { let a = 0x811c9dc5; for (let t = 0; t < seedStr.length; t++) a = Math.imul(a ^ seedStr.charCodeAt(t), 0x1000193) >>> 0; return a; })();
  let n = fmix(fmix(fnv) ^ fmix((mediaId >>> 0) ^ 0x9e3779b9)) >>> 0;
  for (let e = 0; e < 8; e++) {
    if (alwaysTrue(e)) {
      const a = n % 61;
      n = rotl((n + 0x9e3779b9) >>> 0, 7 + (7 & e));
      S[a] = (n ^ fmix(n)) >>> 0;
      n = fmix((n + a) >>> 0);
    } else S[e] = D[15 & e];
  }
  return { S, acc: fmix(0xa5a5a5a5 ^ n) >>> 0 };
}
function keystream(init, len) {
  const out = new Uint8Array(len);
  let l = 0;
  for (let e = 0; e < len;) {
    // FAITHFUL PORT NOTE: the site calls next(state, l++) — the parameter is
    // the PRE-increment value, so round = l, then l increments. Inside, the
    // mixer uses (round + 1) === post-increment l.
    const round = l++;
    const a = (() => {
      const S = init.S, d = init.acc % 61, i = 0 - Number(d in S);
      const r = S[d] >>> 0;
      const c = Math.imul(0x9e3779b9, round + 1) >>> 0;
      // VERIFIED against a live (seed, body, plaintext) triple: the minified
      // `t&s&i` uses s = (r ^ c) — NOT r. This was the one port bug.
      const rx = (r ^ c) >>> 0;
      let b = (((init.acc ^ rx) >>> 0) | ((init.acc & rx & i) >>> 0)) >>> 0;
      b = ((rotl((b + init.acc) >>> 0, 31 & d) ^ rotl(init.acc, 31 & Math.imul(d, 7))) >>> 0);
      init.acc = fmix((b + 0x9e3779b9) >>> 0);
      init.S[d] = init.acc;
      return init.acc >>> 0;
    })();
    out[e++] = 255 & a;
    if (e < len) out[e++] = a >>> 8 & 255;
    if (e < len) out[e++] = a >>> 16 & 255;
    if (e < len) out[e++] = a >>> 24 & 255;
  }
  return out;
}
function decrypt(bodyText, seedStr, mediaId) {
  const body = seedBytes(bodyText.trim());
  const ks = keystream(cipherInit(seedStr, mediaId), body.length);
  for (let i = 0; i < body.length; i++) body[i] ^= ks[i];
  for (let i = 0; i < MAGIC.length; i++) if (body[i] !== MAGIC[i]) throw new Error(`decrypt failed: bad seed or tampered payload (byte${i}=${body[i]})`);
  return Buffer.from(body.subarray(MAGIC.length)).toString('utf8');
}
const seedCache = new Map();
async function getSeed(mediaId) {
  const key = `o|${mediaId}`;
  const hit = seedCache.get(key);
  if (hit && hit.expiresAt - 5e3 > Date.now()) return hit.seed;
  const r = await fetch(`${STREAM_API}/seed?mediaId=${mediaId}`, { headers: UA(), signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`seed HTTP ${r.status}`);
  const j = await r.json();
  const ttl = j.ttlMs ?? 30000;
  seedCache.set(key, { seed: j.seed, expiresAt: Date.now() + ttl });
  return j.seed;
}
function UA() {
  // MEASURED: api.wecollege.net answers 403 (CF block page) without the
  // site's Referer — the browser always sends it, so the lane demands it.
  return {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Accept: '*/*',
    Referer: 'https://www.movy.sx/',
    Origin: 'https://www.movy.sx',
  };
}
async function getSources(city, params, mediaId) {
  const seed = await getSeed(mediaId);
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  q.set('enc', '2'); q.set('seed', seed);
  const t0 = Date.now();
  const r = await fetch(`${STREAM_API}/${city}/sources?${q.toString()}`, { headers: UA(), signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const text = await r.text();
  const json = JSON.parse(decrypt(text, seed, mediaId));
  return { ms: Date.now() - t0, json };
}
const fmt = (j) => {
  const srcs = j.sources || [], subs = j.subtitles || [];
  console.log(`  sources=${srcs.length} subtitles=${subs.length} thumbnail=${j.thumbnail ? 'yes' : 'no'}`);
  for (const s of srcs.slice(0, 6)) {
    console.log(`   - ${JSON.stringify(s).slice(0, 240)}`);
  }
  if (srcs.length > 6) console.log(`   … ${srcs.length - 6} more`);
  for (const s of subs.slice(0, 3)) console.log(`   SUB ${JSON.stringify(s).slice(0, 200)}`);
  const qs = {}; for (const s of srcs) { const k = s.quality || '?'; qs[k] = (qs[k] || 0) + 1; }
  console.log('   quality histogram:', JSON.stringify(qs));
  const u = srcs[0]?.url || '';
  console.log('   first url host:', (() => { try { return new URL(u).host + new URL(u).pathname.slice(0, 40); } catch { return u.slice(0, 60); } })());
};
// ── probes ──
const INCEPTION = { title: encodeURIComponent('Inception'), mediaType: 'movie', year: 2010, tmdbId: 272, imdbId: 'tt1375666' };
const FRIEREN_TV = { title: encodeURIComponent('Frieren: Beyond Journey\'s End'), mediaType: 'tv', year: 2023, tmdbId: 209867, imdbId: 'tt15351416', totalSeasons: 1, seasonId: 1, episodeId: 1 };
const mode = process.argv[2] || 'movie';
const city = process.argv[3] || 'miami';
try {
  if (mode === 'seed') {
    const s = await getSeed(272);
    console.log('seed len', s.length, 'sample', s.slice(0, 24));
  } else if (mode === 'movie') {
    console.log(`[${city}] Inception (tmdb 272)`);
    fmt((await getSources(city, INCEPTION, 272)).json);
  } else if (mode === 'tv') {
    console.log(`[${city}] Frieren S1E1 (tmdb 209867)`);
    fmt((await getSources(city, FRIEREN_TV, 209867)).json);
  } else if (mode === 'all') {
    for (const c of ['miami','boise','seattle','atlanta','phoenix','portland','austin','munich','berlin','paris','dallas','nashville','vegas','reno','oakland','chicago','cancun','delhi']) {
      try { console.log(`[${c}]`); fmt((await getSources(c, INCEPTION, 272)).json); } catch (e) { console.log(`   FAIL ${e.message}`); }
    }
  }
} catch (e) { console.error('FATAL', e.message); process.exit(1); }
