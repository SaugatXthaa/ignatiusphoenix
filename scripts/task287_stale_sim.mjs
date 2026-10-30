// Task 287 — stale-payload play-time simulation:
// fresh card → wait 70s (past stash TTL 55s + payload rotation) → fetch card
// through /proxy → observe: 403? 200-with-splash-tree? 302-self-heal?
const BASE = process.argv[2] || 'http://localhost:7161';
const TMDB = process.argv[3] || '693134';

(async () => {
  const j = await (await fetch(`${BASE}/debug/source/atlantic?type=movie&id=tmdb:${TMDB}&full=1`)).json();
  console.log('cards:', j.count);
  if (!j.count) { (j.logs || []).slice(-3).forEach(l => console.log(l)); process.exit(1); }
  const card = j.results.find(c => /Aphrodite/.test(c.meta?.title)) || j.results[0];
  const local = card.url.replace('https://localhost:7161', 'http://localhost:7161');
  console.log('card:', card.meta?.title, `url(${local.length})`);

  // t=0: immediate fetch (stash hit expected)
  let r = await fetch(local, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'manual' });
  let b = await r.text();
  console.log(`t=0s: status=${r.status} loc=${(r.headers.get('location') || '').slice(0, 70)} len=${b.length} m3u8=${b.startsWith('#EXTM3U')}`);

  console.log('waiting 70s for stash expiry + payload decay...');
  await new Promise(res => setTimeout(res, 70000));

  // t=70: stale fetch — redirect:manual to SEE the 302 (player follows it)
  r = await fetch(local, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'manual' });
  b = await r.text();
  const loc = r.headers.get('location') || '';
  console.log(`t=70s: status=${r.status} loc=${loc.slice(0, 90)} len=${b.length} body=${b.slice(0, 50).replace(/\n/g, '|')}`);

  if (r.status === 200 && b.startsWith('#EXTM3U')) {
    // inspect the served tree — where do its children/segments point?
    const lines = b.split('\n').map(l => l.trim());
    let child = '';
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
        for (let k = i + 1; k < lines.length; k++) if (lines[k] && !lines[k].startsWith('#')) { child = lines[k]; break; }
        break;
      }
    }
    if (child) {
      const childAbs = new URL(child, local).href;
      console.log('  child:', childAbs.slice(0, 110));
      const cr = await fetch(childAbs, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      const cb = await cr.text();
      const segs = cb.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
      const durs = [...cb.matchAll(/#EXTINF:([\d.]+)/g)].map(x => parseFloat(x[1]));
      console.log(`  child status=${cr.status} segs=${segs.length} dur=${durs.reduce((a, x) => a + x, 0).toFixed(0)}s`);
      console.log('  seg0:', (segs[0] || '').slice(0, 110));
      console.log('  SPLASH-MARKER (atlantic.st ref):', /atlantic\.st\//.test(cb), '| /edge-/:', /\/edge-[0-9a-f]{4,}\//.test(cb), '| /test-video/:', /test-video/.test(cb));
    } else {
      console.log('  flat/master lines:', lines.filter(l => l && !l.startsWith('#')).slice(0, 2).join(' | ').slice(0, 150));
      console.log('  SPLASH-MARKER:', /atlantic\.st\//.test(b), '| /edge-/:', /\/edge-[0-9a-f]{4,}\//.test(b));
    }
  } else if (loc) {
    // follow the self-heal redirect like a player would
    const t = Date.now();
    const r2 = await fetch(loc, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'follow' });
    const b2 = await r2.text();
    console.log(`  followed: status=${r2.status} ms=${Date.now() - t} m3u8=${b2.startsWith('#EXTM3U')} len=${b2.length}`);
    console.log('  head:', b2.slice(0, 70).replace(/\n/g, '|'));
  }
})();
