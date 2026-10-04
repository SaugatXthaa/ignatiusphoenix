import { msGet } from './ms_client3.mjs';
import fs from 'fs';
const r = await msGet('/tv-show/frieren-beyond-journey-s-end');
console.log('show page:', r.status, 'len', r.body.length);
if (r.status === 200 && r.body.length > 30000) {
  fs.writeFileSync('/tmp/ms_frieren.html', r.body);
  console.log('title:', (r.body.match(/<title>([^<]*)<\/title>/) || [])[1]?.trim().slice(0, 80));
  // episodes / seasons structure
  for (const pat of ['episode', 'season', 'videos', 'server', 'ep \\d+']) {
    const ms = [...r.body.matchAll(new RegExp('.{70}' + pat + '.{120}', 'gi'))].map(m => m[0].replace(/\s+/g, ' '));
    console.log(`=== ${pat} (${ms.length}) ===`);
    [...new Set(ms)].slice(0, 3).forEach(x => console.log('  ', x.slice(0, 185)));
  }
}
