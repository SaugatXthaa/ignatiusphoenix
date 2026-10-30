import { msGet } from './ms_client2.mjs';
import { got } from 'got-scraping';
import fs from 'fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
for (const id of [19457, 22356]) {
  const r = await msGet(`/embed/${id}`, { headers: { accept: '*/*' } });
  const m = (r.body.match(/iframe[^>]*src="([^"]+)"/) || [])[1];
  console.log(`embed/${id}:`, r.status, 'inner iframe:', m || 'NONE', r.status === 200 ? '' : r.body.slice(0, 80));
}
// gdmirrorbot player page
const g = await got('https://gdmirrorbot.nl/embed/lqlizx0', { headers: { 'user-agent': UA, referer: 'https://multishows.top/' }, throwHttpErrors: false, timeout: { request: 30000 }, https: { rejectUnauthorized: false } });
console.log('gdmirrorbot:', g.statusCode, 'len', g.body.length);
fs.writeFileSync('/tmp/ms_gdm.html', g.body);
for (const pat of ['iframe', 'server', 'file', 'm3u8', 'mp4', 'api', 'source']) {
  const ms = [...g.body.matchAll(new RegExp('.{60}' + pat + '.{110}', 'gi'))].map(m => m[0].replace(/\s+/g, ' '));
  console.log(`=== ${pat} (${ms.length}) ===`);
  [...new Set(ms)].slice(0, 3).forEach(x => console.log('  ', x.slice(0, 165)));
}
