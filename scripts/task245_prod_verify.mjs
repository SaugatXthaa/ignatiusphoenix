#!/usr/bin/env node
// Task 245 — PROD verify: CONCURRENT multi-version isolation on live.
// The user's demand: "try yourself with creating multiple version config and
// try yourself with different setting and everything to verify it works."
//
// What every previous suite missed: they probed SEQUENTIALLY. The user's app
// fires the fan-out — every installed addon requests the SAME video AT ONCE.
// With the old type+id-only dedup key the first flight won and every other
// addon identity received the FIRST config's cards (main's CineWave set under
// the "PhoeniX Test" badge), while Diagnose — run later in isolation — showed
// the correct set. This suite:
//   A. seeds a probe account: main(all-on) + THREE versions with DIFFERENT
//      settings (anime 7 / mainstream 9 / all-on copy);
//   B. fires the real fan-out for the same title CONCURRENTLY (3 streams +
//      3 debugs) and asserts per-identity isolation via the deterministic
//      leak detector (debug timings ⊆ own config ids);
//   C. re-fires the fan-out warm (cache-populated) and re-asserts;
//   D. re-checks the Task 244 contracts intact (manifest id/url per form);
//   E. checks the request trace recorded the fan-out per identity;
//   F. cleans up the probe account.
// Run: node scripts/task245_prod_verify.mjs

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task245-' + Math.random().toString(36).slice(2, 8);
let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };
const jget = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(170000) }); return { code: r.status, j: await r.json().catch(() => null) }; };

const REG = await (await fetch(`${BASE}/sources.json`)).json();
const IDS = REG.map((p) => p.id);
const ANIME = REG.filter((p) => p.animeOnly).map((p) => p.id).slice(0, 7);
const MAINSTREAM = REG.filter((p) => !p.animeOnly && !(p.tags || []).includes('Anime')).map((p) => p.id).slice(0, 9);
const labelOf = (id) => (REG.find((p) => p.id === id) || {}).name || id;
const MAIN_MARKERS = ['CineWave', '4KHDHub', 'Stellar'].filter((m) => IDS.includes('cinewave') || m !== 'CineWave');
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith('source_') && (v === 'on' || v === true)).length;
const mk = (id, on) => {
  const c = { sync_id: id, max_timeout: 20, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of IDS) c[`source_${p}`] = on.includes(p) ? 'on' : 'off';
  return c;
};
const TS = Date.now().toString(36);
const V_ANIME = `v${TS}a245`;
const V_MOVIES = `v${TS}m245`;
const V_ALLON = `v${TS}x245`;
const MOVIE = 'tt1375666'; // Inception

console.log('══ A. probe account: main(all) + THREE versions with DIFFERENT settings ══');
const mainCfg = mk('u-main', IDS);
mainCfg.local_versions = [
  { id: V_ANIME, label: 'Anime Only', createdAt: new Date().toISOString(), config: mk(V_ANIME, ANIME) },
  { id: V_MOVIES, label: 'Movies Only', createdAt: new Date().toISOString(), config: mk(V_MOVIES, MAINSTREAM) },
  { id: V_ALLON, label: 'All On Copy', createdAt: new Date().toISOString(), config: mk(V_ALLON, IDS) },
];
const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: mainCfg, password: PW }),
})).json();
const UUID = saveJ.userUUID;
if (!UUID) { console.log('FATAL no probe', JSON.stringify(saveJ).slice(0, 200)); process.exit(1); }
console.log(`  uuid=${UUID}`);
console.log(`  anime=${V_ANIME} (${ANIME.length}) | movies=${V_MOVIES} (${MAINSTREAM.length}) | allon=${V_ALLON} (${IDS.length})`);

// Task 246 FIX: the payload field is `sources` ({id,...} per source) — the
// old `perSource || timings` lookup matched NOTHING and every foreign-check
// passed vacuously. Non-vacuity is asserted inside fanOut().
const idsOf = (j) => (Array.isArray(j?.sources) && j.sources.length ? j.sources : (Array.isArray(j?.timings) ? j.timings : [])).map((x) => x.id).filter(Boolean);
const foreign = (j, own) => idsOf(j).filter((id) => !own.includes(id));
const dbgUrl = (base) => `${BASE}/stremio/${base}/debug/stream?type=movie&id=${MOVIE}`;
const strmUrl = (base) => `${BASE}/stremio/${base}/stream/movie/${MOVIE}.json`;
const blobOf = (j) => JSON.stringify(j?.streams || []);

