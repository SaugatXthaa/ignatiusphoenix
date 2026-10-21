// Task 309 — CineCat e2e verification against the LOCAL addon server
// Usage: node scripts/task309_cinecat_verify.mjs [baseUrl]
// Checks:
//   1. /health carries the bumped version
//   2. /stream/movie/tt1375666.json (Inception) returns cinecat cards, 4K-first
//   3. the top cinecat HLS playlist answers 200 with an #EXTM3U master that
//      lists a 3840x2160 variant (measured upstream contract)
//   4. variant + segment reachable (206/200)
import fs from 'fs';

const BASE = process.argv[2] || 'http://127.0.0.1:7000';
const out = { checks: [] };
const check = (name, ok, detail) => { out.checks.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' — ' + name + (detail ? ' | ' + detail : '')); };

async function j(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { Accept: 'application/json', ...(opts.headers || {}) } });
  const text = await res.text();
  try { return { status: res.status, json: JSON.parse(text), text }; } catch { return { status: res.status, json: null, text }; }
}

// 1. health
let h = null;
for (let i = 0; i < 30; i++) {
  try { h = await j(BASE + '/health'); if (h.status === 200) break; } catch { /* booting */ }
  await new Promise((r) => setTimeout(r, 1000));
}
check('health 200', h?.status === 200, JSON.stringify(h?.json || {}).slice(0, 120));
const version = h?.json?.version;
check('version 1.9.105', version === '1.9.105', String(version));

// 2. movie streams (cinecat cards)
const ms = await j(BASE + '/stream/movie/tt1375666.json', { headers: { Accept: 'application/json' } });
check('stream/movie 200', ms.status === 200, String(ms.status));
const streamList = ms.json?.streams || [];
const cc = streamList.filter((s) => (s.title || '').includes('CineCat') || (s.name || '').includes('CineCat') || s._sourceId === 'cinecat' || (s.url || '').includes('bluevelvet'));
check('cinecat cards present', cc.length > 0, `total=${streamList.length} cinecat=${cc.length}`);
const titles = cc.slice(0, 8).map((s) => (s.title || '').replace(/\n/g, ' ').slice(0, 110));
out.cinecardTitles = titles;

// find a 4K cinecat card (quality lives in the name badge per the Task-308
// formatter contract; the raw zcdn title may carry it too)
const cc4k = cc.find((s) => /4K/i.test(s.title || '') || /4K/i.test(s.name || '') || /2160/.test(s.description || ''));
check('4K cinecat card', !!cc4k, cc4k ? String(cc4k.name || cc4k.title).replace(/\n/g, ' ').slice(0, 110) : 'none');

// 3. playlist fetch (top HLS card)
let playlistUrl = null;
for (const s of cc) {
  const u = s.url || (s.externalUrls && s.externalUrls[0]);
  if (u && /\.m3u8/i.test(u)) { playlistUrl = u; break; }
}
check('hls playlist url found', !!playlistUrl, playlistUrl || '');
if (playlistUrl) {
  const pl = await fetch(playlistUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const plText = await pl.text();
  check('playlist 200 + EXTM3U', pl.status === 200 && plText.startsWith('#EXTM3U'), `status=${pl.status} head=${plText.slice(0, 40).replace(/\n/g, ' ')}`);
  const has4k = /RESOLUTION=3840x2160/i.test(plText);
  check('master lists 3840x2160', has4k, 'zcdn contract');

  // 4. variant + first segment
  const lines = plText.split('\n').map((l) => l.trim()).filter(Boolean);
  const base = playlistUrl.slice(0, playlistUrl.lastIndexOf('/') + 1);
  const variantUri = lines[lines.findIndex((l) => l.startsWith('#EXT-X-STREAM-INF:BANDWIDTH=16186248')) + 1] || lines.find((l) => l.includes('v0/'));
  if (variantUri && !variantUri.startsWith('#')) {
    const vUrl = variantUri.startsWith('http') ? variantUri : base + variantUri;
    const v = await fetch(vUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    const vText = await v.text();
    check('variant 200 + VOD', v.status === 200 && vText.includes('#EXT-X-MAP'), `status=${v.status}`);
    const seg = vText.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#') && /\.m4s|\.ts|\.mp4/.test(l));
    if (seg) {
      const sUrl = seg.startsWith('http') ? seg : vUrl.slice(0, vUrl.lastIndexOf('/') + 1) + seg;
      const sr = await fetch(sUrl, { headers: { 'User-Agent': 'Mozilla/5.0', Range: 'bytes=0-131071' } });
      const buf = new Uint8Array(await sr.arrayBuffer());
      const magic = buf[0] === 0x47 ? 'ts' : String.fromCharCode(...buf.slice(4, 8));
      check('segment 206/200 playable magic', (sr.status === 206 || sr.status === 200) && (magic === 'moof' || magic === 'styp' || magic === 'ts'), `status=${sr.status} magic=${magic} bytes=${buf.length}`);
    } else check('segment found', false, 'no segment uri in variant');
  } else check('variant uri found', false, 'v0 not in master');
}

// 5. series path — Frieren S1E1 (imdb tt22248376 per TMDB external_ids for
//    tv/209867; zcdn-built title, measured 200 upstream)
try {
  const ss = await j(BASE + '/stream/series/tt22248376:1:1.json');
  const sList = ss.json?.streams || [];
  const scc = sList.filter((s) => /cinecat/i.test(JSON.stringify(s)));
  check('series cinecat cards', scc.length > 0, `total=${sList.length} cinecat=${scc.length}`);
} catch (e) {
  check('series cinecat cards', false, String(e).slice(0, 120));
}

fs.writeFileSync('/tmp/task309_verify.json', JSON.stringify(out, null, 1));
const pass = out.checks.filter((c) => c.ok).length;
console.log(`SUMMARY ${pass}/${out.checks.length}`);
process.exit(pass === out.checks.length ? 0 : 1);
