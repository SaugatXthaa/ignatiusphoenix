// Task 162d: definitive per-source E2E counts via _src field, multi-title
const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const TITLES = {
  movie: [
    ['tt1375666', 'Inception'],
    ['tt0111161', 'Shawshank'],
    ['tt0468569', 'DarkKnight'],
    ['tt0133093', 'Matrix'],
  ],
};
const TARGETS = ['framextv', 'verhdlink', 'movielinkbd'];

function srcOf(s) { return s._src || s.sourceIdentifier || '?'; }

for (const [id, name] of TITLES.movie) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${PROD}/stream/movie/${id}.json`, { signal: AbortSignal.timeout(115000) });
    const j = await r.json().catch(() => null);
    const streams = j?.streams || [];
    const counts = {};
    for (const s of streams) {
      const k = srcOf(s);
      counts[k] = (counts[k] || 0) + 1;
    }
    const targetLine = TARGETS.map(t => `${t}=${counts[t] || 0}`).join(' ');
    console.log(`${name} (${id}): HTTP ${r.status} total=${streams.length} ${((Date.now()-t0)/1000).toFixed(0)}s | ${targetLine}`);
    // sample one stream per target source
    for (const t of TARGETS) {
      const s = streams.find(x => srcOf(x) === t);
      if (s) console.log(`   [${t}] ${(s.title || s.name || '').replace(/\n/g, ' · ').slice(0, 120)}`);
    }
  } catch (e) {
    console.log(`${name} (${id}): ERROR ${e.message?.slice(0, 60)}`);
  }
  await new Promise(r => setTimeout(r, 4000));
}
