// Task 616: anigato.lol integration measurements (observation only).
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anigato.lol';

async function show(label, url, headers) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
    const body = await res.text();
    console.log(`${label}: HTTP ${res.status} ${res.headers.get('content-type') || ''} len=${body.length}`);
    console.log('   head:', JSON.stringify(body.slice(0, 200)));
    return body;
  } catch (e) { console.log(`${label}: ERROR ${e.message}`); return ''; }
}

(async () => {
  const w = await (await fetch(`${BASE}/api/watch/171018/sub/1`, { headers: { 'User-Agent': UA, Referer: BASE + '/' }, signal: AbortSignal.timeout(20000) })).json();
  console.log('streams:', w.streams.length, 'partial:', w.partial, 'mainPending:', w.mainPending, 'loadingMore:', w.loadingMore);
  for (const s of w.streams) console.log('  -', s.serverName, '|', s.name, '|', s.quality, '|', (s.url || '').slice(0, 80), '| subs:', (s.subtitles || []).length, '| langs:', (s.subtitles || []).map(x => x.lang).join(','));
  console.log('other keys:', Object.keys(w));

  const s0 = w.streams[0];
  // a) master without Referer
  await show('master NO-referer', s0.url, { 'User-Agent': UA });
  // b) master WITH Referer
  await show('master WITH referer', s0.url, { 'User-Agent': UA, Referer: BASE + '/' });
  // c) master with kadar referer
  await show('master kadar referer', s0.url, { 'User-Agent': UA, Referer: 'https://kadar.lol/' });
  // d) subtitle headerless
  const sub = s0.subtitles && s0.subtitles[0];
  if (sub) await show('sub headerless', BASE + sub.url, { 'User-Agent': UA });
  // e) second watch call — do tokens rotate / list grow?
  const w2 = await (await fetch(`${BASE}/api/watch/171018/sub/1`, { headers: { 'User-Agent': UA, Referer: BASE + '/' }, signal: AbortSignal.timeout(20000) })).json();
  console.log('second call streams:', w2.streams.length, 'partial:', w2.partial, 'first url same?', w2.streams[0].url === w.streams[0].url);
})();
