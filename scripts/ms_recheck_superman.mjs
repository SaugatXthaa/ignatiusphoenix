import { msGet } from './ms_client3.mjs';
import fs from 'fs';
const r = await msGet('/movie/superman');
console.log('superman:', r.status, 'len', r.body.length);
fs.writeFileSync('/tmp/ms_superman2.html', r.body);
let t = r.body.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
const vi = t.indexOf('"videos":[');
console.log('videos idx:', vi);
if (vi >= 0) console.log(t.slice(vi, vi + 700));
// check Upcoming marker
console.log('Upcoming marker:', t.includes('video will be added soon'));
// check for stream-iframe
const ifr = (t.match(/<iframe[^>]*src="([^"]+)"/) || [])[1];
console.log('iframe:', ifr);
