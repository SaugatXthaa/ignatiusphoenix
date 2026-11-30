#!/usr/bin/env node
// Task 648 — MEASURE Bingebang + fli.cx before any adapter code (rules §7).
// Reproduces the provided adapters' contracts live; prints verdicts.
import crypto from 'node:crypto';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function getText(url, headers) {
  const res = await fetch(url, { headers });
  return { status: res.status, text: await res.text() };
}
async function getJson(url, headers) {
  const { status, text } = await getText(url, headers);
  try { return { status, json: JSON.parse(text) }; } catch { return { status, json: null, head: text.slice(0, 200) }; }
}

// ---- Bingebang decrypt (port of the provided adapter) ----
const K256 = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0xab1c5ed5, 0x5807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1,
  0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152,
  0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85,
  0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1,
  0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
  0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee,
  0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2, 0x00000000,
]);
const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
const b64uDecode = (v) => Buffer.from(v.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, ''), 'base64');
const kArr = [199, 71, 13, 231, 255, 68, 237];
const vArr = [254, 34, 63, 133, 200, 39, 217, 246, 38, 61, 129, 201, 32, 213, 242, 37, 62, 132, 206, 33, 218, 166, 126, 57, 129, 205, 113, 137, 247, 37, 53, 209];
function decryptPayload(body, ticket) {
  const m = /"enc":"([^"]+)"/.exec(body);
  if (!m) return body;
  const raw = b64uDecode(m[1]);
  if (raw.length <= 48) return body;
  const payload = raw.subarray(16);
  const seed = String.fromCharCode(...vArr.map((x, i) => x ^ kArr[i % kArr.length]));
  const block = Buffer.alloc(52);
  sha256(Buffer.from(seed + ticket)).copy(block, 0);
  raw.subarray(0, 16).copy(block, 32);
  const out = Buffer.alloc(payload.length);
  for (let pos = 0, counter = 0; pos < payload.length; pos += 32, counter++) {
    block.writeUInt32LE(counter, 48); // NOTE: reference impl uses little-endian setUint32? adapter used setUint32(0,counter) default BE on DataView — actually DataView.setUint32 defaults BIG endian
    const stream = sha256(block);
    const n = Math.min(32, payload.length - pos);
    for (let i = 0; i < n; i++) out[pos + i] = payload[pos + i] ^ stream[i];
    block.writeUInt32BE(counter, 48); // correct: BE like DataView default
  }
  return out.toString('utf8');
}
function decryptXorBlock(html) {
  if (!html) return null;
  const km = /k\s*=\s*\[([0-9,\s]+)\]/.exec(html);
  const dm = /d\s*=\s*\[([0-9,\s]+)\]/.exec(html);
  if (!km || !dm) return null;
  const key = km[1].split(',').map((x) => parseInt(x, 10)).filter((x) => !isNaN(x));
  const data = dm[1].split(',').map((x) => parseInt(x, 10)).filter((x) => !isNaN(x));
  return Buffer.from(data.map((x, i) => (x ^ key[i % key.length]) & 255)).toString('utf8');
}

