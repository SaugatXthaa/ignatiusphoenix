// Task 223 B2 — megaplay.su embed chain: embed page → data-id → getSourcesNew
// → AES decrypt (family keys already RE'd) → m3u8 → playability.
import { gotScraping } from 'got-scraping';
import { createRequire } from 'node:module';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');
const { decryptMegaplayEnc } = require('/home/z/my-project/phoenix-analysis/src/nuvio/megaplay_decrypt.cjs');
import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const g = async (url, referer, ajax) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: {
      'User-Agent': UA,
      ...(referer ? { Referer: referer } : {}),
      ...(ajax ? { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json,text/plain,*/*' } : {}),
    },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  return { status: r.statusCode, body: String(r.body || '') };
};

const sid = 'aE9QYVNSN2ZaTUMrc2JTcm1QbFBQSm1DT0R5SVNNaUcxOTQ5dU5TNGZHaz0';
const embedUrl = `https://megaplay.su/embed.php?sid=${sid}`;
const r = await g(embedUrl, 'https://gogoanime.by/');
fs.writeFileSync('/tmp/mpsu_embed.html', r.body);
console.log('embed page:', r.status, r.body.length);

const dataId = r.body.match(/data-id=["'](\d+)["']/)?.[1];
console.log('data-id:', dataId || '(none)');
const mpHints = [...new Set([...r.body.matchAll(/["'](\/[^"']*(?:stream|sources|ajax|player)[^"']*)["']/gi)].map((m) => m[1]))];
console.log('api hints:', mpHints.slice(0, 10).join(' | '));
const ifr = [...new Set([...r.body.matchAll(/iframe[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]))];
console.log('iframes:', ifr.slice(0, 3).join(' | '));

if (dataId) {
  // try the family API on megaplay.su itself
  for (const api of [`https://megaplay.su/stream/getSourcesNew?id=${dataId}`, `https://megaplay.buzz/stream/getSourcesNew?id=${dataId}`]) {
    const a = await g(api, embedUrl, true);
    console.log(`\n${api} → ${a.status} len=${a.body.length}`);
    if (a.status !== 200) continue;
    try {
      const j = JSON.parse(a.body);
      const dec = j.enc ? decryptMegaplayEnc(j.enc) : null;
      const file = dec?.file || j?.sources?.file || '';
      console.log('  decrypted file:', file || '(none)');
      console.log('  raw tracks:', (j.tracks || []).length);
      if (file) {
        const m = await g(file, 'https://megaplay.buzz/');
        console.log(`  master fetch → ${m.status} ${m.body.slice(0, 60).replace(/\n/g, ' ')}`);
      }
    } catch (e) { console.log('  parse fail:', a.body.slice(0, 120)); }
  }
}
