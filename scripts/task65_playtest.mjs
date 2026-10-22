// Task 65: playability spot-checks on fresh production cards
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function getCard(sourceId, type, id) {
  const r = await fetch(`${BASE}/debug/source/${sourceId}?type=${type}&id=${id}&full=1`, { headers: { 'x-request-id': 't65-play' }, signal: AbortSignal.timeout(75000) });
  const j = await r.json();
  return (j.results || [])[0] || null;
}

(async () => {
  // 1. movielinkbd series (GoT S1E1) — direct CDN, native Range
  const mlb = await getCard('movielinkbd', 'series', 'tmdb:1399:1:1');
  if (mlb?.url) {
    const r = await fetch(mlb.url, { headers: { Range: 'bytes=0-1023', 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
    console.log('[movielinkbd]', r.status, r.headers.get('content-type'), (r.headers.get('content-range') || '').slice(0, 30), (await r.arrayBuffer()).byteLength + 'B');
  }

  // 2. movieshunt lh3 card — verify /range-proxy 302-to-direct wrap
  const msh = await getCard('movieshuntv2', 'series', 'tmdb:95479:1:1');
  if (msh?.url) {
    console.log('[movieshunt] card url:', String(msh.url).slice(0, 90));
    if (String(msh.url).includes('/range-proxy')) {
      const inner = new URL(msh.url, BASE).searchParams.get('url');
      console.log('[movieshunt] inner is lh3 googleusercontent:', /lh3\.googleusercontent\.com/.test(inner || ''));
    }
  }

  // 3. framextv HLS — master playlist through the card's headers
  const fx = await getCard('framextv', 'movie', 'tmdb:27205');
  if (fx?.url) {
    const r = await fetch(fx.url, { headers: { 'user-agent': UA, ...(fx.requestHeaders || {}) }, signal: AbortSignal.timeout(20000) });
    const body = await r.text();
    console.log('[framextv]', r.status, body.startsWith('#EXTM3U') ? 'M3U8-OK' : body.slice(0, 60), '| variants:', (body.match(/EXT-X-STREAM-INF/g) || []).length);
  }

  // 4. hindmoviez worker MKV — direct Range (device path)
  const hmz = await getCard('hindmoviez', 'movie', 'tmdb:27205');
  if (hmz?.url) {
    const r = await fetch(hmz.url, { headers: { Range: 'bytes=0-1023', 'user-agent': UA }, signal: AbortSignal.timeout(25000) });
    console.log('[hindmoviez]', r.status, r.headers.get('content-type'), (r.headers.get('content-range') || '').slice(0, 30));
  }
})().catch(e => console.error('ERR', String(e).slice(0, 120)));
