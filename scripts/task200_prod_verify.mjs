// Task 200 — prod deploy verification + login-speed re-measure.
// Phase A (--post): waits for v1.7.5, then re-times the PRE-DEPLOY account
//   (task200_test_account.json, cost-12 stored hash):
//     load #1  = last cost-12 verify (slow, one-time)
//     load #2+ = after the background downgrade → should be ~4x faster
//     update   = verified-hash reuse (was 18.6s) → should be ~1-2s
//     save-new = cost-10 hash (was 16-33s)
// Phase B (--sync): full synchronizing chain on a FRESH account created
//   post-deploy (cost-10 from the first byte): save → manifest resolution →
//   stream apply → update-in-place → load round-trip → rehash no-op timing.
const fs = 'fs';
import fs2 from 'node:fs';
import crypto from 'node:crypto';

const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const H = { 'Content-Type': 'application/json' };
const credPath = '/home/z/my-project/phoenix-analysis/scripts/task200_test_account.json';

async function timed(label, path, opts, expect = 200) {
  const t0 = Date.now();
  const res = await fetch(PROD + path, { ...opts, signal: AbortSignal.timeout(120000) });
  const j = await res.json().catch(() => ({}));
  const dt = Date.now() - t0;
  const okFlag = res.status === expect ? 'OK' : `!! (status ${res.status})`;
  console.log(`${label.padEnd(34)} ${String(dt).padStart(6)}ms  ${okFlag}${j?.error ? ' ' + j.error : ''}`);
  return { dt, status: res.status, j };
}

async function waitForVersion() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(PROD + '/manifest.json', { signal: AbortSignal.timeout(15000) });
      const j = await r.json();
      if (j?.version === '1.7.5') { console.log(`prod is on v${j.version} (poll ${i})`); return true; }
      if (i % 5 === 0) console.log(`waiting... prod at v${j?.version}`);
    } catch { if (i % 5 === 0) console.log('waiting... (fetch err)'); }
    await new Promise((r) => setTimeout(r, 15000));
  }
  return false;
}

const post = process.argv.includes('--post');
const sync = process.argv.includes('--sync');

if (post) {
  console.log('=== PHASE A: post-deploy login speed on the PRE-deploy (cost-12) account ===');
  if (!(await waitForVersion())) { console.log('v1.7.5 did not land in time'); process.exit(1); }
  const cred = JSON.parse(fs2.readFileSync(credPath, 'utf8'));
  const u = cred.uuid;
  const l1 = await timed('load #1 (LAST cost-12 verify)', `/api/config/load/${u}`, { method: 'POST', headers: H, body: JSON.stringify({ password: cred.password }) });
  if (l1.status !== 200) { console.log('load #1 failed — account state unexpected'); process.exit(1); }
  console.log('   (background downgrade fired — waiting 6s for the cost-10 write)');
  await new Promise((r) => setTimeout(r, 6000));
  const l2 = await timed('load #2 (downgraded cost-10)', `/api/config/load/${u}`, { method: 'POST', headers: H, body: JSON.stringify({ password: cred.password }) });
  const l3 = await timed('load #3 (warm cost-10)', `/api/config/load/${u}`, { method: 'POST', headers: H, body: JSON.stringify({ password: cred.password }) });
  const up = await timed('update (verified-hash reuse)', `/api/config/update/${u}`, { method: 'PUT', headers: H, body: JSON.stringify({ config: { timeout: 15 }, password: cred.password }) });
  console.log(`\ndowngrade ratio: load#1 ${l1.dt}ms → load#2 ${l2.dt}ms / load#3 ${l3.dt}ms | update ${up.dt}ms (was 18649ms)`);
  if (l2.dt > l1.dt * 0.8) console.log('NOTE: downgrade not visible yet — may need another login (check /debug/userstore)');
} else if (sync) {
  console.log('=== PHASE B: fresh-account full synchronizing chain (cost-10 era) ===');
  if (!(await waitForVersion())) { console.log('v1.7.5 did not land in time'); process.exit(1); }
  const PW = 'PhxT200#fresh';
  const cfg = { timeout: 15, sources: ['4khdhub', 'castle'], qualities: ['4k', '1080p'], formatter_name: 'PHX200', formatter_description: 'task200 fresh marker' };
  const save = await timed('save-new (cost-10 hash)', '/api/config/save', { method: 'POST', headers: H, body: JSON.stringify({ config: cfg, password: PW }) });
  if (save.status !== 200) process.exit(1);
  const u = save.j.userUUID;
  fs2.writeFileSync(credPath + '.fresh', JSON.stringify({ uuid: u, password: PW }, null, 2));

  const m = await timed('account manifest resolves', `/stremio/${u}/manifest.json`);
  const manifestOk = m.status === 200 && m.j?.id;
  const l1 = await timed('load (login)', `/api/config/load/${u}`, { method: 'POST', headers: H, body: JSON.stringify({ password: PW }) });
  const l2 = await timed('load again (warm)', `/api/config/load/${u}`, { method: 'POST', headers: H, body: JSON.stringify({ password: PW }) });
  const up = await timed('update-in-place (Save Configuration)', `/api/config/update/${u}`, { method: 'PUT', headers: H, body: JSON.stringify({ config: { ...cfg, timeout: 20 }, password: PW }) });
  const l3 = await timed('load after update', `/api/config/load/${u}`, { method: 'POST', headers: H, body: JSON.stringify({ password: PW }) });
  const tr = await timed('is-trusted', `/api/config/is-trusted/${u}`);
  const bad = await timed('wrong-password reject', `/api/config/load/${u}`, { method: 'POST', headers: H, body: JSON.stringify({ password: 'nope-nope-nope' }) }, 401);

  console.log('\nchain check:');
  console.log('  save → uuid minted:', !!u);
  console.log('  manifest id:', manifestOk ? (m.j.id + ' v' + m.j.version) : 'FAIL');
  console.log('  login config roundtrip:', l1.j?.config?.formatter_name === 'PHX200');
  console.log('  update persisted (timeout 20):', l3.j?.config?.timeout === 20);
  console.log('  trusted:', tr.j?.trusted === true, '| requiresAddonPassword field:', typeof tr.j?.requiresAddonPassword);
  console.log('  wrong password rejected:', bad.status === 401);
  console.log(`\nspeeds: save ${save.dt} | login ${l1.dt} / ${l2.dt} | update ${up.dt} (pre-fix: 16.5-33s / 2.6-3.6s / 18.6s)`);
} else {
  console.log('usage: node task200_prod_verify.mjs --post | --sync');
  process.exit(2);
}
