import { got } from 'got-scraping';
import { getCookie } from './ms_client.mjs';
import fs from 'fs';
const ck = await getCookie();
const ckVal = ck;
const res = await got('https://multishows.top/movie/superman', {
  headers: { cookie: `wssplashchk=${ckVal}` },
  throwHttpErrors: false, timeout: { request: 30000 }, https: { rejectUnauthorized: false },
});
console.log('status:', res.statusCode, 'len:', res.body.length);
if (res.statusCode === 200) {
  fs.writeFileSync('/tmp/ms_movie_superman.html', res.body);
  console.log('title:', (res.body.match(/<title>([^<]*)<\/title>/) || [])[1]?.trim().slice(0, 80));
  // server hints
  for (const pat of ['iframe', 'server', 'player', 'embed', 'tmdb', 'api/']) {
    const ms = [...res.body.matchAll(new RegExp('.{50}' + pat + '.{100}', 'gi'))].map(m => m[0].replace(/\s+/g, ' ')).slice(0, 2);
    ms.forEach(x => console.log('·', x.slice(0, 150)));
  }
} else console.log(res.body.slice(0, 200));
