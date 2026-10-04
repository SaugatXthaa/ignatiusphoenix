import fs from 'fs';
const html = fs.readFileSync('/tmp/ms_embed_19450.html', 'utf8');
// Look for the key structures in embed page
for (const pat of ['iframe', '.m3u8', '.mp4', 'player', 'source', 'stream', 'link', 'http']) {
  const ms = [...html.matchAll(new RegExp('.{70}' + pat + '.{110}', 'gi'))].map(m => m[0].replace(/\s+/g, ' '));
  console.log(`=== ${pat} (${ms.length}) ===`);
  [...new Set(ms)].slice(0, 3).forEach(x => console.log('  ', x.slice(0, 175)));
}
