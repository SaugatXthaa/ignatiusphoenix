// Task 250 probe 9 — validate megaplay embed → getSourcesNew → m3u8 + VTT subs
// for the URLs the new anikoto chain produces (megaplay.buzz/stream/s-2/{id}/{lang}).
import { gotScraping } from 'got-scraping';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { decryptMegaplayEnc } = require_('/home/z/my-project/phoenix-analysis/src/nuvio/megaplay_decrypt.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, headers = {}) {
  const res = await gotScraping.get(url, {
    headers: { 'User-Agent': UA, ...headers },
    timeout: { request: 20000 }, throwHttpErrors: false, followRedirect: true, http2: false,
  });
  return { status: res.statusCode, body: String(res.body || '') };
}

const EMBEDS = [
  'https://megaplay.buzz/stream/s-2/10789/sub', // JJK S1E1 SUB
  'https://megaplay.buzz/stream/s-2/10789/dub', // JJK S1E1 DUB
];

for (const emb of EMBEDS) {
  console.log('=== embed:', emb, '===');
  const page = await get(emb, { Referer: 'https://anikototv.com/' });
  console.log('page status:', page.status, 'len:', page.body.length);
  const dataId = (page.body.match(/data-id="(\d+)"/) || [])[1];
  console.log('data-id:', dataId || null);
  if (!dataId) { console.log('  head:', JSON.stringify(page.body.slice(0, 300))); continue; }
  await sleep(400);
  const api = await get(`https://megaplay.buzz/stream/getSourcesNew?id=${dataId}`, {
    'X-Requested-With': 'XMLHttpRequest', Referer: emb, Accept: 'application/json',
  });
  console.log('getSourcesNew status:', api.status, 'len:', api.body.length);
  if (api.status === 200) {
    try {
      const j = JSON.parse(api.body);
      let file = j?.sources?.file || null;
      if (!file && j?.enc) { const d = decryptMegaplayEnc(j.enc); file = d?.file || null; }
      console.log('file:', file);
      const tracks = (j.tracks || []).filter((t) => t.kind === 'captions' || t.kind === 'subtitles');
      console.log('subtitle tracks:', tracks.length, JSON.stringify(tracks.slice(0, 4).map((t) => ({ label: t.label, file: String(t.file).slice(0, 90) }))));
      if (file) {
        const m = await get(file, { Referer: 'https://megaplay.buzz/' });
        const ok = m.body.trimStart().startsWith('#EXTM3U');
        const resm = m.body.match(/RESOLUTION=\d+x(\d+)/);
        console.log('master m3u8:', m.status, 'isHLS:', ok, 'height:', resm ? resm[1] + 'p' : '?', 'variants:', (m.body.match(/\n[^#\n]/g) || []).length);
      }
    } catch (e) { console.log('parse fail:', e.message, api.body.slice(0, 200)); }
  }
  await sleep(800);
}
console.log('\nDONE');
