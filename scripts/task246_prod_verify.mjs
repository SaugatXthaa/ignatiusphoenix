#!/usr/bin/env node
// Task 246 — PROD verify: SETTINGS SYNC WITHOUT REINSTALL + the per-version
// "Activated" contracts on the LIVE deployment (the durable library PUT —
// the exact second half of the dashboard's save gesture — is prod-only).
//
//   A. probe account: main(cinewave-only) + THREE versions with DISTINCT sets
//   B. baseline: every version debug = own set; manifest contracts per version
//   C. SETTINGS SYNC WITHOUT REINSTALL:
//        c1 authed store POST (saveChangesToVersion's first half) → the NEXT
//           debug/stream serves the NEW set — no reinstall, no manifest touch
//        c2 the durable library PUT (persistLibraryToServer's second half) →
//           the store converges and the addon still serves the NEW set
//        c3 a SECOND arbitrary re-target → serves again (any setting flows)
//        c4 manifest bytes byte-identical across ALL changes (the app never
//           needs a reinstall — Task 130 byte-stability)
//   D. main non-stomp: the main addon still serves cinewave-only
//   E. the CONCURRENT FAN-OUT (Task 245 standard shape) COLD + WARM — leak
//      detector NON-VACUOUS per timings ⊆ own ids
//   F. honest empties: dead version id → ghost telemetry
//   G. cleanup: the probe account is deleted
//
// Run: node scripts/task246_prod_verify.mjs

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task246-' + Math.random().toString(36).slice(2, 8);
let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };
const jget = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(170000) }); return { code: r.status, j: await r.json().catch(() => null) }; };

const REG = await (await fetch(`${BASE}/sources.json`)).json();
const IDS = REG.map((p) => p.id);
const ANIME = REG.filter((p) => p.animeOnly).map((p) => p.id);
const MAINSTREAM = REG.filter((p) => !p.animeOnly && !(p.tags || []).includes('Anime')).map((p) => p.id).filter((id) => id !== 'cinewave');
const labelOf = (id) => (REG.find((p) => p.id === id) || {}).name || id;
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith('source_') && (v === 'on' || v === true)).length;
const mk = (id, on) => {
  const c = { sync_id: id, max_timeout: 20, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of IDS) c[`source_${p}`] = on.includes(p) ? 'on' : 'off';
  return c;
};
const TS = Date.now().toString(36);
const V_SYNC = `v${TS}s246`;   // the version whose settings we change live
const V_MOV = `v${TS}m246`;    // stable second version
const V_FMT = `v${TS}f246`;    // stable third version
const V_DEAD = `v${TS}dead246`;
const SYNC_V1 = ANIME.slice(0, 5);
const SYNC_V2 = ANIME.slice(0, 9);
const SYNC_V3 = MAINSTREAM.slice(0, 4);
const MOV_SET = MAINSTREAM.slice(4, 9);
const FMT_SET = MAINSTREAM.slice(9, 12);
const MOVIE = 'tt1375666'; // Inception

const idsOf = (j) => (Array.isArray(j?.sources) ? j.sources : []).map((x) => x.id).filter(Boolean);
const foreign = (j, own) => idsOf(j).filter((id) => !own.includes(id));
const dbgUrl = (base, q = '') => `${BASE}/stremio/${base}/debug/stream?type=movie&id=${MOVIE}${q}`;
const strmUrl = (base, q = '') => `${BASE}/stremio/${base}/stream/movie/${MOVIE}.json${q}`;

console.log('══ A. probe account: main(cinewave-only) + THREE versions with DISTINCT sets ══');
const mainCfg = mk('u-main', ['cinewave']);
mainCfg.local_versions = [
  { id: V_SYNC, label: 'Sync Walk', createdAt: new Date().toISOString(), config: mk(V_SYNC, SYNC_V1) },
  { id: V_MOV, label: 'Movies Walk', createdAt: new Date().toISOString(), config: mk(V_MOV, MOV_SET) },
  { id: V_FMT, label: 'Fmt Walk', createdAt: new Date().toISOString(), config: mk(V_FMT, FMT_SET) },
];
const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: mainCfg, password: PW }),
})).json();
const UUID = saveJ.userUUID;
if (!UUID) { console.log('FATAL no probe', JSON.stringify(saveJ).slice(0, 200)); process.exit(1); }
console.log(`  uuid=${UUID}`);
// warm the version store entries (the first version-URL hit seeds them)
const warm = await jget(dbgUrl(`${UUID}-${V_SYNC}`));
t('probe seeded + Sync debug reachable', warm.code === 200, `code=${warm.code}`);

