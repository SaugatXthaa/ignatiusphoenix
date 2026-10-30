// Task 287 — trace a FRESH Atlantic card end-to-end through prod /proxy:
// master → child → first segment, capturing every URL + body fingerprint.
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const TITLE = process.argv[2] || '27205'; // tmdb id
const TYPE = process.argv[3] || 'movie';

const j = await (await fetch(`${PROD}/debug/source/atlantic?type=${TYPE}&id=tmdb:${TITLE}`)).json();
console.log('cards:', j.count);
if (!j.count) { console.log(j.logs?.join('\n')); process.exit(1); }

for (const card of j.results) {
  console.log('\n=== CARD:', card.meta?.title);
  console.log('url:', decodeURIComponent(card.url).slice(0, 220));
  // fetch through the proxy exactly like a player
  const r0 = await fetch(card.url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const master = await r0.text();
  console.log('--- master status', r0.status, 'ct:', r0.headers.get('content-type'), 'len:', master.length);
  console.log(master.split('\n').slice(0, 14).join('\n'));

  if (!master.startsWith('#EXTM3U')) continue;

  // find child playlists
  const lines = master.split('\n').map(l => l.trim());
  const childIdx = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
      let uri = '';
      for (let k = i + 1; k < lines.length; k++) if (lines[k] && !lines[k].startsWith('#')) { uri = lines[k]; break; }
      childIdx.push(uri);
    }
  }
  const childUrl = childIdx[0] || lines.find(l => l && !l.startsWith('#'));
  if (!childUrl) { console.log('(no child line)'); continue; }
  const abs = childUrl.startsWith('http') ? childUrl : new URL(childUrl, card.url).href;
  console.log('--- child:', abs.slice(0, 220));
  const r1 = await fetch(abs, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const child = await r1.text();
  console.log('child status', r1.status, 'ct:', r1.headers.get('content-type'), 'len:', child.length);
  const segs = child.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  console.log('child seg count:', segs.length);
  console.log('first 3 segs:', segs.slice(0, 3).join(' | ').slice(0, 400));
  const durs = [...child.matchAll(/#EXTINF:([\d.]+)/g)].map(m => parseFloat(m[1]));
  console.log('EXTINF count:', durs.length, 'first:', durs.slice(0, 4), 'sum:', durs.reduce((a, b) => a + b, 0).toFixed(1));
  // endlist?
  console.log('ENDLIST:', child.includes('#EXT-X-ENDLIST'), 'keys:', (child.match(/URI="([^"]+)"/g) || []).slice(0, 3));
  // fetch first segment bytes
  if (segs[0]) {
    const segAbs = segs[0].startsWith('http') ? segs[0] : new URL(segs[0], abs).href;
    console.log('--- seg0:', segAbs.slice(0, 220));
    const rs = await fetch(segAbs, { headers: { 'User-Agent': 'Mozilla/5.0', Range: 'bytes=0-4095' } });
    const buf = Buffer.from(await rs.arrayBuffer());
    console.log('seg status', rs.status, 'ct:', rs.headers.get('content-type'), 'bytes:', buf.length);
    console.log('magic:', buf.subarray(0, 16).toString('hex'), buf.subarray(0, 8).toString('latin1').replace(/[^\x20-\x7e]/g, '.'));
    console.log('ts-sync:', buf[0] === 0x47 && buf[188] === 0x47);
    // look for ASCII markers in the first 4KB (splash videos often have identifiable metadata)
    const ascii = buf.toString('latin1').replace(/[^\x20-\x7e]/g, ' ');
    console.log('ascii head:', ascii.slice(0, 200).replace(/\s+/g, ' '));
  }
}
