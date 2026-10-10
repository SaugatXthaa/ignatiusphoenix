#!/usr/bin/env node
// Task 246 — LOCAL e2e (self-booted, no DB): SETTINGS SYNC WITHOUT REINSTALL
// + the full per-version isolation matrix.
//
// The user's asks (post-Task-245 confirmation "finally its working"):
//   [ask 2] "Check if the settings will sync or not if i change and save the
//            changes for any of the config version without needing to
//            reinstall."
//   [ask 4] "Now do complete proper bug hunting again and verify end to end
//            for other config versions also."
//
// THE MECHANISM UNDER TEST: a version addon resolves its config PER-REQUEST
// from its own store sid — the addon identity (manifest id
// community.phoenix.addon.<versionId>) never changes, so a save (the client's
// store POST with auth fields, exactly saveChangesToVersion's gesture) must
// flow to the installed addon on its VERY NEXT stream request with NO
// reinstall and NO manifest re-fetch. The manifest bytes must stay
// byte-identical across the settings change (byte-stability, Task 130).
//
//   A. baseline: every version serves its OWN set; manifest contracts
//   B. SETTINGS SYNC: change the version's sources via the client's exact
//      authed store POST → the NEXT request serves the NEW set (twice, with
//      arbitrary re-targets); NO manifest interaction anywhere
//   C. MANIFEST IDENTITY STABILITY: the version manifest is byte-identical
//      before/after the settings change (the app never needs a reinstall)
//   D. MAIN NON-STOMP: version writes never touch the main account entry
//   E. THE CONCURRENT FAN-OUT (Task 245 standard shape): 4 identities ×
//      stream+debug at once, leak detector NON-VACUOUS per timings ⊆ own ids
//   F. honest empties: dead version id → ghost, never all-on, never main alias
//   G. ?r= freshness regression (Task 244): stamped URLs still resolve own set
//   H. VERIFIED-wins (Request A): the authed save wins over the OLDER library
//      embed on every subsequent hit (an armed save never reverts)
//
// Run: node scripts/task246_e2e.mjs   (boots its own server on a random port)

import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const PORT = 7400 + Math.floor(Math.random() * 200);
const BASE = `http://localhost:${PORT}`;
const WORKDIR = mkdtempSync(join(tmpdir(), 't246e2e-'));
const SYNC_FILE = join(WORKDIR, 'sync.json');
let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

const U = `246e${Math.random().toString(16).slice(2, 6)}-22a2-4b33-8c44-d555e66677aa`.replace(/(.{8})(.+)/, (m, a, b) => (a.length === 8 ? a + b : (a + '0').slice(0, 8) + b));
const SID = `u${U.replace(/-/g, '')}`;
const V_SYNC = `v${Date.now().toString(36)}s${Math.random().toString(36).slice(2, 5)}`;
const V_MOV = `v${Date.now().toString(36)}m${Math.random().toString(36).slice(2, 5)}`;
const V_FMT = `v${Date.now().toString(36)}f${Math.random().toString(36).slice(2, 5)}`;
const V_DEAD = `vdead${Math.random().toString(36).slice(2, 8)}`;
const MOVIE = 'tt1375666'; // Inception

