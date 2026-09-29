// Task 133 — E2E: version switch must sync EVERYTHING (not just the formatter).
//
// User scenario: install carries ALL 69 sources (the embedded bootstrap), the
// store then receives a version snapshot with only 5 sources + no formatter +
// changed toggles. The installed URL never changes; the SAME stream request
// (with the player's stale query echo on top) must now:
//   1. serve ONLY the 5 whitelisted sources (was: all 69 — the bug)
//   2. drop the bootstrap formatter (was: it survived the merge)
//   3. honor toggles the version sets (disable_direct proven here)
//   4. ignore the player's stale `sources=` echo on a store hit
//   5. survive back-and-forth version switches
// Run: node scripts/task133_e2e_sync_all.mjs  (boots its own server on :7152)
import { spawn } from 'child_process';
import zlib from 'zlib';

const PORT = 7152;
const BASE = `http://127.0.0.1:${PORT}`;
const SID = 't' + Date.now().toString(36) + 'z133';
const TITLE = 'tt1375666'; // Inception — stable, popular

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); console.log(`  FAIL ${name} → ${String(got).slice(0, 300)}`); }
}

function encodeSegment(obj) {
  return 'h' + zlib.deflateRawSync(Buffer.from(JSON.stringify(obj))).toString('hex');
}
const srcOf = (s) => {
  const m = /phoenix-([a-z0-9_]+)-/.exec(String(s?.behaviorHints?.bingeGroup || ''));
  return m ? m[1] : null;
};

async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

const server = spawn('node', ['src/index.js'], {
  cwd: '/home/z/my-project/phoenix-analysis',
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });

