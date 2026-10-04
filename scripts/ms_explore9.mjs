import { msGet } from './ms_client2.mjs';
import fs from 'fs';
for (const id of [19450, 19457, 22356]) {
  const r = await msGet(`/embed/${id}`, { headers: { accept: '*/*' } });
  console.log(`embed/${id}:`, r.status, 'len', r.body.length, r.body.includes('One moment') ? 'CHALLENGE' : '');
  if (r.status === 200 && !r.body.includes('One moment')) {
    fs.writeFileSync(`/tmp/ms_embed_${id}.html`, r.body);
    const t = (r.body.match(/<title>([^<]*)<\/title>/) || [])[1]?.trim();
    console.log('  title:', t?.slice(0, 70));
    // iframe / jwplayer / hls / source patterns
    for (const pat of ['iframe src', 'file:', 'source', '.m3u8', '.mp4', 'jwplayer', 'playerjs', 'window\\.location', 'eval(']) {
      const ms = [...r.body.matchAll(new RegExp('.{60}' + pat + '.{120}', 'gi'))].map(m => m[0].replace(/\s+/g, ' '));
      if (ms.length) { console.log(`  · ${pat} (${ms.length}):`); [...new Set(ms)].slice(0, 2).forEach(x => console.log('    ', x.slice(0, 170))); }
    }
  }
}
