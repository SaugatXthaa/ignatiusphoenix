import { msGet } from './ms_client.mjs';
import fs from 'fs';
// What does the 403 body say?
const s = await msGet('/search?q=inception');
console.log('search:', s.status, JSON.stringify(s.body.slice(0, 200)));
// detail page
const d = await msGet('/movie/superman');
console.log('detail:', d.status, 'len', d.body.length);
if (d.status === 200) {
  fs.writeFileSync('/tmp/ms_movie_superman.html', d.body);
  const t = d.body.match(/<title>([^<]*)<\/title>/);
  console.log('title:', t?.[1]?.trim());
} else console.log('body:', JSON.stringify(d.body.slice(0, 200)));
