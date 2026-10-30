// Task 223 A3 recon — megaplay.buzz page anatomy for One Piece S1E1:
// all server data-ids, decrypted source hosts per data-id, tracks.
// Question: is the vidnest edge (megap.shiora.top) reachable through
// megaplay's own API (which works from prod's IP)?
import { gotScraping } from 'got-scraping';
import { createRequire } from 'node:module';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');
const { decryptMegaplayEnc } = require('/home/z/my-project/phoenix-analysis/src/nuvio/megaplay_decrypt.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function get(url, referer) {
  const r = await gotScraping({
    url,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(referer ? { Referer: referer, 'X-Requested-With': 'XMLHttpRequest' } : {}) },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  return r;
}

for (const audio of ['sub', 'dub']) {
  const page = `https://megaplay.buzz/stream/ani/21/1/${audio}`;
  const r = await get(page, 'https://anidoor.me/');
  const html = String(r.body || '');
  console.log(`\n=== ${page} → ${r.statusCode} len=${html.length} ===`);
  const ids = [...html.matchAll(/data-id=["'](\d+)["']/g)].map((m) => m[1]);
  console.log(`data-ids: ${[...new Set(ids)].join(', ') || '(none)'}`);
  // server list markers near the player
  const serverRows = html.match(/<li[^>]*data-id[^>]*>[\s\S]{0,160}?<\/li>/g) || [];
  for (const s of serverRows.slice(0, 8)) {
    const id = s.match(/data-id=["'](\d+)["']/)?.[1];
    const label = (s.match(/>\s*([^<>]{2,40})\s*</g) || []).map((x) => x.replace(/[<>]/g, '').trim()).filter(Boolean);
    console.log(`  server row id=${id}: ${label.join(' | ').slice(0, 90)}`);
  }
  const seen = new Set();
  for (const id of [...new Set(ids)]) {
    const api = `https://megaplay.buzz/stream/getSourcesNew?id=${id}`;
    const rr = await get(api, page);
    if (rr.statusCode !== 200) { console.log(`  getSourcesNew id=${id} → ${rr.statusCode}`); continue; }
    let body = null;
    try { body = JSON.parse(String(rr.body)); } catch { console.log(`  id=${id}: non-JSON body`); continue; }
    let dec = null;
    if (body?.enc) dec = decryptMegaplayEnc(body.enc);
    else if (body?.sources?.file) dec = { file: body.sources.file, tracks: body.tracks };
    const host = dec?.file ? new URL(dec.file, 'https://x').hostname : '(no file)';
    console.log(`  id=${id} → ${rr.statusCode} file=${dec?.file?.slice(0, 90) || '(none)'} tracks=${dec?.tracks?.length ?? 0}`);
    if (dec?.file && !seen.has(host)) {
      seen.add(host);
      // reachability check with megaplay referer
      const m = await get(dec.file, 'https://megaplay.buzz/');
      const head = String(m.body || '').slice(0, 50).replace(/\n/g, ' ');
      console.log(`    master fetch → ${m.statusCode} ${head}`);
    }
  }
}
