#!/usr/bin/env node
// Task 245 — LOCAL e2e (self-booted, no DB): CONCURRENT multi-version
// isolation — the exact scenario the user's app lives in and every previous
// suite missed (all previous probes were SEQUENTIAL).
//
// Stremio requests the SAME video from EVERY installed addon at once. With
// the old type+id-only dedup key, the first flight won and every other
// addon identity received the FIRST config's cards (main's CineWave set
// under the "PhoeniX Test" badge), while Diagnose — run later in isolation
// — showed the correct version set. This suite fires the fan-out for real:
//   [1] main + two versions resolve the SAME movie CONCURRENTLY (3 debug +
//       3 stream requests in one Promise.all — the Stremio fan-out shape);
//   [2] each debug response's per-source timings contain ONLY that config's
//       own source ids (the deterministic leak detector — under the bug the
//       version's debug carried the main config's ids);
//   [3] each debug sourceCount equals its configured count;
//   [4] version stream blobs carry no out-of-config card text whenever the
//       main round actually delivered such cards in the same window;
//   [5] the per-resolve telemetry contract (partial flag per request);
//   [6] a sequential re-request still serves its own set (no poisoning).
// Run: node scripts/task245_e2e.mjs   (boots its own server on a random port)

import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 7300 + Math.floor(Math.random() * 200);
const BASE = `http://localhost:${PORT}`;
const WORKDIR = mkdtempSync(join(tmpdir(), 't245e2e-'));
const SYNC_FILE = join(WORKDIR, 'sync.json');
let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

const U = `245e${Math.random().toString(16).slice(2, 6)}-22a2-4b33-8c44-d555e66677aa`.replace(/(.{8})(.+)/, (m, a, b) => (a.length === 8 ? a + b : (a + '0').slice(0, 8) + b));
const SID = `u${U.replace(/-/g, '')}`;
const V_TEST = `v${Date.now().toString(36)}t${Math.random().toString(36).slice(2, 5)}`;
const V_MOV = `v${Date.now().toString(36)}m${Math.random().toString(36).slice(2, 5)}`;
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

// boot once just to read the registry, then seed the store file and reboot
let child = await boot();
const REG = await (await fetch(`${BASE}/sources.json`)).json();
child.kill('SIGKILL');
await new Promise((r) => setTimeout(r, 500));

const ALL = REG.map((p) => p.id);
const labelOf = (id) => (REG.find((p) => p.id === id) || {}).name || id;
const ANIME = REG.filter((p) => p.animeOnly).map((p) => p.id).slice(0, 3);
const MOVIES = REG.filter((p) => !p.animeOnly && !(p.tags || []).includes('Anime')).map((p) => p.id).filter((id) => id !== 'cinewave').slice(0, 3);
const MAIN_MARKER = labelOf('cinewave');

const mkCfg = (syncId, onIds) => {
  const cfg = { sync_id: syncId, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const id of ALL) cfg[`source_${id}`] = onIds.includes(id) ? 'on' : 'off';
  return cfg;
};

console.log(`[seed] main=cinewave-only | Test=${ANIME.length} anime (${V_TEST}) | Movies=${MOVIES.length} mainstream (${V_MOV})`);
writeFileSync(SYNC_FILE, JSON.stringify({
  savedAt: new Date().toISOString(),
  entries: [
    { sid: V_TEST, config: mkCfg(V_TEST, ANIME), updatedAt: Date.now() - 30000 },
    { sid: V_MOV, config: mkCfg(V_MOV, MOVIES), updatedAt: Date.now() - 30000 },
    { sid: SID, config: (() => { const c = mkCfg(SID, ['cinewave']); c.local_versions = [
      { id: V_TEST, label: 'Test', createdAt: new Date().toISOString(), config: mkCfg(V_TEST, ANIME) },
      { id: V_MOV, label: 'Movies', createdAt: new Date().toISOString(), config: mkCfg(V_MOV, MOVIES) },
    ]; c.configVersion = Date.now() - 60000; return c; })(), updatedAt: Date.now() - 10000 },
  ],
}));
child = await boot();

