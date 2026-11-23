// Task 616: anigato ladder depth + hard-dub + subtitle referer law.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anigato.lol';
const H = { 'User-Agent': UA, Referer: BASE + '/' };

async function head(label, url, referer) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) }, signal: AbortSignal.timeout(20000) });
    const body = await res.text();
    console.log(`${label}: HTTP ${res.status} ct=${res.headers.get('content-type')} len=${body.length}`);
    const lines = body.split('\n').filter(l => l.includes('#EXT-X-STREAM-INF')).join('\n');
    console.log('   ladder:', lines.slice(0, 700) || body.slice(0, 150));
    return body;
  } catch (e) { console.log(`${label}: ERROR ${e.message}`); return ''; }
}

(async () => {
  const w = await (await fetch(`${BASE}/api/watch/171018/sub/1`, { headers: H, signal: AbortSignal.timeout(20000) })).json();
  for (const s of w.streams) {
    const url = s.url.startsWith('http') ? s.url : BASE + s.url;
    await head(`${s.serverName} (${s.name})`, url, BASE + '/');
  }
  // hard-dub attempt
  for (const kind of ['hard', 'raw', 'cc']) {
    try {
      const r = await fetch(`${BASE}/api/watch/171018/${kind}/1`, { headers: H, signal: AbortSignal.timeout(15000) });
      const j = await r.json().catch(() => null);
      console.log(`audio=${kind}: HTTP ${r.status} streams=${j && j.streams ? j.streams.length : 'n/a'}`);
    } catch (e) { console.log(`audio=${kind}: ERROR ${e.message}`); }
  }
  // subtitle with referer
  const sub = w.streams[1] && w.streams[1].subtitles && w.streams[1].subtitles[0];
  if (sub) {
    const res = await fetch(BASE + sub.url, { headers: H, signal: AbortSignal.timeout(20000) });
    const body = await res.text();
    console.log(`sub WITH referer (${sub.lang}): HTTP ${res.status} ct=${res.headers.get('content-type')} len=${body.length}`);
    console.log('   head:', JSON.stringify(body.slice(0, 180)));
  }
  // search API guesses
  for (const q of ['/api/search?q=dandadan', '/api/anime/171018', '/api/anime?id=171018']) {
    try {
      const r = await fetch(BASE + q, { headers: H, signal: AbortSignal.timeout(15000) });
      const t = await r.text();
      console.log(`GET ${q}: HTTP ${r.status} ${t.slice(0, 120).replace(/\n/g, ' ')}`);
    } catch (e) { console.log(`GET ${q}: ERROR ${e.message}`); }
  }
})();
