// FINAL production verification: real /stream path, full URLs, playability
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

const cases = [
  ['movie', 'tmdb:1065834', 'Kattalan 4K (movie)'],
  ['series', 'tt10919420:2:1', 'Squid Game S2E1 (kdrama)'],
  ['series', 'tmdb:86031:4:1', 'Dr Stone S4E1 (anime sub+dub)'],
  ['series', 'tmdb:240411:1:1', 'Dandadan E1 (anime+site subs)'],
];

for (const [type, id, label] of cases) {
  try {
    const d = await (await fetch(`${BASE}/stream/${type}/${id}.json`, { signal: AbortSignal.timeout(120000) })).json();
    const mlb = (d.streams || []).filter(s => (s.url || '').includes('dramalinkbd'));
    console.log(`\n=== ${label}: ${mlb.length} MovieLinkBD card(s) (total ${(d.streams || []).length}) ===`);
    for (const s of mlb) {
      const name = s.name || '';
      const url = s.url;
      const subs = (s.subtitles || []);
      let verdict = 'skip';
      try {
        const r = await fetch(url, { headers: { 'User-Agent': SHORT_UA, Range: 'bytes=0-63' }, signal: AbortSignal.timeout(25000) });
        try { await r.body.cancel(); } catch {}
        const ct = (r.headers.get('content-type') || '').split(';')[0];
        verdict = `HTTP ${r.status} ${ct} ${r.headers.get('content-range') ? 'range-ok' : ''}`;
      } catch (e) { verdict = 'PROBE-FAIL ' + e.message.slice(0, 30); }
      console.log(`  ${name}`);
      console.log(`    play: ${verdict} | subs: ${subs.length} tracks | len: ${url.length}`);
    }
  } catch (e) {
    console.log(`\n=== ${label}: STREAM FAIL ${e.message.slice(0, 60)} ===`);
  }
  await new Promise(r => setTimeout(r, 12000));
}
