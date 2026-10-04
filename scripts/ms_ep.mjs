import { msGet } from './ms_client3.mjs';
import fs from 'fs';
const r = await msGet('/episode/frieren-beyond-journey-s-end/1-1');
console.log('episode page:', r.status, 'len', r.body.length);
if (r.status === 200 && r.body.length > 20000) {
  fs.writeFileSync('/tmp/ms_ep11.html', r.body);
  console.log('title:', (r.body.match(/<title>([^<]*)<\/title>/) || [])[1]?.trim().slice(0, 80));
  // servers in videos JSON
  let t = r.body.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
  const vi = t.indexOf('"videos":[');
  if (vi >= 0) {
    let depth = 0, end = -1;
    for (let i = vi + 9; i < t.length; i++) {
      if (t[i] === '[') depth++; else if (t[i] === ']') { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    const rawJ = t.slice(vi + 9, end);
    try {
      const parsed = JSON.parse(rawJ.replace(/,\{"s":"arr"\}/g, '').replace(/,\{"s":"arr"\}/g, ''));
      console.log('videos groups:', parsed.length);
      parsed.forEach((g, gi) => {
        console.log(`group ${gi}:`);
        (Array.isArray(g) ? g : []).forEach((sv, si) => console.log(`  [${si}]`, JSON.stringify(sv).slice(0, 160)));
      });
    } catch (e) { console.log('parse err:', e.message); console.log(rawJ.slice(0, 600)); }
  } else console.log('no videos key');
  // iframe default
  const ifr = (r.body.match(/<iframe[^>]*src="([^"]+)"/) || [])[1];
  console.log('default iframe:', ifr);
}
