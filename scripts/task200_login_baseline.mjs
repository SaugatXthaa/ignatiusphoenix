// Task 200 — baseline prod timing probe for the account (login) path.
// Creates ONE throwaway account on prod with the CURRENT (cost-12) code,
// then measures save / load / load-warm / update / bad-password timings.
// The uuid+password are persisted to scripts/task200_test_account.json so the
// post-deploy phase can prove the rehash-downgrade on the SAME account.
import crypto from 'node:crypto';
import fs from 'node:fs';

const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const PASSWORD = 'PhxT200#probe';
const uuid = crypto.randomUUID();

const credPath = new URL('./task200_test_account.json', import.meta.url);
fs.writeFileSync(credPath, JSON.stringify({ uuid, password: PASSWORD, createdAt: new Date().toISOString() }, null, 2));

async function timed(label, path, opts) {
  const t0 = Date.now();
  try {
    const res = await fetch(PROD + path, opts);
    const j = await res.json().catch(() => ({}));
    const dt = Date.now() - t0;
    console.log(`${label.padEnd(28)} ${String(dt).padStart(6)}ms  status=${res.status} ${j?.error ? 'error=' + j.error : ''}`);
    return { dt, status: res.status, j };
  } catch (e) {
    console.log(`${label.padEnd(28)} FAILED after ${Date.now() - t0}ms: ${e?.message || e}`);
    return { dt: Date.now() - t0, status: 0, j: {} };
  }
}

const cfg = { timeout: 15, sources: ['4khdhub'], qualities: ['4k', '1080p', '720p'] };
const H = { 'Content-Type': 'application/json' };

console.log('prod =', PROD, ' (client-generated spare uuid =', uuid + ')');
const save = await timed('save (new, cost-12 hash)', '/api/config/save', {
  method: 'POST', headers: H, body: JSON.stringify({ config: cfg, password: PASSWORD }),
});
if (save.status !== 200) { console.log('save failed — aborting probe'); process.exit(1); }
const realUuid = save.j?.userUUID;
if (!realUuid) { console.log('no userUUID in save response — aborting'); process.exit(1); }
fs.writeFileSync(credPath, JSON.stringify({ uuid: realUuid, password: PASSWORD, createdAt: new Date().toISOString() }, null, 2));
console.log('server-minted uuid =', realUuid);

const l1 = await timed('load #1 (cost-12 verify)', `/api/config/load/${realUuid}`, {
  method: 'POST', headers: H, body: JSON.stringify({ password: PASSWORD }),
});
const l2 = await timed('load #2 (warm)', `/api/config/load/${realUuid}`, {
  method: 'POST', headers: H, body: JSON.stringify({ password: PASSWORD }),
});
const l3 = await timed('load #3 (warm)', `/api/config/load/${realUuid}`, {
  method: 'POST', headers: H, body: JSON.stringify({ password: PASSWORD }),
});
const up = await timed('update (verify+hash cost-12)', `/api/config/update/${realUuid}`, {
  method: 'PUT', headers: H, body: JSON.stringify({ config: { ...cfg, timeout: 20 }, password: PASSWORD }),
});
const bad = await timed('load wrong-password', `/api/config/load/${realUuid}`, {
  method: 'POST', headers: H, body: JSON.stringify({ password: 'wrong-password-here' }),
});

console.log('\nsummary: save', save.dt, '| load1', l1.dt, '| load2', l2.dt, '| load3', l3.dt, '| update', up.dt, '| bad-pw', bad.dt);