try {
  // Harness guard: the booted server MUST carry our seed (a zombie process
  // from a crashed earlier run would answer on the port and poison every
  // assertion). /api/config/<sid> echoes the REAL entry.
  {
    const probe = await (await fetch(`${BASE}/api/config/${V_TEST}`)).json().catch(() => null);
    if (!probe || !probe.config || probe.config.sync_id !== V_TEST) {
      console.error(`FATAL: server on :${PORT} does not carry our seed (probe: ${JSON.stringify(probe).slice(0, 120)}) — abort.`);
      child.kill('SIGKILL');
      process.exit(2);
    }
    t('seed guard: server carries our version entry', true);
  }

  const jget = async (url) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(150000) });
    return { code: r.status, j: await r.json().catch(() => null) };
  };

  console.log('══ A. THE FAN-OUT — main + both versions resolve the SAME movie CONCURRENTLY ══');
  const dbgUrl = (base) => `${BASE}/stremio/${base}/debug/stream?type=movie&id=${MOVIE}`;
  const strmUrl = (base) => `${BASE}/stremio/${base}/stream/movie/${MOVIE}.json`;
  const [dMain, dTest, dMov, sMain, sTest, sMov] = await Promise.all([
    jget(dbgUrl(U)), jget(dbgUrl(`${U}-${V_TEST}`)), jget(dbgUrl(`${U}-${V_MOV}`)),
    jget(strmUrl(U)), jget(strmUrl(`${U}-${V_TEST}`)), jget(strmUrl(`${U}-${V_MOV}`)),
  ]);
  t('all six concurrent requests answered 200', [dMain, dTest, dMov, sMain, sTest, sMov].every((x) => x.code === 200 && !!x.j),
    `codes=${[dMain, dTest, dMov, sMain, sTest, sMov].map((x) => x.code).join(',')}`);

  console.log('══ B. each debug response reports its OWN configured source count ══');
  t('main debug sourceCount = 1 (cinewave)', dMain.j?.sourceCount === 1, `got ${dMain.j?.sourceCount}`);
  t('Test debug sourceCount = 3 (its own set, mid-fan-out)', dTest.j?.sourceCount === ANIME.length, `got ${dTest.j?.sourceCount}`);
  t('Movies debug sourceCount = 3 (its own set)', dMov.j?.sourceCount === MOVIES.length, `got ${dMov.j?.sourceCount}`);

  console.log('══ C. THE LEAK DETECTOR — each debug\'s per-source timings carry ONLY its own config\'s ids ══');
  // Task 246 FIX: the payload field is `sources` ({id,...} per source) — the
  // old `perSource || timings` lookup matched NOTHING and every check below
  // passed vacuously (empty array). Non-vacuity is asserted first.
  const idsOf = (j) => (Array.isArray(j?.sources) && j.sources.length ? j.sources : (Array.isArray(j?.timings) ? j.timings : [])).map((x) => x.id).filter(Boolean);
  const foreign = (j, own) => idsOf(j).filter((id) => !own.includes(id));
  t('leak detector NON-VACUOUS: main debug carried ≥1 source timing row', idsOf(dMain.j).length > 0, `rows=${idsOf(dMain.j).length}`);
  t('main debug timings ⊆ {cinewave}', foreign(dMain.j, ['cinewave']).length === 0, `foreign=${foreign(dMain.j, ['cinewave']).slice(0, 5).join(',')}`);
  t('Test debug timings ⊆ its anime sources (NO main-config ids)', foreign(dTest.j, ANIME).length === 0, `foreign=${foreign(dTest.j, ANIME).slice(0, 5).join(',')}`);
  t('Movies debug timings ⊆ its mainstream sources', foreign(dMov.j, MOVIES).length === 0, `foreign=${foreign(dMov.j, MOVIES).slice(0, 5).join(',')}`);

  console.log('══ D. version stream blobs never carry out-of-config card text ══');
  const blobOf = (j) => JSON.stringify(j?.streams || []);
  const mainDeliveredMarker = blobOf(sMain.j).includes(MAIN_MARKER);
  if (mainDeliveredMarker) {
    t(`Test stream blob has NO "${MAIN_MARKER}" (main delivered it in the same window — leak would show here)`, !blobOf(sTest.j).includes(MAIN_MARKER), `cards=${(sTest.j?.streams || []).length}`);
    t(`Movies stream blob has NO "${MAIN_MARKER}" (it is off in that config)`, !blobOf(sMov.j).includes(MAIN_MARKER));
  } else {
    console.log(`  ℹ marker "${MAIN_MARKER}" did not deliver cards this run — leak check satisfied vacuously; §C carries the deterministic proof`);
    t('Test stream blob has no out-of-config card text (vacuous — no main cards delivered)', !blobOf(sTest.j).includes(MAIN_MARKER));
  }
  t('Movies stream blob has NO anime-only card text', !ANIME.some((a) => blobOf(sMov.j).includes(labelOf(a))), `cards=${(sMov.j?.streams || []).length}`);

  console.log('══ E. per-resolve telemetry contract on the debug payload ══');
  t('Test debug exposes partial flag', typeof dTest.j?.partial === 'boolean', String(dTest.j?.partial));
  t('main debug exposes partial flag', typeof dMain.j?.partial === 'boolean', String(dMain.j?.partial));

  console.log('══ F. sequential re-request — no cross-config cache poisoning after the fan-out ══');
  const dTest2 = await jget(dbgUrl(`${U}-${V_TEST}`));
  t('Test debug re-run still its own set', dTest2.j?.sourceCount === ANIME.length, `got ${dTest2.j?.sourceCount}`);
  t('Test debug re-run timings still ⊆ own set', foreign(dTest2.j, ANIME).length === 0, `foreign=${foreign(dTest2.j, ANIME).slice(0, 5).join(',')}`);
} finally {
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 400));
  try { rmSync(WORKDIR, { recursive: true, force: true }); } catch { /* temp */ }
}

console.log(`\n═══ ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
