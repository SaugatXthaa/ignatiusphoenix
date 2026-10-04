import { got } from 'got-scraping';
import fs from 'fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ids = ['6fqpdqrLZ', 'Y_Zd0QwdT', 'S-Nyt8hz8', 'cL2aK2b-i'];
for (const id of ids) {
  for (const base of ['https://abyssplayer.com/', 'https://abyss.to/']) {
    try {
      const r = await got(base + id, { headers: { 'user-agent': UA, referer: 'https://multishows.top/' }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 25000 } });
      console.log(`=== ${base}${id}: ${r.statusCode} len=${r.body.length}`);
      if (r.statusCode === 200 && r.body.length > 500 && !r.body.includes('Video not found')) {
        fs.writeFileSync('/tmp/ms_abyss_' + id.replace(/[^a-zA-Z0-9]/g, '') + '.html', r.body);
        for (const pat of ['\\.m3u8', '\\.mp4', 'file', 'source', 'video', 'subtitle', 'download', 'api', 'stream_url', 'player']) {
          const ms = [...r.body.matchAll(new RegExp('.{60}' + pat + '.{110}', 'gi'))].map(m => m[0].replace(/\s+/g, ' '));
          if (ms.length) { console.log(`   · ${pat} (${ms.length}):`); [...new Set(ms)].slice(0, 2).forEach(x => console.log('     ', x.slice(0, 175))); }
        }
        break;
      }
    } catch (e) { console.log(`=== ${base}${id}: ERR ${e.message.slice(0, 70)}`); }
  }
}
