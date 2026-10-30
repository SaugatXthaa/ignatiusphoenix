#!/usr/bin/env node
// task314c — wide-title bug hunt at 1.9.110: cinecat presence + 4K + subs +
// playable probe on merged rounds for a spread of titles (anime long-runner,
// anime movie-adjacent, movies), plus solo cinecat timings.
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const TITLES = [
  { key: 'onepiece-s1e1', path: '/stream/series/tmdb:37854:1:1.json', kind: 'anime-longrunner' },
  { key: 'aot-s1e1', path: '/stream/series/tmdb:1429:1:1.json', kind: 'anime' },
  { key: 'inception', path: '/stream/movie/tt1375666.json', kind: 'movie' },
  { key: 'dune2', path: '/stream/movie/tt15239678.json', kind: 'movie' },
];
const out = { base: BASE, version: '1.9.110 check', startedAt: new Date().toISOString(), titles: {} };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function probePlayable(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    const t = await r.text().catch(() => '');
    if (t.includes('#EXTM3U')) return { ok: true, kind: 'hls' };
    if (ct.includes('video/') || ct.includes('mpegurl') || ct.includes('octet-stream')) return { ok: true, kind: 'file' };
    return { ok: false, why: `shape(${r.status})` };
  } catch (e) { return { ok: false, why: String(e?.message || e).slice(0, 40) }; }
}

for (const T of TITLES) {
  const t0 = Date.now();
  let j = null;
  try {
    j = await fetch(`${BASE}${T.path}${T.path.includes('?') ? '&' : '?'}_r=${Date.now()}`, {
      headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(90000),
    }).then((r) => r.json());
  } catch (e) { out.titles[T.key] = { error: String(e?.message || e).slice(0, 100) }; console.log(T.key, 'FETCH-FAIL'); continue; }
  const cards = j?.streams || [];
  const cine = cards.filter((s) => s._src === 'cinecat');
  const cine4k = cine.filter((s) => /4K/i.test(s.name || ''));
  const withSubs = cards.filter((s) => Array.isArray(s.subtitles) && s.subtitles.length > 0);
  const subTracks = cards.reduce((a, s) => a + (s.subtitles?.length || 0), 0);
  const decoys = cards.filter((s) => /hm-decoy|atlantic\.st\/edge/i.test(s.url || ''));
  // probe up to 6 cinecat cards for actual playability
  const probes = [];
  for (const c of cine.slice(0, 6)) {
    const u = String(c.url || '');
    const v = /hm-decoy|atlantic\.st\/edge/i.test(u) ? { ok: false, why: 'decoy' }
      : /(payload|q)=/.test(u) ? { ok: true, why: 'payload-existence (device-IP class, exempt)' }
      : await probePlayable(u);
    probes.push({ server: c.name?.slice(0, 40), url: u.slice(0, 60), ...v });
  }
  const row = {
    ms: Date.now() - t0,
    total: cards.length,
    srcs: [...new Set(cards.map((s) => s._src).filter(Boolean))].length,
    cinecatCards: cine.length,
    cinecat4K: cine4k.length,
    withSubs: withSubs.length,
    subTracks,
    decoys: decoys.length,
    probes,
  };
  out.titles[T.key] = row;
  console.log(T.key, JSON.stringify({ ...row, probes: undefined }), 'playable:', probes.filter((p) => p.ok).length + '/' + probes.length);
  await new Promise((r) => setTimeout(r, 1500));
}
await import('fs').then((fs) => fs.writeFileSync('/tmp/task314c_wide.json', JSON.stringify(out, null, 1)));
console.log('==== done');
