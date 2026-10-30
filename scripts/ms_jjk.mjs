import { msGet } from './ms_client3.mjs';
import fs from 'fs';
const r = await msGet('/episode/jujutsu-kaisen/1-1');
fs.writeFileSync('/tmp/ms_jjk.html', r.body);
let t = r.body.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
console.log('len:', r.body.length);
const vi = t.indexOf('"videos":[');
console.log(vi >= 0 ? t.slice(vi, vi + 500) : 'NO VIDEOS KEY');
const ifr = (t.match(/<iframe[^>]*src="([^"]*)"/) || [])[1];
console.log('iframe:', ifr);
console.log('Upcoming:', t.includes('Upcoming'));
console.log('embed ids:', [...new Set([...t.matchAll(/embed\/(\d+)/g)].map(m => m[1]))]);
// maybe servers under episode component with different key
for (const k of ['"servers"', '"streamServers"', '"sources"', '"episodeServers"']) {
  const i = t.indexOf(k);
  if (i >= 0) console.log('KEY', k, ':', t.slice(i, i + 300));
}
