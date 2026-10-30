// Task 223 B2f — megavid.buzz anatomy + corrected frieren chain.
import { gotScraping } from 'got-scraping';
import { createRequire } from 'node:module';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');
const { decryptMegaplayEnc } = require('/home/z/my-project/phoenix-analysis/src/nuvio/megaplay_decrypt.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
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
const decodeEntities = (s) => s.replace(/&amp;/g, '&').replace(/&#0?38;/g, '&');

// ── 1. megavid.buzz/mal/21/1/sub — what is this page? ───────────────────────
console.log('=== megavid.buzz/mal/21/1/sub ===');
const mv = await g('https://megavid.buzz/mal/21/1/sub', 'https://gogoanime.by/');
console.log(`→ ${mv.status} len=${mv.body.length}`);
const mvDataId = mv.body.match(/data-id=["'](\d+)["']/)?.[1];
console.log('data-id:', mvDataId || '(none)');
const mvFile = mv.body.match(/file:\s*["']([^"']+)["']/)?.[1];
console.log('jwplayer file:', mvFile || '(none)');
const mvIfr = [...new Set([...mv.body.matchAll(/iframe[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]))];
console.log('iframes:', mvIfr.slice(0, 3).join(' | ') || '(none)');
console.log('head:', mv.body.replace(/\s+/g, ' ').slice(0, 300));

if (mvDataId) {
  for (const api of ['https://megavid.buzz/stream/getSourcesNew?id=', 'https://megavid.buzz/getSourcesNew?id=', 'https://megaplay.buzz/stream/getSourcesNew?id=']) {
    const a = await g(`${api}${mvDataId}`, 'https://megavid.buzz/mal/21/1/sub', true);
    console.log(`  ${api.slice(0, 45)} → ${a.status} len=${a.body.length}`);
    if (a.status === 200 && a.body.includes('enc')) {
      const j = JSON.parse(a.body);
      const dec = j.enc ? decryptMegaplayEnc(j.enc) : null;
      console.log('   decrypted file:', dec?.file || '(none)');
      if (dec?.file) {
        const m = await g(dec.file, 'https://megavid.buzz/');
        console.log(`   master → ${m.status} ${m.body.slice(0, 50).replace(/\n/g, ' ')}`);
      }
      break;
    }
  }
}

// ── 2. corrected frieren episode URL (derived prefix) ───────────────────────
console.log('\n=== frieren constructed with derived prefix ===');
for (const u of ['https://gogoanime.by/sousou-no-frieren-episode-1-english-subbed/']) {
  const r = await g(u);
  console.log(`${u.slice(29)} → ${r.status} real=${r.body.includes('player-type-link')}`);
}
