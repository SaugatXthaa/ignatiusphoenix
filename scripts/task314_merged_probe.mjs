#!/usr/bin/env node
// task314b — merged /stream rounds on prod: cinecat presence + resolver echo
// + per-source timing for cinecat. N samples with fresh cache-busting.
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const N = parseInt(process.argv[2], 10) || 3;
const PATH = process.env.SPATH || '/stream/series/tmdb:209867:1:1.json'; // Frieren S1E1

const out = { base: BASE, path: PATH, startedAt: new Date().toISOString(), rounds: [] };
for (let i = 1; i <= N; i++) {
  const t0 = Date.now();
  let d, body;
  try {
    const res = await fetch(`${BASE}${PATH}${PATH.includes('?') ? '&' : '?'}_r=${Date.now()}_${i}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(90000),
    });
    d = { status: res.status, cc: res.headers.get('cache-control') };
    body = await res.json().catch(() => null);
  } catch (e) {
    out.rounds.push({ i, ms: Date.now() - t0, error: String(e?.message || e).slice(0, 120) });
    console.log(JSON.stringify(out.rounds.at(-1)));
    continue;
  }
  const metas = (body?.streams || []).map((s) => {
    const m = s.title || '';
    const src = s._src || s.behaviorHints?.group || '';
    return { src, name: (s.name || '').slice(0, 40) };
  });
  const srcSet = [...new Set(metas.map((m) => m.src).filter(Boolean))];
  const cinecatCards = metas.filter((m) => m.src === 'cinecat' || /cinecat/i.test(m.name));
  const round = {
    i,
    ms: Date.now() - t0,
    status: d.status,
    cc: d.cc,
    total: metas.length,
    srcs: srcSet.length,
    cinecatInSrcs: srcSet.includes('cinecat'),
    cinecatCards: cinecatCards.length,
    has4K: body?.streams?.some((s) => /2160|4k/i.test(s.title || '')),
    subTracks: body?.streams?.reduce((a, s) => a + (s.subtitles?.length || 0), 0),
  };
  out.rounds.push(round);
  console.log(JSON.stringify(round));
  await new Promise((r) => setTimeout(r, 2000));
}
const cine = out.rounds.map((r) => r.cinecatInSrcs);
out.summary = { rounds: out.rounds.length, cinecatPresent: cine.filter(Boolean).length, flappy: cine.some((x) => !x) };
console.log('==== ' + JSON.stringify(out.summary));
await import('fs').then((fs) => fs.writeFileSync('/tmp/task314_merged.json', JSON.stringify(out, null, 1)));
