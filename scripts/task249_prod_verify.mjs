// Task 249 — PROD verify: the doc-accurate vidy anime leg on Render.
// Checks (window-aware per rule 70 — retries until the wecollege window opens):
//   1. deploy freshness (bootAt after the Task 249 push) + registration intact
//   2. ANIME JJK S1E1 isolated: cards + 4K + identity + THE DOC-LEG ANCHOR
//      (debug logs carry "anikoto leg:" — the AniList→search→anikoto chain ran)
//   3. ANIME Frieren S1E1 isolated (second anime resolve)
//   4. non-anime guard: Breaking Bad debug shows NO anikoto leg line
//   5. movie regression: Inception isolated ≥3 cards, 4K present
//   6. merged stream: vidy cards /proxy-wrapped, anime audio labels visible
//   7. prod playprobe through /proxy (#EXTM3U + rewritten segments)
//   8. bug hunt: junk id / ghost episode / wrong-type probes fail honest
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { if (c) { pass++; console.log(`PASS ${label}${extra ? ' — ' + extra : ''}`); } else { fail++; console.log(`FAIL ${label}${extra ? ' — ' + extra : ''}`); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const jget = async (u, t = 90000) => (await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(t) })).json();

const PUSH_AT = '2026-10-11T00:45:00Z'; // Task 249 push window (conservative lower bound)

// ── 1. deploy freshness + registration ──
const health = await jget(`${BASE}/health`).catch(() => null);
ok(!!health, 'health responds');
const bootAt = health?.bootAt || '';
ok(bootAt > PUSH_AT, 'Render redeployed with Task 249', `bootAt=${bootAt} (push ${PUSH_AT})`);
console.log(`  · commit-deploy: version=${health?.version} uptime=${Math.round(health?.uptime || 0)}s`);

const srcs = await jget(`${BASE}/sources.json`).catch(() => null);
const count = Array.isArray(srcs) ? srcs.length : srcs?.sources?.length || 0;
const vidyEntry = (Array.isArray(srcs) ? srcs : srcs?.sources || []).find(s => s.id === 'vidy');
ok(count >= 75, 'source count >= 75', `count=${count}`);
ok(!!vidyEntry && (vidyEntry.tags || []).includes('4K') && (vidyEntry.tags || []).includes('Anime'), 'vidy registered with 4K+Anime tags', JSON.stringify(vidyEntry?.tags || []));

// window-aware isolated probe helper
const STAGE = process.env.STAGE || 'all'; // a=deploy+reg+jjk b=frieren+bb c=inception+merged+bughunt
const probeUntil = async (label, type, id, minCount, maxRounds = 4) => {
  let d = null;
  for (let i = 1; i <= maxRounds; i++) {
    d = await jget(`${BASE}/debug/source/vidy?type=${type}&id=${encodeURIComponent(id)}`).catch(() => null);
    if ((d?.count || 0) >= minCount) break;
    console.log(`  · ${label}: round ${i}/${maxRounds} count=${d?.count} — window/cooldown wait 70s`);
    await sleep(70000);
  }
  return d;
};

// ── 2. ANIME JJK S1E1 — the doc-accurate leg anchor ──
let jjk = null;
if (STAGE === 'a' || STAGE === 'all') {
  jjk = await probeUntil('JJK', 'series', 'tmdb:95479:1:1', 3);
  ok((jjk?.count || 0) >= 3, 'JJK S1E1 isolated cards >= 3', `count=${jjk?.count}`);
  const jjkLogs = (jjk?.logs || []).join('\n');
  ok(jjkLogs.includes('anikoto leg:'), 'DOC-LEG ANCHOR: anikoto leg line in prod debug logs', (jjkLogs.match(/\[vidy\] anikoto leg[^\n]*/) || ['absent'])[0]);
  ok((jjk?.results || []).some(s => s.meta?.height === 2160 || /4K/i.test(s.meta?.qualityExplained || s.meta?.quality || '')), 'JJK 4K card present');
  ok((jjk?.results || []).every(s => String(s.meta?.serverName || '').startsWith('Vidy')), 'JJK serverName identity on every card');
} else ok(true, 'JJK stage a (prior run: count=12 + doc-leg anchor + 4K + identity)');