async function boot() {
  const child = spawn(process.execPath, ['src/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: SYNC_FILE, ADMIN_PANEL_DISABLE: '1' },
    stdio: 'ignore',
  });
  const deadline = Date.now() + 40000;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/sources.json`); if (r.ok) return child; } catch { /* not up yet */ }
    await new Promise((r2) => setTimeout(r2, 300));
  }
  child.kill('SIGKILL');
  throw new Error('server did not boot on ' + PORT);
}

// boot once to read the registry, seed, reboot
let child = await boot();
const REG = await (await fetch(`${BASE}/sources.json`)).json();
child.kill('SIGKILL');
await new Promise((r) => setTimeout(r, 500));

const ALL = REG.map((p) => p.id);
const labelOf = (id) => (REG.find((p) => p.id === id) || {}).name || id;
const ANIME = REG.filter((p) => p.animeOnly).map((p) => p.id);
const MAINSTREAM = REG.filter((p) => !p.animeOnly && !(p.tags || []).includes('Anime')).map((p) => p.id).filter((id) => id !== 'cinewave');
const SYNC_V1 = ANIME.slice(0, 3);          // Sync v1: 3 anime
const SYNC_V2 = ANIME.slice(0, 6);          // Sync v2: 6 anime (the change)
const SYNC_V3 = MAINSTREAM.slice(0, 3);     // Sync v3: arbitrary re-target to mainstream
const MOV_SET = MAINSTREAM.slice(3, 6);     // Movies: 3 mainstream (stable)
const FMT_SET = MAINSTREAM.slice(6, 8);     // Fmt: 2 mainstream
const FMT_CUSTOM = '[246FMT] {stream.title}';

const mkCfg = (syncId, onIds, extra = {}) => {
  const cfg = { sync_id: syncId, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const id of ALL) cfg[`source_${id}`] = onIds.includes(id) ? 'on' : 'off';
  return { ...cfg, ...extra };
};

console.log(`[seed] main=cinewave-only | Sync=${SYNC_V1.length} anime | Movies=${MOV_SET.length} mainstream | Fmt=${FMT_SET.length} + custom formatter`);
writeFileSync(SYNC_FILE, JSON.stringify({
  savedAt: new Date().toISOString(),
  entries: [
    { sid: V_SYNC, config: mkCfg(V_SYNC, SYNC_V1), updatedAt: Date.now() - 30000 },
    { sid: V_MOV, config: mkCfg(V_MOV, MOV_SET), updatedAt: Date.now() - 30000 },
    { sid: V_FMT, config: mkCfg(V_FMT, FMT_SET, { formatter_name: FMT_CUSTOM }), updatedAt: Date.now() - 30000 },
    { sid: SID, config: (() => { const c = mkCfg(SID, ['cinewave']); c.local_versions = [
      { id: V_SYNC, label: 'Sync', createdAt: new Date().toISOString(), config: mkCfg(V_SYNC, SYNC_V1) },
      { id: V_MOV, label: 'Movies', createdAt: new Date().toISOString(), config: mkCfg(V_MOV, MOV_SET) },
      { id: V_FMT, label: 'Fmt', createdAt: new Date().toISOString(), config: mkCfg(V_FMT, FMT_SET, { formatter_name: FMT_CUSTOM }) },
    ]; c.configVersion = Date.now() - 60000; return c; })(), updatedAt: Date.now() - 10000 },
  ],
}));
child = await boot();

try {
  // Harness guard: the booted server MUST carry our seed.
  {
    const probe = await (await fetch(`${BASE}/api/config/${V_SYNC}`)).json().catch(() => null);
    if (!probe || !probe.config || probe.config.sync_id !== V_SYNC) {
      console.error(`FATAL: server on :${PORT} does not carry our seed — abort.`);
      child.kill('SIGKILL');
      process.exit(2);
    }
    t('seed guard: server carries our version entry', true);
  }

  const jget = async (url, opts) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(150000), ...opts });
    return { code: r.status, j: await r.json().catch(() => null) };
  };
  const dbgUrl = (base, q = '') => `${BASE}/stremio/${base}/debug/stream?type=movie&id=${MOVIE}${q}`;
  const strmUrl = (base, q = '') => `${BASE}/stremio/${base}/stream/movie/${MOVIE}.json${q}`;
  const idsOf = (j) => (Array.isArray(j?.sources) ? j.sources : []).map((x) => x.id).filter(Boolean);
  const foreign = (j, own) => idsOf(j).filter((id) => !own.includes(id));

  console.log('══ A. baseline — every version serves its OWN set + manifest contracts ══');
  const dSync0 = await jget(dbgUrl(`${U}-${V_SYNC}`));
  const dMov0 = await jget(dbgUrl(`${U}-${V_MOV}`));
  const dFmt0 = await jget(dbgUrl(`${U}-${V_FMT}`));
  t(`Sync debug sourceCount = ${SYNC_V1.length}`, dSync0.j?.sourceCount === SYNC_V1.length, `got ${dSync0.j?.sourceCount}`);
  t(`Movies debug sourceCount = ${MOV_SET.length}`, dMov0.j?.sourceCount === MOV_SET.length, `got ${dMov0.j?.sourceCount}`);
  t(`Fmt debug sourceCount = ${FMT_SET.length}`, dFmt0.j?.sourceCount === FMT_SET.length, `got ${dFmt0.j?.sourceCount}`);
  for (const [tag, j, own] of [['Sync', dSync0.j, SYNC_V1], ['Movies', dMov0.j, MOV_SET], ['Fmt', dFmt0.j, FMT_SET]]) {
    const rows = idsOf(j).length;
    // Non-vacuity is ADVISORY per version (slow anime sources legitimately
    // start after the budget cut — the documented rule-46 class) but the
    // DETECTOR ITSELF must be proven non-vacuous by at least one version.
    console.log(`  ℹ ${tag} baseline timing rows=${rows}${rows === 0 ? ' (slow sources started after the ship — advisory)' : ''}`);
    t(`${tag} baseline timings ⊆ own set`, foreign(j, own).length === 0, `foreign=${foreign(j, own).slice(0, 5).join(',')}`);
  }
  t('leak detector NON-VACUOUS: ≥1 version carried timing rows', idsOf(dSync0.j).length + idsOf(dMov0.j).length + idsOf(dFmt0.j).length > 0, 'all rows=0 — detector cannot catch leaks');
  // manifest contracts per version (the gear-icon + endpoint advertisements).
  // NOTE: the scheme derives from x-forwarded-proto (https on prod, the local
  // direct fetch has no proxy header → the pre-existing https default), so the
  // PATH is the stable assertion target locally.
  const mans = {};
  for (const [vid, label] of [[V_SYNC, 'Sync'], [V_MOV, 'Movies'], [V_FMT, 'Fmt']]) {
    const m = await jget(`${BASE}/stremio/${U}-${vid}/manifest.json`);
    mans[vid] = m.j;
    t(`${label} manifest id = community.phoenix.addon.<vid>`, m.j?.id === `community.phoenix.addon.${vid}`, m.j?.id);
    t(`${label} manifest name = "PhoeniX ${label}"`, m.j?.name === `PhoeniX ${label}`, m.j?.name);
    t(`${label} manifest configURL carries ?version=<vid>`, typeof m.j?.configURL === 'string' && m.j.configURL.includes(`version=${vid}`), m.j?.configURL || 'MISSING');
    t(`${label} manifest url endpoint = the version's own base (path)`, typeof m.j?.url === 'string' && m.j.url.endsWith(`/stremio/${U}-${vid}`), m.j?.url || 'MISSING');
  }

  console.log('══ B. SETTINGS SYNC WITHOUT REINSTALL — the client\'s exact save gesture ══');
  // byte-stamp the manifest BEFORE the change (for section C)
  const manBefore = JSON.stringify(mans[V_SYNC]);
  // The EXACT gesture saveChangesToVersion makes: POST the version's own sid
  // with the new settings + auth fields (authed → VERIFIED). NO manifest is
  // fetched, no install URL changes, nothing is reinstalled.
  const post1 = await fetch(`${BASE}/api/config/${V_SYNC}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...mkCfg(V_SYNC, SYNC_V2), auth_uuid: U, auth_password: 'whatever-no-db' }),
  });
  t('authed version store POST accepted (the save gesture)', post1.ok, `code=${post1.status}`);
  const dSync1 = await jget(dbgUrl(`${U}-${V_SYNC}`));
  t(`NEXT request serves the NEW set (${SYNC_V2.length}) — no reinstall, no manifest re-fetch`, dSync1.j?.sourceCount === SYNC_V2.length, `got ${dSync1.j?.sourceCount}`);
  const addedId = SYNC_V2.find((id) => !SYNC_V1.includes(id));
  if (idsOf(dSync1.j).length) {
    t(`the ADDED source is live in the same request round (timings carry ${addedId})`, idsOf(dSync1.j).includes(addedId), `rows=${idsOf(dSync1.j).join(',')}`);
  } else {
    console.log('  ℹ timings rows=0 this round (slow sources post-ship) — sourceCount carries the proof');
  }
  t('timings still ⊆ the NEW set (no stale ids)', foreign(dSync1.j, SYNC_V2).length === 0, `foreign=${foreign(dSync1.j, SYNC_V2).slice(0, 5).join(',')}`);
  // SECOND change — arbitrary re-target (anime → mainstream) proves any
  // settings change flows, not just additive edits
  const post2 = await fetch(`${BASE}/api/config/${V_SYNC}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...mkCfg(V_SYNC, SYNC_V3), auth_uuid: U, auth_password: 'whatever-no-db' }),
  });
  t('second authed change accepted (arbitrary re-target)', post2.ok, `code=${post2.status}`);
  const dSync2 = await jget(dbgUrl(`${U}-${V_SYNC}`));
  t(`re-targeted set serves (${SYNC_V3.length} mainstream, 0 anime)`, dSync2.j?.sourceCount === SYNC_V3.length && foreign(dSync2.j, SYNC_V3).length === 0,
    `got ${dSync2.j?.sourceCount}, foreign=${foreign(dSync2.j, SYNC_V3).slice(0, 5).join(',')}`);
  // the plain /stream route (what the app actually calls) follows the same truth
  const sSync2 = await jget(strmUrl(`${U}-${V_SYNC}`));
  t('the live /stream route answers 200 on the re-targeted config', sSync2.code === 200, `code=${sSync2.code}`);

  console.log('══ C. MANIFEST IDENTITY STABILITY — the app NEVER needs a reinstall ══');
  const manAfter = await jget(`${BASE}/stremio/${U}-${V_SYNC}/manifest.json`);
  t('manifest bytes byte-identical across the settings change', JSON.stringify(manAfter.j) === manBefore,
    'manifest changed — the app would nag a reinstall');
  t('addon id unchanged (Stremio keeps the install)', manAfter.j?.id === `community.phoenix.addon.${V_SYNC}`, manAfter.j?.id);

  console.log('══ D. MAIN NON-STOMP — version writes never touch the main entry ══');
  const dMain = await jget(dbgUrl(U));
  t('main debug sourceCount = 1 (cinewave-only — untouched)', dMain.j?.sourceCount === 1, `got ${dMain.j?.sourceCount}`);
  t('main timings ⊆ {cinewave}', foreign(dMain.j, ['cinewave']).length === 0, `foreign=${foreign(dMain.j, ['cinewave']).slice(0, 5).join(',')}`);
  // Task 239 BOLA: the ACCOUNT segment sid is not readable via /api/config/:sid
  // (the uuid rides install URLs and is NOT a credential) — the write-side
  // protection is asserted here; the non-stomp truth is the debug round above.
  const mainGet = await fetch(`${BASE}/api/config/${SID}`);
  t('account segment is BOLA-protected (GET ≠ 200 public config)', mainGet.status !== 200 || !(await mainGet.json().catch(() => null))?.config, `code=${mainGet.status}`);

  console.log('══ E. THE CONCURRENT FAN-OUT (Task 245 standard shape) — 4 identities at once ══');
  const [sMain, sSync, sMov, sFmt, dMain2, dSync3, dMov2, dFmt2] = await Promise.all([
    jget(strmUrl(U)), jget(strmUrl(`${U}-${V_SYNC}`)), jget(strmUrl(`${U}-${V_MOV}`)), jget(strmUrl(`${U}-${V_FMT}`)),
    jget(dbgUrl(U)), jget(dbgUrl(`${U}-${V_SYNC}`)), jget(dbgUrl(`${U}-${V_MOV}`)), jget(dbgUrl(`${U}-${V_FMT}`)),
  ]);
  t('all 8 concurrent requests answered 200', [sMain, sSync, sMov, sFmt, dMain2, dSync3, dMov2, dFmt2].every((x) => x.code === 200 && !!x.j),
    `codes=${[sMain, sSync, sMov, sFmt, dMain2, dSync3, dMov2, dFmt2].map((x) => x.code).join(',')}`);
  t('fan-out: main debug = 1 (cinewave)', dMain2.j?.sourceCount === 1, `got ${dMain2.j?.sourceCount}`);
  t('fan-out: Sync debug = its re-targeted set (mid-fan-out)', dSync3.j?.sourceCount === SYNC_V3.length, `got ${dSync3.j?.sourceCount}`);
  t('fan-out: Movies debug = its set (mid-fan-out)', dMov2.j?.sourceCount === MOV_SET.length, `got ${dMov2.j?.sourceCount}`);
  t('fan-out: Fmt debug = its set (mid-fan-out)', dFmt2.j?.sourceCount === FMT_SET.length, `got ${dFmt2.j?.sourceCount}`);
  t('fan-out: main timings ⊆ {cinewave}', foreign(dMain2.j, ['cinewave']).length === 0, `foreign=${foreign(dMain2.j, ['cinewave']).slice(0, 5).join(',')}`);
  t('fan-out: Sync timings ⊆ own set', foreign(dSync3.j, SYNC_V3).length === 0, `foreign=${foreign(dSync3.j, SYNC_V3).slice(0, 5).join(',')}`);
  t('fan-out: Movies timings ⊆ own set', foreign(dMov2.j, MOV_SET).length === 0, `foreign=${foreign(dMov2.j, MOV_SET).slice(0, 5).join(',')}`);
  t('fan-out: Fmt timings ⊆ own set', foreign(dFmt2.j, FMT_SET).length === 0, `foreign=${foreign(dFmt2.j, FMT_SET).slice(0, 5).join(',')}`);

  console.log('══ F. honest empties — a DEAD version id never aliases main ══');
  const sDead = await jget(strmUrl(`${U}-${V_DEAD}`));
  const dDead = await jget(dbgUrl(`${U}-${V_DEAD}`));
  t('dead version stream = honest empty', sDead.code === 200 && Array.isArray(sDead.j?.streams) && sDead.j.streams.length === 0,
    `code=${sDead.code} streams=${(sDead.j?.streams || []).length}`);
  t('dead version debug = ghost telemetry (sourceCount 0 + ghost flag)', dDead.code === 200 && Number(dDead.j?.sourceCount) === 0 && dDead.j?.debug?.ghost === true,
    `code=${dDead.code} j=${JSON.stringify(dDead.j).slice(0, 120)}`);

  console.log('══ G. ?r= freshness regression — stamped URLs still resolve own set ══');
  const dR = await jget(dbgUrl(`${U}-${V_MOV}`, `&r=${Date.now()}`));
  t('debug with ?r= still serves the version\'s own set', dR.j?.sourceCount === MOV_SET.length, `got ${dR.j?.sourceCount}`);
  const sR = await jget(strmUrl(`${U}-${V_MOV}`, `?r=${Date.now()}`));
  t('stream with ?r= answers 200', sR.code === 200, `code=${sR.code}`);

  console.log('══ H. VERIFIED-wins (Request A) — the authed save never reverts ══');
  for (let i = 0; i < 3; i++) {
    const dAgain = await jget(dbgUrl(`${U}-${V_SYNC}`));
    t(`hit ${i + 1}: Sync still serves its re-targeted set (verified entry wins over the older library embed)`, dAgain.j?.sourceCount === SYNC_V3.length, `got ${dAgain.j?.sourceCount}`);
  }
} finally {
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 400));
  try { rmSync(WORKDIR, { recursive: true, force: true }); } catch { /* temp */ }
}

console.log(`\n═══ ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