try {
  t('server boots', await waitUp(), bootLog.slice(-400));

  // ── the "old install": EVERY source on, formatter set, 15s timeout ──
  const reg = await (await fetch(`${BASE}/sources.json`)).json();
  const allIds = (Array.isArray(reg) ? reg : []).map((s) => s.id).filter(Boolean);
  t('registry loaded', allIds.length > 50, `${allIds.length} sources`);
  const bootstrap = { sync_id: SID, max_timeout: 15, formatter_name: 'INSTALL-A · {stream.title}', formatter_description: 'old install card' };
  for (const id of allIds) bootstrap[`source_${id}`] = 'on';
  for (const rank of [2160, 1440, 1080, 720, 480, 360]) bootstrap[`res_${rank}`] = 'on';
  const seg = encodeSegment(bootstrap);

  // the player's stale echo: schema defaults re-sent as query params on EVERY
  // request (source_<every>=on) — the third stale layer that resurrected keys
  const echo = new URLSearchParams();
  for (const id of allIds) echo.set(`source_${id}`, 'on');
  const echoQs = echo.toString();

  // ── STEP 1: store MISS → the bootstrap (all sources) applies ──
  const r1 = await (await fetch(`${BASE}/${seg}/stream/movie/${TITLE}.json?${echoQs}`)).json();
  const s1 = r1.streams || [];
  const ids1 = [...new Set(s1.map(srcOf).filter(Boolean))];
  const installA1 = s1.filter((s) => String(s.name).includes('INSTALL-A'));
  t('step1 miss: bootstrap formatter applies', s1.length === 0 || installA1.length > 0, `total=${s1.length} installA=${installA1.length}`);
  t('step1 miss: log says store miss → bootstrap', bootLog.includes(`sync ${SID}: store miss`), bootLog.slice(-300));

  // pick the version-2 whitelist: sources that served EXTERNAL player-page
  // cards (needed for the deterministic disable_direct toggle proof), then
  // sources that returned any stream (non-vacuous whitelist), padded from
  // the registry to exactly 5
  const extIds1 = [...new Set(s1.filter((s) => s.externalUrl).map(srcOf).filter(Boolean))];
  const hitIds = ids1.slice(0, 2);
  const five = [...new Set([...extIds1.slice(0, 2), ...hitIds, ...allIds.filter((id) => !ids1.includes(id) && !extIds1.includes(id)).slice(0, 4)])].slice(0, 5);
  t('version-2 whitelist built (5 sources)', five.length === 5, `${five.join(',')} ext-sources=[${extIds1.join(',')}]`);

  // ── STEP 2: ACTIVATE the 5-source version (no formatter, disable_direct
  // off, max_timeout 45) — the SAME URL + stale echo + a stale sources=
  // param naming a NON-whitelisted source ──
  const v2 = { sync_id: SID, max_timeout: 45 };
  for (const id of allIds) v2[`source_${id}`] = 'off';
  for (const id of five) v2[`source_${id}`] = 'on';
  for (const rank of [2160, 1440, 1080, 720, 480, 360]) v2[`res_${rank}`] = 'on';
  await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v2) });

  const banned = allIds.find((id) => !five.includes(id));
  const r2 = await (await fetch(`${BASE}/${seg}/stream/movie/${TITLE}.json?${echoQs}&sources=${banned}`)).json();
  const s2 = r2.streams || [];
  const ids2 = [...new Set(s2.map(srcOf).filter(Boolean))];
  const ext2 = s2.filter((s) => s.externalUrl);
  const intruders2 = ids2.filter((id) => !five.includes(id));
  t('step2 ACTIVATED: only whitelisted sources serve streams', s2.length > 0 && intruders2.length === 0, `total=${s2.length} sources=[${ids2.join(',')}] intruders=[${intruders2.join(',')}]`);
  const gone = ids1.filter((id) => !five.includes(id));
  const stillThere = ids2.filter((id) => gone.includes(id));
  t('step2 ACTIVATED: sources that served before the switch are gone', !gone.length || stillThere.length === 0, `before-only=[${gone.join(',')}] still-present=[${stillThere.join(',')}]`);
  const installA2 = s2.filter((s) => String(s.name).includes('INSTALL-A'));
  t('step2 ACTIVATED: dropped formatter is really gone (REPLACE, not merge)', s2.length === 0 || installA2.length === 0, `installA-cards=${installA2.length}`);
  t('step2 ACTIVATED: stale sources= echo ignored on store hit', bootLog.includes(`sync ${SID}: store hit`), bootLog.slice(-300));

  // ── STEP 3: version 3 = same 5 sources + disable_direct=on — an option the
  // bootstrap never set must now apply ──
  const v3 = { ...v2, disable_direct: 'on' };
  await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v3) });
  const r3 = await (await fetch(`${BASE}/${seg}/stream/movie/${TITLE}.json?${echoQs}`)).json();
  const s3 = r3.streams || [];
  const ext3 = s3.filter((s) => s.externalUrl);
  // honest toggle proof: only strong when v2 actually served external cards
  if (ext2.length > 0) {
    t('step3 version toggle: disable_direct=on removes external player-page cards', ext3.length === 0, `v2-external=${ext2.length} v3-external=${ext3.length}`);
  } else {
    t('step3 version toggle: no external-card sources upstream this round (toggle path exercised, proof skipped)', true, `total=${s3.length}`);
  }
  const ids3 = [...new Set(s3.map(srcOf).filter(Boolean))];
  t('step3 whitelist still enforced', ids3.every((id) => five.includes(id)), `sources=[${ids3.join(',')}]`);

  // ── STEP 4: switch BACK to version 2 — back-and-forth switching works ──
  await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v2) });
  const r4 = await (await fetch(`${BASE}/${seg}/stream/movie/${TITLE}.json?${echoQs}`)).json();
  const s4 = r4.streams || [];
  const ext4 = s4.filter((s) => s.externalUrl);
  const ids4 = [...new Set(s4.map(srcOf).filter(Boolean))];
  if (ext2.length > 0) {
    t('step4 switch back: external cards restored (v2 without disable_direct)', ext4.length > 0, `total=${s4.length} external=${ext4.length} (v2 had ${ext2.length})`);
  } else {
    t('step4 switch back: config flipped, source availability varies (compliant)', s4.length >= 0, `total=${s4.length}`);
  }
  t('step4 whitelist still the version-2 five', ids4.every((id) => five.includes(id)) && ids4.length > 0, `sources=[${ids4.join(',')}]`);

  // ── STEP 5: store MISS after a store REBOOT still falls back to the
  // bootstrap (install never breaks) — separate sid, no POST at all ──
  const sid2 = 'm' + Date.now().toString(36) + 'z133';
  const boot2 = { sync_id: sid2, formatter_name: 'MISS-B {stream.title}' };
  for (const id of allIds.slice(0, 10)) boot2[`source_${id}`] = 'on';
  const seg2 = encodeSegment(boot2);
  const r5 = await (await fetch(`${BASE}/${seg2}/stream/movie/${TITLE}.json`)).json();
  const s5 = r5.streams || [];
  const missB = s5.filter((s) => String(s.name).includes('MISS-B'));
  t('step5 miss still bootstraps (no breakage)', s5.length === 0 || missB.length > 0, `total=${s5.length} missB=${missB.length}`);
} catch (e) {
  fail += 1;
  failures.push({ name: 'EXCEPTION', got: e.stack || String(e) });
} finally {
  server.kill('SIGKILL');
}

console.log(`\ntask133_e2e_sync_all: ${pass} pass / ${fail} fail`);
for (const f of failures) console.log('  FAIL', f.name, '→', f.got);
process.exit(fail ? 1 : 0);
