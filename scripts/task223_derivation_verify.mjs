// Task 223 A3 verify — the shiora-edge derivation + track surface.
// Mapping hypothesis: fetch.nexabloom.top/anime/{h1}/{h2}/master.m3u8
//                 == megap.shiora.top/{h1}/{h2}/master.m3u8  (same content)
// Multi-title: One Piece (al 21) ep1-3 sub+dub, Frieren (al 154587) ep1 sub.
import { gotScraping } from 'got-scraping';
import { createRequire } from 'node:module';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');
const { decryptMegaplayEnc } = require('/home/z/my-project/phoenix-analysis/src/nuvio/megaplay_decrypt.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function get(url, referer, ajax) {
  const r = await gotScraping({
    url,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: {
      'User-Agent': UA,
      ...(referer ? { Referer: referer } : {}),
      ...(ajax ? { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json,text/plain,*/*' } : {}),
    },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  return r;
}

// full check for one {alId, ep, audio}
async function check(alId, ep, audio, label) {
  const page = `https://megaplay.buzz/stream/ani/${alId}/${ep}/${audio}`;
  const r = await get(page, 'https://anidoor.me/');
  const dataId = String(r.body || '').match(/data-id=["'](\d+)["']/)?.[1];
  if (!dataId) { console.log(`${label}: no data-id (${r.statusCode})`); return; }
  const api = await get(`https://megaplay.buzz/stream/getSourcesNew?id=${dataId}`, page, true);
  if (api.statusCode !== 200) { console.log(`${label}: getSourcesNew ${api.statusCode}`); return; }
  const j = JSON.parse(String(api.body));
  const dec = j.enc ? decryptMegaplayEnc(j.enc) : null;
  const file = dec?.file || j?.sources?.file || '';
  const tracks = j.tracks || [];
  console.log(`\n${label}: data-id=${dataId}`);
  console.log(`  file: ${file}`);
  console.log(`  raw tracks: ${tracks.length} → ${tracks.slice(0, 12).map((t) => `${t.label || t.lang || '?'}:${(t.file || '').slice(8, 46)}`).join(' ')}`);
  // derivation
  const m = file.match(/^https?:\/\/[^/]+\/anime\/([0-9a-f]{32})\/([0-9a-f]{32})\/(.+)$/i);
  if (!m) { console.log('  derivation: file does not match nexabloom pattern'); return; }
  const [, h1, h2, rest] = m;
  const derived = `https://megap.shiora.top/${h1}/${h2}/${rest}`;
  const sh = await get(derived, 'https://megaplay.buzz/');
  const head = String(sh.body || '').slice(0, 46).replace(/\n/g, ' ');
  const isHls = head.startsWith('#EXTM3U');
  console.log(`  derived: ${derived} → ${sh.statusCode} hls=${isHls} ${head}`);
  // sub-file host check (first track) with the referer gate
  const firstSub = tracks.find((t) => t.file)?.file;
  if (firstSub) {
    const sf = await get(firstSub, 'https://megaplay.buzz/');
    const sHead = String(sf.body || '').slice(0, 40).replace(/\n/g, ' ');
    console.log(`  sub[0] ${new URL(firstSub).hostname} → ${sf.statusCode} ${sHead}`);
  }
}

await check(21, 1, 'sub', 'One Piece S1E1 sub');
await check(21, 1, 'dub', 'One Piece S1E1 dub');
await check(21, 2, 'sub', 'One Piece S1E2 sub');
await check(21, 3, 'dub', 'One Piece S1E3 dub');
await check(154587, 1, 'sub', 'Frieren S1E1 sub');
await check(154587, 1, 'dub', 'Frieren S1E1 dub');
