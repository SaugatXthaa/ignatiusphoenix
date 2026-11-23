// Task 616 production playability chain: cards → /proxy master → child → segment.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';

async function chain(label, debugSrc, type, id, waitMs) {
  let j = null;
  for (let attempt = 0; attempt < 2 && !j; attempt++) {
    const res = await fetch(`${BASE}/debug/source/${debugSrc}?type=${type}&id=${id}&wait=${waitMs}`, { signal: AbortSignal.timeout(waitMs + 25000) });
    const text = await res.text();
    try { j = JSON.parse(text); } catch { console.log(`  (attempt ${attempt + 1}: non-JSON ${res.status}, retrying)`); await new Promise(r => setTimeout(r, 3000)); }
  }
  if (!j) { console.log(`${label}: debug endpoint failed both attempts`); return; }
  const cards = (j.results || []).filter(c => c.url && c.url.includes('/proxy'));
  console.log(`${label}: ${cards.length} /proxy cards (of ${j.count})`);
  if (!cards.length) return;
  const card = cards[0];
  const m = await fetch(card.url, { signal: AbortSignal.timeout(25000) });
  const mt = await m.text();
  const okMaster = mt.includes('#EXTM3U');
  const childUri = mt.split('\n').find(l => l.trim() && !l.startsWith('#'));
  console.log(`  master: HTTP ${m.status} EXTM3U=${okMaster} len=${mt.length}`);
  if (!childUri) return;
  const childUrl = new URL(childUri.trim(), card.url).href;
  const c = await fetch(childUrl, { signal: AbortSignal.timeout(25000) });
  const ct = await c.text();
  const segUri = ct.split('\n').reverse().find(l => l.trim() && !l.startsWith('#'));
  console.log(`  child: HTTP ${c.status} EXTM3U=${ct.includes('#EXTM3U')} len=${ct.length}`);
  if (!segUri) return;
  const segUrl = new URL(segUri.trim(), childUrl).href;
  const s = await fetch(segUrl, { signal: AbortSignal.timeout(25000) });
  const buf = Buffer.from(await s.arrayBuffer());
  console.log(`  segment: HTTP ${s.status} ${buf.length}B magic=${buf.length ? buf.subarray(0, 2).toString('hex') : '∅'} ${buf[0] === 0x47 ? '(mpegts)' : buf.slice(4, 8).toString('latin1') === 'ftyp' ? '(mp4)' : ''}`);
}

(async () => {
  await chain('VIVARIUM movie', 'vivarium', 'movie', 'tt0113243', 15000);
  await chain('KADAR series', 'kadar', 'series', 'tmdb:209867:1:1', 20000);
})();
