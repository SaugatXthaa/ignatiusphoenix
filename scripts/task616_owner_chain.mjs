// Task 616: walk /proxy chains from the OWNER's manifest cards to bytes.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087';

async function walk(label, cardUrl) {
  try {
    const m = await fetch(cardUrl, { signal: AbortSignal.timeout(30000) });
    const mt = await m.text();
    if (!mt.includes('#EXTM3U')) { console.log(`${label}: master HTTP ${m.status} NOT-m3u8 (${mt.slice(0, 60)})`); return false; }
    const childUri = mt.split('\n').find(l => l.trim() && !l.startsWith('#'));
    console.log(`${label}: master 200 #EXTM3U (${mt.length}B)`);
    if (!childUri) return false;
    const childUrl = new URL(childUri.trim(), cardUrl).href;
    const c = await fetch(childUrl, { signal: AbortSignal.timeout(30000) });
    const ct = await c.text();
    if (!ct.includes('#EXTM3U')) { console.log(`${label}: child HTTP ${c.status} NOT-m3u8`); return false; }
    const segUri = ct.split('\n').reverse().find(l => l.trim() && !l.startsWith('#'));
    console.log(`${label}: child 200 #EXTM3U (${ct.length}B)`);
    if (!segUri) return false;
    const segUrl = new URL(segUri.trim(), childUrl).href;
    const s = await fetch(segUrl, { signal: AbortSignal.timeout(30000) });
    const buf = Buffer.from(await s.arrayBuffer());
    const magic = buf[0] === 0x47 ? 'MPEGTS(0x47)' : buf.slice(4, 8).toString('latin1') === 'ftyp' ? 'MP4(ftyp)' : buf.slice(0, 2).toString('hex');
    const ok = s.status === 200 && buf.length > 10000;
    console.log(`${label}: segment HTTP ${s.status} ${buf.length}B ${magic} ${ok ? '← PLAYABLE TO BYTES' : '(small/failed)'}`);
    return ok;
  } catch (e) { console.log(`${label}: ERROR ${e.message}`); return false; }
}

(async () => {
  const res = await fetch(`${BASE}/stremio/${UUID}/stream/series/tmdb:209867:1:1.json?_p=${Date.now()}`, { signal: AbortSignal.timeout(75000) });
  const j = await res.json();
  const streams = j.streams || [];
  const viva = streams.filter(x => /ivarium/i.test(JSON.stringify(x)));
  const kad = streams.filter(x => /Kadar/i.test(String(x.title || '')));
  if (viva[0]) await walk('VIVARIUM', viva[0].url); else console.log('no vivarium card this round');
  if (viva[1]) await walk('VIVARIUM-2', viva[1].url);
  const kad1 = kad.find(x => /Server 1|bcdn/i.test(String(x.title || '')));
  if (kad1) await walk('KADAR-bcdn', kad1.url); else if (kad[0]) await walk('KADAR', kad[0].url); else console.log('no kadar card this round');
})();
