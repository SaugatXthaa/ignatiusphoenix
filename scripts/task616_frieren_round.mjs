// Task 616: owner-manifest Frieren round — count sources, walk a vivarium
// /proxy chain to segment bytes, walk a kadar card if present.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087';

async function round(tag) {
  const res = await fetch(`${BASE}/stremio/${UUID}/stream/series/tmdb:209867:1:1.json?_p=${Date.now()}-${tag}`, { signal: AbortSignal.timeout(75000) });
  const j = await res.json();
  const streams = j.streams || [];
  const bySrc = {};
  for (const s of streams) {
    const t = String(s.title || '');
    const mm = /Source ([A-Za-z0-9]+)/.exec(t);
    const label = (s.meta && (s.meta.sourceLabel || s.meta.sourceId)) || (mm ? mm[1].trim() : (t.split('\n')[0] || '?').slice(0, 12));
    bySrc[label] = (bySrc[label] || 0) + 1;
  }
  console.log(`R${tag}: total=${streams.length} sources=${Object.keys(bySrc).length}`);
  console.log('  ', Object.entries(bySrc).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' '));
  return streams;
}

async function walk(label, cardUrl) {
  const m = await fetch(cardUrl, { signal: AbortSignal.timeout(30000) });
  const mt = await m.text();
  if (!mt.includes('#EXTM3U')) { console.log(`${label}: master HTTP ${m.status} NOT-m3u8 head=${JSON.stringify(mt.slice(0, 80))}`); return; }
  const childUri = mt.split('\n').find(l => l.trim() && !l.startsWith('#'));
  console.log(`${label}: master 200 #EXTM3U (${mt.length}B)`);
  if (!childUri) return;
  const childUrl = new URL(childUri.trim(), cardUrl).href;
  const c = await fetch(childUrl, { signal: AbortSignal.timeout(30000) });
  const ct = await c.text();
  const segUri = ct.split('\n').reverse().find(l => l.trim() && !l.startsWith('#'));
  console.log(`${label}: child HTTP ${c.status} EXTM3U=${ct.includes('#EXTM3U')}`);
  if (!segUri) return;
  const segUrl = new URL(segUri.trim(), childUrl).href;
  const s = await fetch(segUrl, { signal: AbortSignal.timeout(30000) });
  const buf = Buffer.from(await s.arrayBuffer());
  const magic = buf[0] === 0x47 ? 'MPEGTS(0x47)' : buf.slice(4, 8).toString('latin1') === 'ftyp' ? 'MP4(ftyp)' : buf.slice(0, 4).toString('hex');
  console.log(`${label}: segment HTTP ${s.status} ${buf.length}B ${magic}  ← PLAYABLE TO BYTES`);
}

(async () => {
  let viva = null, kadar = null;
  for (let i = 1; i <= 3 && !(viva && kadar); i++) {
    const s = await round(i);
    viva = viva || s.find(x => /vivarium/i.test(String((x.meta && (x.meta.sourceId || x.meta.sourceLabel)) || '') + String(x.title || '')));
    kadar = kadar || s.find(x => /kadar/i.test(String((x.meta && (x.meta.sourceId || x.meta.sourceLabel)) || '') + String(x.title || '')));
  }
  if (viva && viva.url) await walk('vivarium', viva.url); else console.log('vivarium card absent after 3 rounds');
  if (kadar && kadar.url) await walk('kadar', kadar.url); else console.log('kadar card absent after 3 rounds');
})();
