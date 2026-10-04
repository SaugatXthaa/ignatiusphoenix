import { msGet } from './ms_client3.mjs';
import fs from 'fs';
const r = await msGet('/movie/demon-slayer-kimetsu-no-yaiba-infinity-castle');
fs.writeFileSync('/tmp/ms_ic.html', r.body);
let t = r.body.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
console.log('status:', r.status, 'len:', r.body.length);
console.log('videos idx:', t.indexOf('"videos":['));
console.log('Upcoming:', t.includes('video will be added soon'));
// count wire components
console.log('watch-component:', t.includes('watch-component'));
const ifr = (t.match(/<iframe[^>]*src="([^"]+)"/) || [])[1];
console.log('iframe:', ifr);
// any other embed refs
const embeds = [...new Set([...t.matchAll(/embed\/(\d+)/g)].map(m => m[1]))];
console.log('embed ids:', embeds);
