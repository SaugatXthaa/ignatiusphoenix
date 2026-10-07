#!/usr/bin/env node
// Task 202 prod verify — full account cycle against the REAL Neon v2 store:
// save → load → update → stale-409 → login timing. Proves the real pg
// uuid/bytea binding (the fake pool cannot), the API contract, and the v2
// login latency on the Render free tier.
const BASE = process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com';
const PW = 'Task202Verify!x';
let pass = 0, fail = 0;
const ok = (n, c, g = '') => { if (c) { pass++; console.log(`  PASS ${n}${g ? ' — ' + g : ''}`); } else { fail++; console.log(`  FAIL ${n}${g ? ' — ' + g : ''}`); } };

const j = async (path, opts, t = 60000) => {
  const r = await fetch(BASE + path, { ...opts, signal: AbortSignal.timeout(t) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

// 1. save (fresh uuid)
const CONFIG = { en: 'on', multi: 'on', timeout: 15, marker: 'task202-prod-verify', sources: 'cinemeta' };
let t0 = Date.now();
const save = await j('/api/config/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: CONFIG, password: PW }) }, 90000);
const saveMs = Date.now() - t0;
ok('save → 200 + uuid', save.status === 200 && !!save.body?.userUUID, `${saveMs}ms`);
const uuid = save.body?.userUUID;

// 2. load (login) — TIMED (the user's "quicker login less latency")
t0 = Date.now();
const load = await j(`/api/config/load/${uuid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) }, 90000);
const loadMs = Date.now() - t0;
ok('load (login) → 200 + config', load.status === 200 && load.body?.config?.marker === 'task202-prod-verify', `${loadMs}ms`);
ok('login < 1500ms (v2: verify is one sha256; was 2.6-3.6s pre-Task-200)', loadMs < 1500, `${loadMs}ms`);
ok('config embeds configHash + configVersion', !!load.body?.config?.configHash && !!load.body?.config?.configVersion);

// 3. wrong password → 401
const bad = await j(`/api/config/load/${uuid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'definitely-wrong' }) }, 60000);
ok('wrong password → 401', bad.status === 401);

// 4. update with baseVersion → 200, newer version
t0 = Date.now();
const upd = await j(`/api/config/update/${uuid}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { ...CONFIG, marker: 'task202-prod-updated' }, password: PW, baseVersion: load.body.config.configVersion }) }, 90000);
const updMs = Date.now() - t0;
ok('update → 200 + newer configVersion', upd.status === 200 && Number(upd.body?.configVersion) > Number(load.body.config.configVersion), `${updMs}ms`);
ok('update < 1500ms (hash REUSE + sha256; was 18.6s pre-Task-200)', updMs < 1500, `${updMs}ms`);

// 5. stale update → 409
const stale = await j(`/api/config/update/${uuid}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: CONFIG, password: PW, baseVersion: load.body.config.configVersion }) }, 60000);
ok('stale update → 409 CONFIG_CHANGED', stale.status === 409 && stale.body?.code === 'CONFIG_CHANGED');

// 6. reload shows the UPDATED config
const reload = await j(`/api/config/load/${uuid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) }, 60000);
ok('reload reflects the update', reload.body?.config?.marker === 'task202-prod-updated');

// 7. is-trusted wired
const trust = await j(`/api/config/is-trusted/${uuid}`, {}, 30000);
ok('is-trusted → true', trust.body?.trusted === true);

console.log(`\n  verify account left on the fresh DB: ${uuid} / ${PW} (usable by the owner; disclose in the report)`);
console.log(`\nPROD ACCOUNT CYCLE (real Neon v2): ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
