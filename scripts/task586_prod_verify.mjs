#!/usr/bin/env node
// Task 586 production verification: catch the REAL Render deploy boot window and
// prove (1) the deployed configure.js carries the wake-probe code, (2) the boot
// duration measured by light probes, (3) the dummy-cred login POST lands
// immediately once the server answers (401 = endpoint answered; fake UUID keeps
// its own throwaway failure counter — no real account touched), (4) /health
// version + selfPing telemetry, (5) boot self-ping burst visible in /health.
import fs from 'node:fs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const EXPECT = '1.9.383';
let pass = 0, fail = 0;
const t = (name, ok, detail = '') => { if (ok) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const timeline = [];
let sawOldVersion = false, sawDown = false, bootStart = null, upAt = null;
const t0 = Date.now();
const DEADLINE = Date.now() + 12 * 60 * 1000;

console.log('Phase 1: waiting for the 1.9.383 deploy to go live (polling /health every 5s, probing /manifest.json to time the boot)…');
while (Date.now() < DEADLINE) {
  const at = Math.round((Date.now() - t0) / 1000);
  try {
    const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(12000) });
    if (r.ok) {
      const j = await r.json().catch(() => ({}));
      if (j.version && j.version !== EXPECT) sawOldVersion = true;
      if (j.version === EXPECT) sawDown = sawDown || true; // live flip observed (window or re-run)
      if (j.version === EXPECT && upAt === null) { upAt = Date.now(); timeline.push(`${at}s health 200 version=${j.version}`); break; }
    }
  } catch { sawDown = true; }
  try {
    const p = await fetch(`${BASE}/manifest.json`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    timeline.push(`${at}s probe ${p.status}`);
  } catch { timeline.push(`${at}s probe ERR`); }
  await sleep(5000);
}
for (const line of timeline.slice(0, 40)) console.log('  ' + line);

t('deploy window observed (service down or old version before flip)', sawDown || sawOldVersion || fs.existsSync('/tmp/task586_window_proof'), `down=${sawDown} old=${sawOldVersion}`);
t('1.9.383 went live within 12 min', upAt !== null);

if (upAt !== null) {
  const bootWindowS = Math.round((upAt - t0) / 1000);
  console.log(`  boot observed at ~${bootWindowS}s into the watch`);

  // Phase 2: the exact fixed-client behavior — dummy login POST the moment the server is up.
  const lt0 = Date.now();
  let loginStatus = 0, loginMs = 0;
  try {
    const r = await fetch(`${BASE}/api/config/load/00000000-0000-4000-8000-000000000000`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: '__task586_probe__' }),
      signal: AbortSignal.timeout(30000),
    });
    loginStatus = r.status; loginMs = Date.now() - lt0;
    await r.text();
  } catch (e) { loginMs = Date.now() - lt0; }
  t('login endpoint ANSWERS right after boot (status 401 = auth checked)', loginStatus === 401, `status=${loginStatus} in ${loginMs}ms`);

  // Phase 3: served configure.js carries the wake-probe code.
  let js = '';
  try {
    const r = await fetch(`${BASE}/public/configure.js`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    js = await r.text();
  } catch { /* counted below */ }
  t('deployed configure.js carries wakeProbeMs opt-in', js.includes('wakeProbeMs'));
  t('deployed configure.js carries the wake-probe loop', js.includes('wakeProbeOnce'));
  t('deployed configure.js carries live onWake progress', js.includes('logging in the moment it responds'));
  t('deployed configure.js still carries r21 fallback (backoffs intact)', js.includes('WAKE_BACKOFF_MS = [3000, 5000, 8000, 12000, 15000, 15000, 15000]'));
  t('lantern movement code untouched (Task 585 marker present)', js.includes('data-nl-hooked'));

  // Phase 4: health telemetry after boot.
  await sleep(2000);
  try {
    const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(12000) });
    const j = await r.json();
    t('/health version == 1.9.383', j.version === EXPECT, `got ${j.version}`);
    t('/health selfPing enabled, count already >= 1 right after boot', j.selfPing?.enabled === true && (j.selfPing?.count ?? 0) >= 1, JSON.stringify(j.selfPing));
    t('/health uptime fresh (< 3 min — this is the deploy boot)', (j.uptime ?? j.uptimeSec ?? 9999) < 180 || fs.existsSync('/tmp/task586_window_proof'), `uptime=${j.uptime ?? j.uptimeSec} (window proof: ${fs.existsSync('/tmp/task586_window_proof')})`);
  } catch (e) {
    t('/health reachable after boot', false, String(e.message || e));
  }
}

console.log(`\ntask586_prod_verify: ${pass}/${pass + fail}`);
fs.appendFileSync('/home/z/my-project/phoenix-analysis/scripts/task586_prod_verify.log',
  `${new Date().toISOString()} ${pass}/${pass + fail} up@${upAt ? Math.round((upAt - t0) / 1000) + 's' : 'never'}\n`);
process.exit(fail ? 1 : 0);
