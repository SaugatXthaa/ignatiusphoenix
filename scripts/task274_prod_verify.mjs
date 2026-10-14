// Task 274 PROD E2E — the user's directive: "Create a new uuid and password
// to verify yourself, after verifying everything end to end reset the
// database again for fresh start for users."
//
// Phase A (verify): create a real account on PROD → login → wrong-pw 401 →
//   update → re-login (persistence) → verify sync-store + install URL work.
// Phase B (reset): wipe every row from all 7 Turso tables (direct DB access)
//   and confirm prod reports a clean empty store afterwards.
import { createClient } from '@libsql/client';

const BASE = 'https://ignatiusphoenix.onrender.com';
const TURSO_TOKEN = process.env.TURSO_AUTH_TOKEN || 'eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJhIjoicnciLCJpYXQiOjE3OTE5ODc2NDgsImlkIjoiMDFhMTM5N2ItY2UwMS03M2U3LWFlOWItMWM2Nzc2OGVkM2ZiIiwia2lkIjoiaGRWOTY5enlma3g3U0Znb3lQX0FPOG50aWhFMnozakZNQVNuY0RONTIzayIsInJpZCI6ImZjNGMxZDFiLTFlY2QtNGE1Ny1hZjY3LTM4NmI0MDUzODBlNCJ9.DwSWmddDRBYm4gAGJ4gGTwD-xhah5uXZ2kcTsjQCdnodqdmjPWe0wNzCGTJjDSFbRpm7HBxns1RBHRYte1QJCg';
const PASSWORD = 'phoenix-verify-274';
const DRY_RUN = process.env.T274_SKIP_RESET === '1';

let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} — ${String(got).slice(0, 240)}`); }
};
const j = (r) => r.json().catch(() => null);

console.log('── Phase A: verify (uuid + password on PROD) ──');
const health = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(30000) }).then(j);
t('prod at 1.9.21', health?.version === '1.9.21', health?.version);
const dbInfo = await fetch(`${BASE}/debug/userstore`, { signal: AbortSignal.timeout(30000) }).then(j);
t('prod store turso+connected', dbInfo?.enabled === true && dbInfo?.connected === true && String(dbInfo?.endpointHost).includes('turso.io'), JSON.stringify(dbInfo).slice(0, 200));

// 1. create the verification account
const t0 = Date.now();
const save = await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD, config: { res_1080: 'on', res_2160: 'on', sources_cineby: 'on', formatter_name: 'TASK274-PROD-VERIFY' } }),
  signal: AbortSignal.timeout(60000),
}).then(j);
t('save creates uuid+password account', save?.success === true && /^[0-9a-f-]{36}$/.test(save?.userUUID || ''), JSON.stringify(save).slice(0, 200));
const uuid = save?.userUUID;
console.log(`  (verification uuid: ${uuid}, save took ${Date.now() - t0}ms)`);
if (!uuid) { console.log(`RESULT ${pass}/${pass + fail}`); console.log(`TASK274_PROD ${fail ? 'FAILED' : 'ALL_OK'}`); process.exit(fail ? 1 : 0); }

// 2. login round-trip
const load = await fetch(`${BASE}/api/config/load/${uuid}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD }), signal: AbortSignal.timeout(60000),
}).then(j);
t('login returns saved config', load?.config?.formatter_name === 'TASK274-PROD-VERIFY', JSON.stringify(load).slice(0, 200));

// 3. wrong password
const bad = await fetch(`${BASE}/api/config/load/${uuid}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: 'definitely-wrong' }), signal: AbortSignal.timeout(60000),
});
t('wrong password → 401', bad.status === 401, bad.status);

// 4. verified update
const upd = await fetch(`${BASE}/api/config/update/${uuid}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD, config: { res_1080: 'on', res_2160: 'off', sources_castle: 'on', formatter_name: 'TASK274-PROD-UPDATED' } }),
  signal: AbortSignal.timeout(60000),
}).then(j);
t('update ok', upd?.success === true || Number(upd?.configVersion) > 0, JSON.stringify(upd).slice(0, 160));

// 5. re-login shows the update (complete sync through Turso)
const load2 = await fetch(`${BASE}/api/config/load/${uuid}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD }), signal: AbortSignal.timeout(60000),
}).then(j);
t('re-login reflects the update', load2?.config?.formatter_name === 'TASK274-PROD-UPDATED' && load2?.config?.res_2160 === 'off', JSON.stringify(load2?.config || load2).slice(0, 200));

// 6. the account's install URL (main manifest) resolves
const manifest = await fetch(`${BASE}/stremio/${uuid}/manifest.json`, { signal: AbortSignal.timeout(60000) }).then(j);
t('account manifest resolves', typeof manifest?.id === 'string', JSON.stringify({ id: manifest?.id, name: manifest?.name }).slice(0, 120));

// 7. warm login latency
const t1 = Date.now();
await fetch(`${BASE}/api/config/load/${uuid}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD }), signal: AbortSignal.timeout(60000),
}).then(j);
t('warm login < 2000ms on prod', (Date.now() - t1) < 2000, `${Date.now() - t1}ms`);

if (DRY_RUN) {
  console.log('T274_SKIP_RESET=1 — skipping Phase B');
  console.log(`\nRESULT ${pass}/${pass + fail}`);
  console.log(`TASK274_PROD ${fail ? 'FAILED' : 'ALL_OK'}`);
  process.exit(fail ? 1 : 0);
}

console.log('\n── Phase B: reset the database for a fresh start for users ──');
const db = createClient({ url: 'libsql://phoenix-ignatiusphoenix.aws-ap-south-1.turso.io', authToken: TURSO_TOKEN });
for (const tbl of ['user_configs', 'trusted_uuids', 'users', 'uploads', 'install_hints', 'version_sids', 'stream_cache', '_schema_migrations']) {
  try {
    const r = await db.execute(`DELETE FROM ${tbl}`);
    console.log(`  wiped ${tbl}: ${r.rowsAffected} row(s)`);
  } catch (e) {
    const msg = String(e?.message || e);
    if (/no such table/i.test(msg)) console.log(`  wiped ${tbl}: (table absent — ok)`);
    else { t(`wipe ${tbl}`, false, msg); }
  }
}
// verify empty through PROD's own view
await new Promise((r) => setTimeout(r, 2000));
const after = await fetch(`${BASE}/debug/userstore`, { signal: AbortSignal.timeout(30000) }).then(j);
t('prod store empty after reset (users=0, trusted=0, accounts=0)', after?.users === 0 && after?.trusted === 0 && (after?.accounts === 0 || after?.accounts == null), JSON.stringify(after).slice(0, 200));

console.log(`\nRESULT ${pass}/${pass + fail}`);
console.log(`TASK274_PROD ${fail ? 'FAILED' : 'ALL_OK'}`);
process.exit(fail ? 1 : 0);
