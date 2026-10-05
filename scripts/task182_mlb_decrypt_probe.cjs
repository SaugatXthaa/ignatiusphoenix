// Task 182 (rebased) — decrypt the mlbdInlinePlayerData XOR-obfuscated manifest
const fs = require('fs');

function decodeMlbd(raw, seedHex, rounds) {
  let x = parseInt(seedHex, 16) >>> 0;
  for (let i = 0; i < rounds; i++) x = (Math.imul(x, 1103515245) + 12345) >>> 0;
  const buf = Buffer.from(raw, 'base64');
  const out = Buffer.alloc(buf.length);
  for (let i = 0; i < buf.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    out[i] = buf[i] ^ ((x >>> 16) & 255);
  }
  return out.toString('utf8');
}

const html = fs.readFileSync('/tmp/mlbd_page.html', 'utf8');
const m = html.match(/<script id="mlbdInlinePlayerData" type="application\/json"([^>]*)>([\s\S]*?)<\/script>/);
if (!m) { console.log('no match'); process.exit(1); }
const attrs = m[1];
const ds = (attrs.match(/data-s="([^"]+)"/) || [])[1];
const dr = (attrs.match(/data-r="([^"]+)"/) || [])[1];
const raw = m[2].trim();
console.log('data-s:', ds, 'data-r:', dr, 'cipher bytes:', raw.length);

const json = decodeMlbd(raw, ds, parseInt(dr || '0', 10));
const d = JSON.parse(json);
console.log('== DECRYPTED OK ==');
console.log('title:', d.title, '| content_type:', d.content_type);
console.log('episodes:', (d.episodes || []).length);
for (const ep of (d.episodes || [])) {
  console.log(' ep', ep.number, JSON.stringify(ep.label), 'season', ep.season, 'kind', ep.kind, 'sources:', (ep.sources || []).length);
  for (const s of (ep.sources || [])) {
    console.log('   -', String(s.name).slice(0, 95));
    console.log('     url:', String(s.url).slice(0, 80), '| quality:', s.quality, 'is_best:', s.is_best, 'audio:', JSON.stringify(s.audio_languages));
    if (s.external_subtitles) console.log('     subs:', s.external_subtitles.length);
  }
}
// Sanity: any leftover URLs in page (download buttons) — sizes map source
const sizes = [...html.matchAll(/Download\s*\[([^\]]+)\]/g)].map(x => x[1]);
console.log('\ndownload labels sample:', sizes.slice(0, 6));
