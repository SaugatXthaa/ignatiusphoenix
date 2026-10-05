#!/usr/bin/env node
/** Task 186d: poll-probe the StreamHG card (movix server rotation makes it intermittent). */
const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
let card = null;
for (let i = 0; i < 4 && !card; i++) {
  const dk = await (await fetch(`${BASE}/stream/movie/tt0468569.json`)).json();
  const streams = dk.streams || [];
  card = streams.find((s) => /streamhg/i.test(s.name || ''));
  console.log(`[poll ${i + 1}] streams=${streams.length} streamhg=${card ? 'YES' : 'no'}`);
  if (!card) await new Promise((r) => setTimeout(r, 6000));
}
if (!card) { console.log('NO STREAMHG CARD in 4 polls — upstream rotation window'); process.exit(1); }

console.log('name:', card.name);
console.log('url:', String(card.url).slice(0, 110));
const t0 = Date.now();
try {
  const res = await fetch(card.url, { headers: { Range: 'bytes=0-64' }, signal: AbortSignal.timeout(110000) });
  const txt = await res.text();
  console.log(`probe: status=${res.status} ct=${res.headers.get('content-type')} @${Date.now() - t0}ms`);
  console.log('body head:', JSON.stringify(txt.slice(0, 140)));
  console.log('VERDICT:', /#EXTM3U/.test(txt) ? 'PLAYABLE — HLS master playlist served through addon proxy (same-egress contract holds)' : 'NOT HLS — needs RE attention');
} catch (e) {
  console.log(`probe FAILED @${Date.now() - t0}ms:`, String(e?.message || e).slice(0, 80));
}