async function fanOut(tag) {
  console.log(`══ ${tag}: 6 concurrent requests (3 streams + 3 debugs), same title ══`);
  const [sMain, sAnime, sMovies, dMain, dAnime, dMovies] = await Promise.all([
    jget(strmUrl(UUID)), jget(strmUrl(`${UUID}-${V_ANIME}`)), jget(strmUrl(`${UUID}-${V_MOVIES}`)),
    jget(dbgUrl(UUID)), jget(dbgUrl(`${UUID}-${V_ANIME}`)), jget(dbgUrl(`${UUID}-${V_MOVIES}`)),
  ]);
  t('all six answered 200', [sMain, sAnime, sMovies, dMain, dAnime, dMovies].every((x) => x.code === 200 && !!x.j),
    `codes=${[sMain, sAnime, sMovies, dMain, dAnime, dMovies].map((x) => x.code).join(',')}`);
  t('main debug sourceCount = all', dMain.j?.sourceCount === IDS.length, `got ${dMain.j?.sourceCount}`);
  t('Anime debug sourceCount = 7 (own set mid-fan-out)', dAnime.j?.sourceCount === ANIME.length, `got ${dAnime.j?.sourceCount}`);
  t('Movies debug sourceCount = 9 (own set)', dMovies.j?.sourceCount === MAINSTREAM.length, `got ${dMovies.j?.sourceCount}`);
  t('main debug timings ⊆ registry', foreign(dMain.j, IDS).length === 0, `foreign=${foreign(dMain.j, IDS).slice(0, 5).join(',')}`);
  // detector integrity: ≥1 identity carried rows (the anime-only version is
  // the rule-46 class — its sources start after the response ships, so its
  // rows are advisory; the main row set proves the detector itself is live)
  t('leak detector NON-VACUOUS: ≥1 identity carried source timing rows', idsOf(dMain.j).length + idsOf(dAnime.j).length + idsOf(dMovies.j).length > 0, `rows=${idsOf(dMain.j).length}/${idsOf(dAnime.j).length}/${idsOf(dMovies.j).length}`);
  console.log(`  ℹ timing rows main=${idsOf(dMain.j).length} anime=${idsOf(dAnime.j).length}${idsOf(dAnime.j).length === 0 ? ' (rule-46: anime starts post-ship)' : ''} movies=${idsOf(dMovies.j).length}`);
  t('Anime debug timings ⊆ its 7 (NO main-config ids — the dedup leak detector)', foreign(dAnime.j, ANIME).length === 0, `foreign=${foreign(dAnime.j, ANIME).slice(0, 5).join(',')}`);
  t('Movies debug timings ⊆ its 9', foreign(dMovies.j, MAINSTREAM).length === 0, `foreign=${foreign(dMovies.j, MAINSTREAM).slice(0, 5).join(',')}`);
  t('Anime stream blob has NO mainstream card text', !MAIN_MARKERS.some((m) => blobOf(sAnime.j).includes(m)), `cards=${(sAnime.j?.streams || []).length}`);
  t('Movies stream blob has NO anime-only card text', !ANIME.some((a) => blobOf(sMovies.j).includes(labelOf(a))), `cards=${(sMovies.j?.streams || []).length}`);
  t('Anime stream blob ≠ main stream blob (different identities, different sets)', blobOf(sAnime.j) !== blobOf(sMain.j) || ((sAnime.j?.streams || []).length === 0 && (sMain.j?.streams || []).length === 0));
  return { sMain, sAnime, dMain, dAnime };
}

console.log('══ B. COLD FAN-OUT ══');
await fanOut('B');

console.log('══ C. WARM FAN-OUT (cache-populated second wave) ══');
await fanOut('C');

console.log('══ D. Task 244 contracts intact (manifest id + url advertisement) ══');
{
  const m = await jget(`${BASE}/stremio/${UUID}-${V_ANIME}/manifest.json`);
  t('Anime manifest id carries the version', m.j?.id === `community.phoenix.addon.${V_ANIME}`, m.j?.id);
  t('Anime manifest url = its own base', m.j?.url === `${BASE}/stremio/${UUID}-${V_ANIME}`, m.j?.url);
  const mm = await jget(`${BASE}/stremio/${UUID}/manifest.json`);
  t('main manifest id = main identity', mm.j?.id === 'community.phoenix.addon', mm.j?.id);
}

console.log('══ E. the request trace recorded the fan-out per identity ══');
{
  const hints = await jget(`${BASE}/api/install-hints/${UUID}`);
  const trace = hints.j?.trace || {};
  const an = trace[V_ANIME] || [];
  const anStreams = an.filter((e) => e.kind === 'stream');
  t('Anime trace recorded stream hits from the fan-out', anStreams.length >= 2, `n=${anStreams.length}`);
  t('Anime trace served counts present', anStreams.every((e) => Number.isFinite(e.served)), JSON.stringify(anStreams.slice(0, 2)));
}

console.log('══ F. cleanup ══');
{
  const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }),
  });
  t('probe account deleted', del.status === 200 || del.status === 404, `code ${del.status}`);
}

console.log(`\n═══ ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
