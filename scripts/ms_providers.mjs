import { got } from 'got-scraping';
import fs from 'fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const providers = [
  ['abys', 'https://play.abyssplayer.com/6fqqdqrLZ'],
  ['smwh', 'https://hanerix.com/e/f5p7x1373btz'],
  ['upnshr', 'https://multishows.upns.ink/#cf5b8a'],
  ['strmp2', 'https://multishows.strp2p.com/#ast5lp'],
  ['flls', 'https://morencius.com/v/mkb853us6lcd'],
];
for (const [k, u] of providers) {
  try {
    const r = await got(u, { headers: { 'user-agent': UA, referer: 'https://pro.iqsmartgames.com/' }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 25000 }, followRedirect: true });
    console.log(`=== ${k}: ${r.statusCode} len=${r.body.length} finalUrl=${r.url?.slice(0, 70)}`);
    fs.writeFileSync(`/tmp/ms_prov_${k}.html`, r.body);
    for (const pat of ['\\.m3u8', '\\.mp4', 'iframe', 'sources', 'file', 'subtitle', 'download', 'player', 'eval', 'api']) {
      const ms = [...r.body.matchAll(new RegExp('.{60}' + pat + '.{110}', 'gi'))].map(m => m[0].replace(/\s+/g, ' '));
      if (ms.length) { console.log(`   · ${pat} (${ms.length}):`); [...new Set(ms)].slice(0, 2).forEach(x => console.log('     ', x.slice(0, 170))); }
    }
  } catch (e) { console.log(`=== ${k}: ERR ${e.message.slice(0, 80)}`); }
}
