// Task 274 E2E — the REAL uuid+password account flow over a REAL server
// (boots its own :7155) against the REAL Turso database, Turso-only driver:
//   create account (/api/config/save) → login (/api/config/load) →
//   update (PUT /api/config/update) → RESTART the process → load again
//   (durability through Turso) → wrong password 401 → self-delete cleanup.
import { spawn } from 'child_process';

const PORT = 7155;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'verify-pass-274';
const TURSO_URL = 'libsql://phoenix-ignatiusphoenix.aws-ap-south-1.turso.io';
const TURSO_TOKEN = process.env.TURSO_AUTH_TOKEN || 'eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJhIjoicnciLCJpYXQiOjE3OTE5ODc2NDgsImlkIjoiMDFhMTM5N2ItY2UwMS03M2U3LWFlOWItMWM2Nzc2OGVkM2ZiIiwia2lkIjoiaGRWOTY5enlma3g3U0Znb3lQX0FPOG50aWhFMnozakZNQVNuY0RONTIzayIsInJpZCI6ImZjNGMxZDFiLTFlY2QtNGE1Ny1hZjY3LTM4NmI0MDUzODBlNCJ9.DwSWmddDRBYm4gAGJ4gGTwD-xhah5uXZ2kcTsjQCdnodqdmjPWe0wNzCGTJjDSFbRpm7HBxns1RBHRYte1QJCg';

let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} — ${String(got).slice(0, 240)}`); }
};

function bootServer() {
  return spawn('node', ['src/index.js'], {
    cwd: '/home/z/my-project/phoenix-analysis',
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: TURSO_URL, TURSO_AUTH_TOKEN: TURSO_TOKEN, SECRET_KEY: 'task274-e2e-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
async function waitUp() {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
function stop(server) {
  return new Promise((resolve) => {
    server.once('exit', resolve);
    server.kill('SIGTERM');
    setTimeout(() => { try { server.kill('SIGKILL'); } catch {} resolve(); }, 5000);
  });
}
const j = (r) => r.json().catch(() => null);

let server = bootServer();
let uuid = null;
try {
  t('server boots', await waitUp());
  const health = await fetch(`${BASE}/health`).then(j);
  t('version 1.9.21', health.version === '1.9.21', health.version);
  const db = await fetch(`${BASE}/debug/userstore`).then(j);
  t('userstore enabled+connected (turso-only)', db?.enabled === true && db?.connected === true, JSON.stringify({ enabled: db?.enabled, connected: db?.connected, lastError: db?.lastError }).slice(0, 200));
  t('endpoint is turso host', String(db?.endpointHost || '').includes('turso.io'), db?.endpointHost);

  // 1. CREATE a new uuid + password (the user's verification requirement)
  const cfg1 = { res_1080: 'on', res_2160: 'on', sources_cineby: 'on', formatter_name: 'TASK274-VERIFY' };
  const t0 = Date.now();
  const save = await fetch(`${BASE}/api/config/save`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD, config: cfg1 }),
  }).then(j);
  t('save creates account', save?.success === true && /^[0-9a-f-]{36}$/.test(save?.userUUID || ''), JSON.stringify(save).slice(0, 200));
  t('save latency sane (<3s)', (Date.now() - t0) < 3000, `${Date.now() - t0}ms`);
  uuid = save.userUUID;
  console.log(`  (verification account: ${uuid})`);

  // 2. LOGIN with that uuid + password
  const load = await fetch(`${BASE}/api/config/load/${uuid}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  }).then(j);
  t('load returns saved config', load?.config?.formatter_name === 'TASK274-VERIFY', JSON.stringify(load).slice(0, 200));

  // 3. wrong password rejected
  const bad = await fetch(`${BASE}/api/config/load/${uuid}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'totally-wrong' }),
  });
  t('wrong password → 401', bad.status === 401, bad.status);

  // 4. UPDATE (verified path) — change a field
  const cfg2 = { ...cfg1, formatter_name: 'TASK274-UPDATED', sources_castle: 'on' };
  const upd = await fetch(`${BASE}/api/config/update/${uuid}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD, config: cfg2 }),
  }).then(j);
  t('update ok', upd?.success === true || upd?.config?.formatter_name === 'TASK274-UPDATED' || upd?.configVersion > 0, JSON.stringify(upd).slice(0, 160));

  // 5. RESTART the process — Turso must bring everything back
  await stop(server);
  server = bootServer();
  t('server re-boots', await waitUp());
  const load2 = await fetch(`${BASE}/api/config/load/${uuid}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  }).then(j);
  t('config SURVIVES restart (turso durable)', load2?.config?.formatter_name === 'TASK274-UPDATED', JSON.stringify(load2?.config || load2).slice(0, 200));

  // 6. latency: a warm login round-trip against Turso
  const t1 = Date.now();
  await fetch(`${BASE}/api/config/load/${uuid}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  }).then(j);
  const loginMs = Date.now() - t1;
  t('warm login < 1500ms (no latency regressions)', loginMs < 1500, `${loginMs}ms`);

  // 7. self-delete cleanup (this local account does not survive to prod)
  const del = await fetch(`${BASE}/api/config/delete-user/${uuid}`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  }).then(j);
  t('self-delete ok', del?.success === true, JSON.stringify(del).slice(0, 160));
  const gone = await fetch(`${BASE}/api/config/load/${uuid}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  t('deleted account → 401', gone.status === 401, gone.status);
  uuid = null; // cleaned up
} finally {
  await stop(server);
}

console.log(`\nRESULT ${pass}/${pass + fail} passed`);
console.log(`TASK274_E2E ${fail === 0 ? 'ALL_OK' : 'FAILED'}`);
process.exit(fail === 0 ? 0 : 1);
