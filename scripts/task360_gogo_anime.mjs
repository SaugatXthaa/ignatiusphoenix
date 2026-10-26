// gogoanime anime-only probe: real anime IDs through the real chain.
const BASE = process.env.BASE || 'http://127.0.0.1:7161';
const TITLES = [
  ['series', 'tmdb:209867:1:1', 'FrierenS1E1'],
  ['series', 'tmdb:95479:1:1', 'JujutsuKaisenS1E1'],
  ['series', 'tmdb:111110:1:1', 'HanakoKunS1E1'],
];
for (const [type, id, label] of TITLES) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/debug/source/gogoanime?type=${type}&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(90000) });
    const d = await res.json();
    const streams = d.streams || d.cards || [];
    console.log(`  gogoanime ${label.padEnd(18)} count=${String(streams.length).padStart(3)} ${((Date.now() - t0) / 1000).toFixed(1)}s ${d.error ? `ERR=${String(d.error).slice(0, 100)}` : ''}`);
    for (const s of streams.slice(0, 2)) console.log(`     → ${s.name} | ${(s.title || '').slice(0, 50)} | ${(s.url || '').slice(0, 80)}`);
  } catch (e) { console.log(`  gogoanime ${label} FAIL ${String(e).slice(0, 80)}`); }
}
