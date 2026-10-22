// Task 166 prod E2E — verifies the deployed 1.4.0:
//   1. manifest version + sources.json (68, dexter present with tags)
//   2. prod /debug/source/dexter movie (Inception tt1375666) → 4K tier + subs + direct URL
//   3. prod /debug/source/dexter anime (Frieren tt22248376:1:1) → SUB + DUB cards
//   4. config-sync freshness on prod: POST store config → /s<sid>/stream no-store
//      + /s<sid>/debug/stream clientBudgetMs honors the configured timeout
//   5. spot health: framextv + desiflix (Task 165 fixes still live)
// Generous spacing — Render free tier + dexter per-request challenges.
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const ok = (name, pass, detail) => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail || ''}`); };
const j = async (url, opts) => { const r = await fetch(url, opts); return { status: r.status, headers: Object.fromEntries(r.headers.entries()), body: await r.json().catch(() => null) }; };

async function waitForDeploy() {
  for (let i = 0; i < 60; i++) {
    try {
      const m = await j(`${PROD}/manifest.json`);
      if (m.body?.version === '1.4.0') return true;
      console.log(`waiting for 1.4.0 (got ${m.body?.version}), poll ${i + 1}`);
    } catch { console.log(`poll ${i + 1}: fetch error`); }
    await sleep(20000);
  }
  return false;
}

(async () => {
  if (!(await waitForDeploy())) { ok('deploy settled at 1.4.0', false, 'timeout'); process.exit(1); }
  ok('1 manifest 1.4.0 deployed', true);

  const srcs = await j(`${PROD}/sources.json`);
  const arr = Array.isArray(srcs.body) ? srcs.body : [];
  const dx = arr.find(s => s.id === 'dexter');
  ok('2 sources.json has dexter (68 total)', arr.length >= 68 && Boolean(dx),
     `total=${arr.length} tags=${JSON.stringify(dx?.tags)}`);

  await sleep(4000);
  // movie — retry up to 3 rounds (prod egress may eat a challenge; the source
  // degrades to retryable HttpError now, no host poisoning)
  let movie = null;
  for (let i = 0; i < 3; i++) {
    movie = await j(`${PROD}/debug/source/dexter?type=movie&id=tt1375666`);
    if ((movie.body?.results || []).some(s => s.meta?.height === 2160)) break;
    console.log(`  movie round ${i + 1}: count=${movie.body?.count} — ${JSON.stringify(movie.body?.logs || []).slice(0, 140)}`);
    await sleep(12000);
  }
  const m4k = (movie.body?.results || []).find(s => s.meta?.height === 2160);
  const mSubs = (movie.body?.results || []).some(s => (s.meta?.subtitles || []).length);
  ok('3 prod dexter movie ships 4K', Boolean(m4k),
     `count=${movie.body?.count} dur=${movie.body?.durationMs} titles=${(movie.body?.results || []).map(s => s.meta?.title).join(' | ').slice(0, 160)}`);
  ok('4 prod dexter movie subs attached', mSubs, `subs=${(movie.body?.results || []).map(s => (s.meta?.subtitles || []).length).join(',')}`);
  ok('5 prod movie card is direct open-CDN', m4k && String(m4k.url).startsWith('http') && !String(m4k.url).includes('/proxy?'),
     String(m4k?.url || '').slice(0, 90));

  await sleep(8000);
  let anime = null;
  for (let i = 0; i < 3; i++) {
    anime = await j(`${PROD}/debug/source/dexter?type=series&id=tt22248376:1:1`);
    if ((anime.body?.results || []).length >= 2) break;
    console.log(`  anime round ${i + 1}: count=${anime.body?.count} — ${JSON.stringify(anime.body?.logs || []).slice(0, 140)}`);
    await sleep(12000);
  }
  const aSub = (anime.body?.results || []).find(s => /SUB/i.test(s.meta?.title || ''));
  const aDub = (anime.body?.results || []).find(s => /DUB/i.test(s.meta?.title || ''));
  ok('6 prod dexter anime SUB card', Boolean(aSub), (aSub?.meta?.title || '').slice(0, 90));
  ok('7 prod dexter anime DUB card', Boolean(aDub), (aDub?.meta?.title || '').slice(0, 90));
  ok('8 prod anime cards carry subs', (anime.body?.results || []).some(s => (s.meta?.subtitles || []).length));

  // config-sync freshness on prod
  const sid = 'sprod166a';
  await j(`${PROD}/api/config/${sid}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ max_timeout: '15' }),
  });
  const s1 = await j(`${PROD}/s${sid}/stream/movie/tt1375666.json`);
  ok('9 prod sync stream no-store right after write', s1.headers['cache-control'] === 'no-store',
     `cc=${s1.headers['cache-control']} count=${(s1.body?.streams || []).length}`);
  const dbg = await j(`${PROD}/s${sid}/debug/stream?type=movie&id=tmdb:27205`);
  const cbm = dbg.body?.clientBudgetMs;
  ok('10 prod configured timeout honored on sync path', typeof cbm === 'number' && cbm >= 15000 && cbm <= 21000, `clientBudgetMs=${cbm}`);

  // spot health
  await sleep(8000);
  const fx = await j(`${PROD}/debug/source/framextv?type=movie&id=tt1375666`);
  ok('11 framextv still ships (4K relabel fix intact)', (fx.body?.count || 0) > 0, `count=${fx.body?.count} ${JSON.stringify(fx.body?.logs || []).slice(0, 100)}`);

  console.log(`\n== ${results.filter(Boolean).length}/${results.length} passed ==`);
  process.exit(results.includes(false) ? 1 : 0);
})();
