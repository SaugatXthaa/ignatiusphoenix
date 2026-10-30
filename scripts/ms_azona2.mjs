import { got } from 'got-scraping';
import fs from 'fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const targets = [
  ['https://pro.iqsmartgames.com/embed/fkhwrm8', 'filesforever→iqsmart'],
  ['https://cloud.azonahub.biz/embed/vpixvtMJ08qm2FR5', 'azonahub→cloud'],
  ['https://cloud.azonahub.biz/embed/qRDDHlFCSiqV1ySW', 'azonahub→cloud2'],
];
for (const [u, label] of targets) {
  const r = await got(u, { headers: { 'user-agent': UA, referer: 'https://multishows.top/' }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 30000 } });
  console.log(`=== ${label}: ${r.statusCode} len=${r.body.length}`);
  fs.writeFileSync(`/tmp/ms_${label.replace(/[^a-z]/gi, '_')}.html`, r.body);
  const body = r.body;
  for (const pat of ['iframe', '\\.m3u8', '\\.mp4', 'file', 'source', 'download', 'player', 'token', 'api']) {
    const ms = [...body.matchAll(new RegExp('.{70}' + pat + '.{120}', 'gi'))].map(m => m[0].replace(/\s+/g, ' '));
    if (ms.length) { console.log(`  · ${pat} (${ms.length}):`); [...new Set(ms)].slice(0, 2).forEach(x => console.log('    ', x.slice(0, 180))); }
  }
}
