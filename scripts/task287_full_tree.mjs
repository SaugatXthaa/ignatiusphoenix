// Task 287 — full tree validation through the local proxy:
// fresh resolve → card → master → child → 2 segments, checking real media bytes.
const BASE = 'http://localhost:7161';
const CASES = [
  ['movie', 'tmdb:27205', null],              // Inception
  ['movie', 'tmdb:693134', null],             // Dune Part Two
  ['movie', 'tmdb:872585', null],             // Oppenheimer
  ['series', 'tmdb:93439:1:1', null],         // Squid Game S1E1
];

async function fetchText(u) {
  const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'follow' });
  const b = await r.text();
  return { status: r.status, body: b };
}

for (const [type, id] of CASES) {
  console.log('\n================', type, id);
  const j = await (await fetch(`${BASE}/debug/source/atlantic?type=${type}&id=${id}&full=1`)).json();
  console.log('cards:', j.count);
  if (!j.count) { (j.logs || []).slice(-3).forEach(l => console.log('  ', l)); continue; }
  for (const card of j.results) {
    const local = card.url.replace('https://localhost:7161', 'http://localhost:7161');
    const m = await fetchText(local);
    if (!m.body.startsWith('#EXTM3U')) {
      console.log(`  [${card.meta?.title}] master status=${m.status} NOT-M3U8:`, m.body.slice(0, 60).replace(/\n/g, '|'));
      continue;
    }
    // first child (or flat segments)
    const lines = m.body.split('\n').map(l => l.trim());
    let child = '';
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
        for (let k = i + 1; k < lines.length; k++) if (lines[k] && !lines[k].startsWith('#')) { child = lines[k]; break; }
        break;
      }
    }
    const childUrl = child ? new URL(child, local).href : local; // flat = master itself
    const c = await fetchText(childUrl);
    if (!c.body.startsWith('#EXTM3U')) {
      console.log(`  [${card.meta?.title}] child status=${c.status} NOT-M3U8:`, c.body.slice(0, 60).replace(/\n/g, '|'));
      continue;
    }
    const segs = c.body.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
    const durs = [...c.body.matchAll(/#EXTINF:([\d.]+)/g)].map(x => parseFloat(x[1]));
    const seg0 = segs[0] ? new URL(segs[0], childUrl).href : '';
    // fetch first 2 segments, check magic
    let segInfo = '';
    for (const su of segs.slice(0, 2)) {
      const abs = new URL(su, childUrl).href;
      const r = await fetch(abs, { headers: { 'User-Agent': 'Mozilla/5.0', Range: 'bytes=0-2047' } });
      const buf = Buffer.from(await r.arrayBuffer());
      const isTs = buf[0] === 0x47 && buf[188] === 0x47;
      const magic = buf.subarray(4, 8).toString('latin1');
      const fmp4 = magic === 'ftyp' || magic === 'styp' || magic === 'moov';
      segInfo += `[${r.status} ${buf.length}b ${isTs ? 'TS' : fmp4 ? 'fMP4' : 'MAGIC:' + buf.subarray(0, 8).toString('hex')}] `;
    }
    console.log(`  [${card.meta?.title}] segs=${segs.length} dur=${durs.reduce((a, b) => a + b, 0).toFixed(0)}s ${segInfo}`);
    console.log('    seg0 host:', seg0 ? new URL(seg0).host : '-');
  }
}
