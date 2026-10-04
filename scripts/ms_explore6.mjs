import { msGet } from './ms_client2.mjs';
import fs from 'fs';
const s = await msGet('/movie/superman');
console.log('detail:', s.status, 'len', s.body.length);
if (s.status === 200 && !s.body.includes('One moment')) {
  fs.writeFileSync('/tmp/ms_movie_superman.html', s.body);
  console.log('title:', (s.body.match(/<title>([^<]*)<\/title>/) || [])[1]?.trim().slice(0, 90));
}
