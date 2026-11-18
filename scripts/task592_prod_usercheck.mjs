#!/usr/bin/env node
// Task 592 — production user-level verification: debug(full=1) → card → proxy
// master → child → segment bytes, twice for stability.
(async () => {
  const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
  for (let i = 1; i <= 2; i++) {
    const r = await fetch(BASE + '/debug/source/atlantic?type=movie&id=tmdb:693134&wait=14000&full=1', { signal: AbortSignal.timeout(60000) });
    const d = await r.json();
    const card = (d.results || [])[0];
    if (!card) { console.log(`run #${i}: NO CARD`); continue; }
    const m = await fetch(card.url, { signal: AbortSignal.timeout(30000) });
    const mt = await m.text();
    const masterOk = m.status === 200 && mt.startsWith('#EXTM3U');
    let segInfo = '';
    if (masterOk) {
      const childUri = mt.split('\n').filter(l => l.trim() && !l.trim().startsWith('#'))[0].trim();
      const c = await fetch(childUri, { signal: AbortSignal.timeout(30000) });
      const ct = await c.text();
      const segUri = ct.split('\n').filter(l => l.trim() && !l.trim().startsWith('#')).find(l => !l.includes('m3u8'));
      const s = await fetch(segUri, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(30000) });
      const sb = Buffer.from(await s.arrayBuffer());
      const magic = sb.length >= 8 ? sb.subarray(4, 8).toString('latin1') : '-';
      segInfo = ` | child=${c.status} segs=${(ct.match(/#EXTINF/g) || []).length} | seg=${s.status} magic=${JSON.stringify(magic)}`;
    }
    console.log(`run #${i}: master=${m.status} hls=${masterOk}${segInfo} | ${((card.meta || {}).title || '').slice(0, 55)}`);
  }
})().catch(e => console.log('ERR', e.message));