// ---- Bingebang walk ----
async function probeBingebang() {
  const B = 'https://bingebang.sx';
  const pageHeaders = { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', Referer: `${B}/` };
  const apiHeaders = { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', Referer: `${B}/` };
  console.log('== BINGEBANG ==');
  const s1 = await getJson(`${B}/api/search/multi?query=Inception`, apiHeaders);
  console.log('search:', s1.status, Array.isArray(s1.json?.results) ? `${s1.json.results.length} results` : (s1.head || 'no json'));
  const hit = (s1.json?.results || []).find((r) => r && r.url && String(r.media_type) === 'movie');
  if (!hit) { console.log('search: NO movie hit'); return; }
  console.log('watch url:', hit.url, '| id fields:', JSON.stringify({ id: hit.id, tmdb_id: hit.tmdb_id, year: hit.year }));
  const playUrl = `${B}${String(hit.url).replace(/\/watch\//, '/play/')}`;
  const p1 = await getText(playUrl, pageHeaders);
  console.log('play page:', p1.status, `${p1.text.length}b`);
  const cfg = decryptXorBlock(p1.text);
  const tm = cfg && /ticket:\s*"([^"]+)"/.exec(cfg);
  console.log('xor cfg:', cfg ? `${cfg.length}b decoded` : 'NONE', '| ticket:', tm ? 'FOUND' : 'MISSING');
  if (!tm) { console.log('cfg head:', (cfg || '').slice(0, 300)); return; }
  const ticket = tm[1];
  const playerHeaders = { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', Referer: playUrl, Origin: B, 'X-BB-Player': '1', 'X-BB-Ticket': ticket };
  const s2 = await getText(`${B}/api/player/sources`, playerHeaders);
  console.log('sources:', s2.status, `${s2.text.length}b`);
  const dec = decryptPayload(s2.text, ticket);
  let servers = [];
  try { servers = JSON.parse(dec).servers || []; } catch (e) { console.log('decrypt parse fail:', String(e).slice(0, 80), '| head:', dec.slice(0, 200)); }
  console.log('servers:', servers.length, JSON.stringify(servers.slice(0, 3).map((s) => ({ label: s.label, quality: s.quality, src: String(s.source_url).slice(0, 40) }))));
  if (!servers.length) return;
  const r0 = await getText(`${B}/api/player/resolve?src=${encodeURIComponent(servers[0].source_url)}`, playerHeaders);
  const rd = decryptPayload(r0.text, ticket);
  let rr = null; try { rr = JSON.parse(rd); } catch { console.log('resolve parse fail head:', rd.slice(0, 200)); }
  console.log('resolve[0]:', r0.status, rr ? JSON.stringify({ url: String(rr.url).slice(0, 90), q: rr.quality, subs: (rr.subtitles || []).length }) : 'null');
  if (rr && rr.url) {
    const head = await fetch(rr.url, { headers: { 'User-Agent': UA, Referer: `${B}/` }, method: 'GET' }).catch(() => null);
    if (head) {
      const buf = Buffer.from(await head.arrayBuffer().then((ab) => ab.slice(0, 16)));
      console.log('final byte probe:', head.status, buf.toString('hex').slice(0, 24), '| ct:', head.headers.get('content-type'));
    }
  }
}

// ---- fli.cx walk ----
async function probeFli() {
  const B = 'https://fli.cx';
  const H = { 'User-Agent': UA, Origin: B, Referer: `${B}/` };
  console.log('\n== FLI.CX ==');
  const f1 = await getJson(`https://api.themoviedb.org/3/find/tt1375666?api_key=307b7b8ef035c6aa336900aef4e203bd&external_source=imdb_id`, {});
  const tmdbId = f1.json?.movie_results?.[0]?.id;
  console.log('tmdb find:', f1.status, 'tmdbId:', tmdbId);
  const s1 = await getJson(`${B}/api/sources/tt1375666`, H);
  console.log('sources(movies):', s1.status, JSON.stringify(s1.json?.sources?.map((s) => ({ n: s.name, k: s.kind, q: s.quality, has: s.has })) || s1.head || s1.json).slice(0, 300));
  const s2 = await getJson(`${B}/api/sources/tt0944947?s=1&e=1`, H);
  console.log('sources(tv):', s2.status, JSON.stringify(s2.json?.sources?.map((s) => ({ n: s.name, k: s.kind, q: s.quality, has: s.has })) || s2.head || s2.json).slice(0, 300));
  const src = (s1.json?.sources || s2.json?.sources || []).find((x) => x.kind === 'hls' && x.src && x.has !== false);
  if (src) {
    const pl = await getText(src.src, H);
    const variants = (pl.text.match(/RESOLUTION=\d+x\d+/g) || []).slice(0, 6);
    console.log('playlist:', pl.status, pl.text.includes('#EXTM3U') ? 'EXTM3U OK' : 'no m3u', '| variants:', variants.join(' '));
  }
  const sub1 = await getJson(`${B}/api/subtitles/tt1375666`, H);
  console.log('subs(movies):', sub1.status, Array.isArray(sub1.json?.tracks) ? `${sub1.json.tracks.length} tracks, langs: ${[...new Set(sub1.json.tracks.map((t) => t.language))].slice(0, 8).join(',')}` : (sub1.head || JSON.stringify(sub1.json).slice(0, 120)));
  const sub2 = await getJson(`${B}/api/subtitles/tt0944947/1/1`, H);
  console.log('subs(tv):', sub2.status, Array.isArray(sub2.json?.tracks) ? `${sub2.json.tracks.length} tracks` : (sub2.head || JSON.stringify(sub2.json).slice(0, 120)));
}

await probeBingebang().catch((e) => console.log('BINGEBANG FAIL:', String(e).slice(0, 160)));
await probeFli().catch((e) => console.log('FLI FAIL:', String(e).slice(0, 160)));