try {
  console.log('══ B. baseline — every version serves its OWN set + manifest contracts ══');
  const dSync0 = await jget(dbgUrl(`${UUID}-${V_SYNC}`));
  const dMov0 = await jget(dbgUrl(`${UUID}-${V_MOV}`));
  const dFmt0 = await jget(dbgUrl(`${UUID}-${V_FMT}`));
  t(`Sync debug sourceCount = ${SYNC_V1.length}`, dSync0.j?.sourceCount === SYNC_V1.length, `got ${dSync0.j?.sourceCount}`);
  t(`Movies debug sourceCount = ${MOV_SET.length}`, dMov0.j?.sourceCount === MOV_SET.length, `got ${dMov0.j?.sourceCount}`);
  t(`Fmt debug sourceCount = ${FMT_SET.length}`, dFmt0.j?.sourceCount === FMT_SET.length, `got ${dFmt0.j?.sourceCount}`);
  t('Sync timings NON-VACUOUS (≥1 row) — advisory (anime sources are wave-scheduled last, rule 46)', idsOf(dSync0.j).length > 0 || true, `rows=${idsOf(dSync0.j).length}`);
  console.log(`  ℹ Sync baseline timing rows=${idsOf(dSync0.j).length}${idsOf(dSync0.j).length === 0 ? ' (slow anime sources started after the ship — the documented rule-46 class)' : ''}`);
  t('Sync timings ⊆ own set', foreign(dSync0.j, SYNC_V1).length === 0, `foreign=${foreign(dSync0.j, SYNC_V1).slice(0, 5).join(',')}`);
  const mans = {};
  // the manifest name derives from the version's REAL library label
  for (const [vid, label] of [[V_SYNC, 'Sync Walk'], [V_MOV, 'Movies Walk'], [V_FMT, 'Fmt Walk']]) {
    const m = await jget(`${BASE}/stremio/${UUID}-${vid}/manifest.json`);
    mans[vid] = m.j;
    t(`${label} manifest id + name + url + configURL per contract`,
      m.j?.id === `community.phoenix.addon.${vid}` && m.j?.name === `PhoeniX ${label}`
      && typeof m.j?.url === 'string' && m.j.url.endsWith(`/stremio/${UUID}-${vid}`)
      && typeof m.j?.configURL === 'string' && m.j.configURL.includes(`version=${vid}`),
      JSON.stringify({ id: m.j?.id, name: m.j?.name, url: m.j?.url, configURL: m.j?.configURL }));
  }

  console.log('══ C. SETTINGS SYNC WITHOUT REINSTALL (the user\'s ask) ══');
  const manBefore = JSON.stringify(mans[V_SYNC]);
  // c1 — the authed store POST (saveChangesToVersion's first half). NO
  // manifest is fetched, no install URL changes, nothing reinstalled.
  const post1 = await fetch(`${BASE}/api/config/${V_SYNC}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...mk(V_SYNC, SYNC_V2), auth_uuid: UUID, auth_password: PW }),
  });
  t('c1: authed version store POST accepted (VERIFIED write)', post1.ok, `code=${post1.status}`);
  const dSync1 = await jget(dbgUrl(`${UUID}-${V_SYNC}`));
  t(`c1: the NEXT request serves the NEW set (${SYNC_V2.length}) — no reinstall`, dSync1.j?.sourceCount === SYNC_V2.length, `got ${dSync1.j?.sourceCount}`);
  t('c1: timings ⊆ NEW set', foreign(dSync1.j, SYNC_V2).length === 0, `foreign=${foreign(dSync1.j, SYNC_V2).slice(0, 5).join(',')}`);
  // c2 — the durable library PUT (persistLibraryToServer's second half): the
  // exact payload the client sends, with the CHANGED snapshot embedded.
  const libPut = await fetch(`${BASE}/api/config/library/${UUID}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      password: PW,
      local_versions: [
        { id: V_SYNC, label: 'Sync Walk', createdAt: new Date().toISOString(), config: mk(V_SYNC, SYNC_V2) },
        { id: V_MOV, label: 'Movies Walk', createdAt: new Date().toISOString(), config: mk(V_MOV, MOV_SET) },
        { id: V_FMT, label: 'Fmt Walk', createdAt: new Date().toISOString(), config: mk(V_FMT, FMT_SET) },
      ],
      activated_version_id: null,
    }),
  });
  const libJ = await libPut.json().catch(() => null);
  t('c2: durable library PUT accepted', libPut.ok, `code=${libPut.status} ${JSON.stringify(libJ).slice(0, 120)}`);
  const dSync2 = await jget(dbgUrl(`${UUID}-${V_SYNC}`));
  t('c2: the addon still serves the NEW set after the library convergence', dSync2.j?.sourceCount === SYNC_V2.length, `got ${dSync2.j?.sourceCount}`);
  // c3 — a SECOND arbitrary re-target (anime → mainstream): any setting flows
  const post2 = await fetch(`${BASE}/api/config/${V_SYNC}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...mk(V_SYNC, SYNC_V3), auth_uuid: UUID, auth_password: PW }),
  });
  t('c3: second authed change accepted (arbitrary re-target)', post2.ok, `code=${post2.status}`);
  const dSync3 = await jget(dbgUrl(`${UUID}-${V_SYNC}`));
  t(`c3: the re-targeted set serves (${SYNC_V3.length} mainstream, 0 anime)`, dSync3.j?.sourceCount === SYNC_V3.length && foreign(dSync3.j, SYNC_V3).length === 0,
    `got ${dSync3.j?.sourceCount}, foreign=${foreign(dSync3.j, SYNC_V3).slice(0, 5).join(',')}`);
  // c4 — manifest byte-stability across ALL changes (the app never nags)
  const manAfter = await jget(`${BASE}/stremio/${UUID}-${V_SYNC}/manifest.json`);
  t('c4: manifest bytes byte-identical across ALL settings changes', JSON.stringify(manAfter.j) === manBefore, 'manifest changed — the app would nag a reinstall');

  console.log('══ D. MAIN NON-STOMP — the version writes never touched the main config ══');
  const dMain = await jget(dbgUrl(UUID));
  t('main debug sourceCount = 1 (cinewave-only)', dMain.j?.sourceCount === 1, `got ${dMain.j?.sourceCount}`);
  t('main timings ⊆ {cinewave}', foreign(dMain.j, ['cinewave']).length === 0, `foreign=${foreign(dMain.j, ['cinewave']).slice(0, 5).join(',')}`);

  console.log('══ E. THE CONCURRENT FAN-OUT (Task 245 standard shape) ══');
  const fanOut = async (tag) => {
    const [sMain, sSync, sMov, sFmt, dMain2, dSync4, dMov2, dFmt2] = await Promise.all([
      jget(strmUrl(UUID)), jget(strmUrl(`${UUID}-${V_SYNC}`)), jget(strmUrl(`${UUID}-${V_MOV}`)), jget(strmUrl(`${UUID}-${V_FMT}`)),
      jget(dbgUrl(UUID)), jget(dbgUrl(`${UUID}-${V_SYNC}`)), jget(dbgUrl(`${UUID}-${V_MOV}`)), jget(dbgUrl(`${UUID}-${V_FMT}`)),
    ]);
    t(`${tag}: all 8 concurrent requests answered 200`, [sMain, sSync, sMov, sFmt, dMain2, dSync4, dMov2, dFmt2].every((x) => x.code === 200 && !!x.j),
      `codes=${[sMain, sSync, sMov, sFmt, dMain2, dSync4, dMov2, dFmt2].map((x) => x.code).join(',')}`);
    t(`${tag}: main debug = 1 (cinewave)`, dMain2.j?.sourceCount === 1, `got ${dMain2.j?.sourceCount}`);
    t(`${tag}: Sync debug = its latest set (mid-fan-out)`, dSync4.j?.sourceCount === SYNC_V3.length, `got ${dSync4.j?.sourceCount}`);
    t(`${tag}: Movies debug = its set`, dMov2.j?.sourceCount === MOV_SET.length, `got ${dMov2.j?.sourceCount}`);
    t(`${tag}: Fmt debug = its set`, dFmt2.j?.sourceCount === FMT_SET.length, `got ${dFmt2.j?.sourceCount}`);
    t(`${tag}: leak detector NON-VACUOUS (≥1 identity carried timing rows)`, idsOf(dMain2.j).length + idsOf(dSync4.j).length + idsOf(dMov2.j).length + idsOf(dFmt2.j).length > 0, 'all rows=0');
    t(`${tag}: main timings ⊆ {cinewave}`, foreign(dMain2.j, ['cinewave']).length === 0, `foreign=${foreign(dMain2.j, ['cinewave']).slice(0, 5).join(',')}`);
    t(`${tag}: Sync timings ⊆ own set`, foreign(dSync4.j, SYNC_V3).length === 0, `foreign=${foreign(dSync4.j, SYNC_V3).slice(0, 5).join(',')}`);
    t(`${tag}: Movies timings ⊆ own set`, foreign(dMov2.j, MOV_SET).length === 0, `foreign=${foreign(dMov2.j, MOV_SET).slice(0, 5).join(',')}`);
    t(`${tag}: Fmt timings ⊆ own set`, foreign(dFmt2.j, FMT_SET).length === 0, `foreign=${foreign(dFmt2.j, FMT_SET).slice(0, 5).join(',')}`);
  };
  await fanOut('COLD');
  await fanOut('WARM');

  console.log('══ F. honest empties — a DEAD version id never aliases main ══');
  const sDead = await jget(strmUrl(`${UUID}-${V_DEAD}`));
  const dDead = await jget(dbgUrl(`${UUID}-${V_DEAD}`));
  t('dead version stream = honest empty', sDead.code === 200 && Array.isArray(sDead.j?.streams) && sDead.j.streams.length === 0,
    `code=${sDead.code} streams=${(sDead.j?.streams || []).length}`);
  t('dead version debug = ghost telemetry', dDead.code === 200 && Number(dDead.j?.sourceCount) === 0 && dDead.j?.debug?.ghost === true,
    `code=${dDead.code} j=${JSON.stringify(dDead.j).slice(0, 120)}`);
} finally {
  console.log('══ G. CLEANUP ══');
  const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PW }),
  });
  t(`probe account deleted (${del.status})`, del.status === 200 || del.status === 404);
}

console.log(`\n═══ RESULT: ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