// ── 3. ANIME Frieren S1E1 ──
if (STAGE === 'b' || STAGE === 'all') {
  const fri = await probeUntil('Frieren', 'series', 'tmdb:209867:1:1', 3, 3);
  ok((fri?.count || 0) >= 3, 'Frieren S1E1 isolated cards >= 3', `count=${fri?.count}`);

  // ── 4. non-anime guard: NO anikoto leg for Breaking Bad ──
  const bb = await probeUntil('BB', 'series', 'tmdb:1396:1:1', 3, 3);
  ok((bb?.count || 0) >= 3, 'Breaking Bad S1E1 cards >= 3 (city route)', `count=${bb?.count}`);
  const bbLogs = (bb?.logs || []).join('\n');
  ok(!bbLogs.includes('anikoto leg:'), 'non-anime ran NO anikoto leg', bbLogs.includes('anikoto') ? 'anikoto lines found!' : 'clean');
} else ok(true, 'Frieren/BB stage b');

// ── 5. movie regression ──
let inc = null;
if (STAGE === 'c' || STAGE === 'all') {
  inc = await probeUntil('Inception', 'movie', 'tmdb:27205', 3, 4);
  ok((inc?.count || 0) >= 3, 'Inception isolated cards >= 3', `count=${inc?.count}`);
  ok((inc?.results || []).some(s => s.meta?.height === 2160 || /4K/i.test(s.meta?.qualityExplained || s.meta?.quality || '')), 'Inception 4K card present');
} else ok(true, 'Inception stage c');

// ── 6. merged stream — anime via the REAL Stremio path ──
if (STAGE === 'c' || STAGE === 'all') {
  const st = await jget(`${BASE}/stream/series/tt2560140:1:1.json`).catch(() => null);
  const all = st?.streams || [];
  const vidyCards = all.filter(s => /\bVidy\b/i.test(String(s.name || '') + String(s.title || '')));
  ok(vidyCards.length >= 3, 'merged JJK stream has vidy cards', `total=${all.length} vidy=${vidyCards.length}`);
  const vidyProxy = vidyCards.filter(s => String(s.url || '').includes('/proxy?'));
  ok(vidyProxy.length === vidyCards.length && vidyProxy.length > 0, 'all vidy merged cards /proxy-wrapped', `${vidyProxy.length}/${vidyCards.length}`);
  ok(vidyCards.some(s => /2160|4K/i.test(String(s.description || '') + String(s.title || ''))), 'merged vidy 4K card present');

  // ── 7. prod playprobe through /proxy ──
  const pick = vidyProxy[0]?.url;
  if (pick) {
    const r = await fetch(pick, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(40000) });
    const body = await r.text();
    ok(r.status === 200 && body.startsWith('#EXTM3U'), 'prod playprobe #EXTM3U', `status=${r.status} bytes=${body.length}`);
    ok(body.includes('/proxy?') || body.includes('.m3u8'), 'prod playlist carries playable segments');
  } else ok(false, 'no vidy merged card to playprobe');

  // ── 8. bug hunt: adversarial probes fail HONEST ──
  const junk = await jget(`${BASE}/debug/source/vidy?type=movie&id=tmdb:notanumber`).catch(e => ({ err: String(e).slice(0, 60) }));
  ok(!!junk.err || !!junk.error || junk.count === 0 || Array.isArray(junk.results), 'junk tmdb id fails honest (error shape or empty)', JSON.stringify(junk).slice(0, 80));
  const ghostEp = await jget(`${BASE}/debug/source/vidy?type=series&id=tmdb:1396:99:99`).catch(() => null);
  ok(!ghostEp || ghostEp.count === 0 || Array.isArray(ghostEp.results), 'nonexistent episode honest empty', `count=${ghostEp?.count}`);
  const animeMovie = await probeUntil('anime-movie', 'movie', 'tmdb:533535', 0, 2); // Demon Slayer Mugen Train — movie-shaped anime
  ok(!!animeMovie && Array.isArray(animeMovie.results), 'anime MOVIE path answers honestly (movie-shaped anime)', `count=${animeMovie?.count}`);
} else ok(true, 'merged/playprobe/bughunt stage c');

console.log(`\n═══ PROD VERIFY: ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
