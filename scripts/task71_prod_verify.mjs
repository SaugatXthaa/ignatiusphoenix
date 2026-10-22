// Task 71: production post-deploy verification — all 4 fixes + merged E2E
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function jget(p, t = 70000) {
  const ac = new AbortController(); const to = setTimeout(() => ac.abort(), t);
  try { const r = await fetch(BASE + p, { signal: ac.signal }); return await r.json(); }
  catch (e) { return { err: e.message }; }
  finally { clearTimeout(to); }
}
(async () => {
  console.log('=== per-source post-deploy ===');
  const checks = [
    ['atlantic', 'movie', 'tmdb:693134'],
    ['hindmoviez', 'movie', 'tmdb:693134'],
    ['raflix', 'movie', 'tmdb:693134'],
    ['zxcstream', 'movie', 'tmdb:693134'],
    ['zxcstream', 'series', 'tmdb:95479:1:1'],
  ];
  for (const [id, type, rid] of checks) {
    const j = await jget(`/debug/source/${id}?type=${type}&id=${rid}`);
    console.log(`${id} (${type}): count=${j.count} ${j.durationMs}ms ${j.error || ''}`);
    if (id === 'zxcstream' && j.count === 0) (j.logs || []).slice(0, 5).forEach(l => console.log('   |', l.slice(0, 120)));
    await sleep(400);
  }

  console.log('\n=== merged rounds (fresh boot worst case) ===');
  for (const [label, path, rounds] of [['Dune2 movie', '/stream/movie/tmdb:693134.json', 2], ['SquidGame S1E1', '/stream/series/tmdb:93405:1:1.json', 2], ['JJK S1E1', '/stream/series/tmdb:95479:1:1.json', 1]]) {
    for (let i = 1; i <= rounds; i++) {
      const t0 = Date.now();
      const j = await jget(path, 120000);
      const dt = ((Date.now() - t0) / 1000).toFixed(1);
      const st = j.streams || [];
      const fourK = st.filter(s => /· 4K/.test(s.name || '')).length;
      const html = st.filter(s => /\.html?($|\?)/i.test(s.url || '')).length;
      const subs = st.filter(s => (s.subtitles || []).length > 0).length;
      const atl = st.filter(s => /Atlantic/.test(s.name || '')).length;
      const hmz = st.filter(s => /HindMoviez/i.test(s.name || '')).length;
      const rfx = st.filter(s => /Raflix/.test(s.name || '')).length;
      console.log(`${label} r${i}: ${st.length} @${dt}s | 4K=${fourK} | html=${html} | subs ${subs}/${st.length} | atlantic=${atl} hindmoviez=${hmz} raflix=${rfx}`);
    }
  }
  console.log('\nDONE');
})();
