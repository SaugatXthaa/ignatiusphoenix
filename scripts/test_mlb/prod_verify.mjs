// Production verification for Task 58 v2 (movielinkbd on ignatiusphoenix-r82q.onrender.com)
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';

async function jget(url, timeout = 90000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  return r.json();
}

const cases = [
  ['movie', 'tmdb:1065834', 'Kattalan (4K anchor)'],
  ['movie', 'tmdb:1477317', 'Your Fault London (multi-edition)'],
  ['series', 'tt10919420:2:1', 'Squid Game S2E1 (kdrama)'],
  ['series', 'tmdb:86031:4:1', 'Dr Stone S4E1 (anime multi-audio)'],
  ['series', 'tmdb:220074:2:1', 'Flex X Cop S2E1 (kdrama)'],
  ['series', 'tmdb:240411:1:1', 'Dandadan E1 (anime + site subs)'],
];

const results = [];
for (const [type, id, label] of cases) {
  try {
    const d = await jget(`${BASE}/debug/source/movielinkbd?type=${type}&id=${encodeURIComponent(id)}`);
    const rs = d.get?.() ?? d.results ?? [];
    const resultsArr = d.results || [];
    const heights = resultsArr.map(s => s.meta?.height).filter(Boolean);
    const hosts = [...new Set(resultsArr.map(s => (s.url || '').split('/')[2]))];
    const subCount = resultsArr.reduce((a, s) => a + ((s.meta?.subtitles || []).length), 0);
    console.log(`${label.padEnd(36)} count=${String(d.count).padEnd(3)} ${d.durationMs}ms heights=[${heights}] hosts=[${hosts}] siteSubs=${subCount}`);
    results.push({ type, id, label, count: d.count, first: resultsArr[0] });
  } catch (e) {
    console.log(`${label.padEnd(36)} ERROR ${e.message.slice(0, 60)}`);
  }
}

// Cross-IP playability: resolve on PRODUCTION, fetch file URL from THIS sandbox
console.log('\n--- cross-IP playability (production-resolved URL fetched from sandbox) ---');
for (const r of results.filter(x => x.first)) {
  const url = r.first.url;
  if (!url) continue;
  try {
    const h = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', Range: 'bytes=100000000-100000063' }, signal: AbortSignal.timeout(30000) });
    const buf = await h.arrayBuffer();
    const magic = Buffer.from(buf.slice(0, 4)).toString('hex');
    console.log(`${r.label.padEnd(36)} HTTP ${h.status} ct=${(h.headers.get('content-type') || '').split(';')[0]} len=${buf.byteLength} magic=${magic} range=${h.headers.get('content-range') ? 'yes' : 'no'}`);
  } catch (e) {
    console.log(`${r.label.padEnd(36)} FETCH FAIL ${e.message.slice(0, 50)}`);
  }
}
