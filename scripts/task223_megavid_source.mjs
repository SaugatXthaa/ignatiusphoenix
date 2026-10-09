// Task 223 B2i — megavid source endpoint.
import { gotScraping } from 'got-scraping';
import { createRequire } from 'node:module';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');
const { decryptMegaplayEnc } = require('/home/z/my-project/phoenix-analysis/src/nuvio/megaplay_decrypt.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, headers) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, Accept: '*/*', ...(headers || {}) },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  return { status: r.statusCode, body: String(r.body || '') };
};

const hdrs = {
  Referer: 'https://megavid.buzz/mal/21/1/sub',
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Site': 'same-origin',
  'Sec-Fetch-Mode': 'cors',
  'X-Requested-With': 'XMLHttpRequest',
};

const r = await g('https://megavid.buzz/mal/21/1/sub/source', hdrs);
console.log('source endpoint →', r.status, 'len', r.body.length);
console.log('head:', r.body.slice(0, 400).replace(/\s+/g, ' '));

// try shapes: {enc}, {sources:{file}}, plain url, etc.
if (r.status === 200) {
  try {
    const j = JSON.parse(r.body);
    const dec = j.enc ? decryptMegaplayEnc(j.enc) : null;
    const file = dec?.file || j?.sources?.file || j?.file || j?.url || j?.source || null;
    console.log('json keys:', Object.keys(j).join(','));
    console.log('resolved file:', file || '(none)');
    if (file) {
      const m = await g(file, { Referer: 'https://megavid.buzz/' });
      console.log(`master → ${m.status} ${m.body.slice(0, 80).replace(/\n/g, ' ')}`);
      const segRel = m.body.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
      if (segRel) {
        const segUrl = new URL(segRel, file).href;
        const s = await g(segUrl, { Referer: 'https://megavid.buzz/' });
        console.log(`segment ${segUrl.slice(0, 70)} → ${s.status} bytes=${String(s.body).length}`);
      }
    }
  } catch { console.log('non-JSON body'); }
}
