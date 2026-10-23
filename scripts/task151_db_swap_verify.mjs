// Task 151 — NEW-DB SWAP E2E + PER-USER STORAGE MEASUREMENT
// User: swapped to a freshly re-created Turso DB — "Make sure now extremely
// less storage usages per users for more new users UUID Auth login could be
// created."
//
// Phase A: prod state (7u20) — health + userstore connected/tablesReady
// Phase B: account lifecycle E2E on prod:
//   save(new uuid+pw) → login → wrong-pw 401 → update → re-login sync →
//   manifest → warm-login latency
// Phase C: per-user STORAGE (direct DB):
//   page-level delta (true cost incl. btree/index overhead) + per-column
//   LENGTH() of the account's rows + dbstat per-object bytes
// Phase D: cleanup — delete-user → verify empty + storage reclaims
import { createClient } from '@libsql/client';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const TURSO_URL = 'libsql://ignatiusphoenix-ignatiusphoenix.aws-ap-south-1.turso.io';
const TOKEN = process.env.TURSO_AUTH_TOKEN || '';
const PASSWORD = 'phoenix-verify-151';

let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} — ${String(got).slice(0, 240)}`); }
};
const j = (r) => r.json().catch(() => null);
const fmtB = (b) => b >= 1048576 ? (b / 1048576).toFixed(2) + ' MB' : b >= 1024 ? (b / 1024).toFixed(1) + ' KB' : b + ' B';

// realistic mid-size user config (a real dashboard save incl. formatter template)
const CFG1 = { res_1080: 'on', res_2160: 'on', sources_cineby: 'on', sources_cinemawave: 'on', timeout: 25, formatter_name: 'TASK151-SWAP-VERIFY', formatter_templates: { movie: 'Qual:{quality} · {service}', series: 'S{season}E{episode} · {quality}' }, showtitles: true, cache: true };
const CFG2 = { ...CFG1, res_2160: 'off', formatter_name: 'TASK151-UPDATED', sources_castle: 'on' };

const db = createClient({ url: TURSO_URL, authToken: TOKEN });
const scalar = async (sql) => (await db.execute(sql)).rows?.[0]?.[0];
const dbBytes = async () => Number(await scalar('PRAGMA page_count')) * Number(await scalar('PRAGMA page_size'));

console.log('── Phase A: prod state ──');
const health = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(30000) }).then(j);
t('prod 1.9.127', health?.version === '1.9.127', health?.version);
const dbi = await fetch(`${BASE}/debug/userstore`, { signal: AbortSignal.timeout(30000) }).then(j);
t('userstore connected+schema v2', dbi?.connected === true && dbi?.tablesReady === true && dbi?.schema === 'v2', JSON.stringify(dbi).slice(0, 180));
const beforeBytes = await dbBytes();
console.log(`  DB size before account: ${fmtB(beforeBytes)} (${beforeBytes} B)`);

console.log('\n── Phase B: account lifecycle E2E ──');
let t0 = Date.now();
const save = await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD, config: CFG1 }), signal: AbortSignal.timeout(60000),
}).then(j);
t('save creates uuid+password account', save?.success === true && /^[0-9a-f-]{36}$/.test(save?.userUUID || ''), JSON.stringify(save).slice(0, 200));
const uuid = save?.userUUID;
console.log(`  uuid: ${uuid} | save latency ${Date.now() - t0}ms`);
if (!uuid) { console.log(`RESULT ${pass}/${pass + fail} — cannot continue without uuid`); process.exit(1); }

const load = await fetch(`${BASE}/api/config/load/${uuid}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD }), signal: AbortSignal.timeout(60000),
}).then(j);
t('login returns saved config', load?.config?.formatter_name === 'TASK151-SWAP-VERIFY', JSON.stringify(load).slice(0, 160));

const bad = await fetch(`${BASE}/api/config/load/${uuid}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: 'definitely-wrong-151' }), signal: AbortSignal.timeout(60000),
});
t('wrong password → 401', bad.status === 401, bad.status);

const upd = await fetch(`${BASE}/api/config/update/${uuid}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD, config: CFG2 }), signal: AbortSignal.timeout(60000),
}).then(j);
t('update ok (version bump)', upd?.success === true || Number(upd?.configVersion) > 0, JSON.stringify(upd).slice(0, 160));
console.log(`  configVersion after update: ${upd?.configVersion}`);

const load2 = await fetch(`${BASE}/api/config/load/${uuid}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD }), signal: AbortSignal.timeout(60000),
}).then(j);
t('re-login reflects update (sync)', load2?.config?.formatter_name === 'TASK151-UPDATED' && load2?.config?.res_2160 === 'off', JSON.stringify(load2?.config || load2).slice(0, 160));

const manifest = await fetch(`${BASE}/stremio/${uuid}/manifest.json`, { signal: AbortSignal.timeout(60000) }).then(j);
t('account manifest resolves', typeof manifest?.id === 'string', JSON.stringify({ id: manifest?.id, name: manifest?.name }).slice(0, 120));

let t1 = Date.now();
await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }), signal: AbortSignal.timeout(60000) }).then(j);
t('warm login < 2000ms', (Date.now() - t1) < 2000, `${Date.now() - t1}ms`);

console.log('\n── Phase C: per-user storage measurement ──');
const afterBytes = await dbBytes();
const delta = afterBytes - beforeBytes;
console.log(`  DB size with 1 account (2 configs written): ${fmtB(afterBytes)} | page-level delta: ${fmtB(delta)}`);

const counts = {};
for (const tbl of ['user_configs', 'trusted_uuids', 'users', 'uploads', 'upload_chunks', 'install_hints', 'version_sids', 'activity_events']) {
  try { counts[tbl] = Number(await scalar(`SELECT COUNT(*) FROM ${tbl}`)); } catch { counts[tbl] = 'absent'; }
}
console.log(`  row counts: ${JSON.stringify(counts)}`);

// per-column bytes of the account's rows (both account layers)
const uc = (await db.execute({
  sql: `SELECT LENGTH(user_uuid) u, LENGTH(password_hash) p, LENGTH(config_data) c, LENGTH(security_email) e, LENGTH(created_at)+LENGTH(updated_at) ts FROM user_configs WHERE user_uuid = ?`,
  args: [uuid],
})).rows[0];
if (uc) console.log(`  user_configs row: uuid=${uc[0]} hash=${uc[1]} config(gzip)=${uc[2]} email=${uc[3] ?? 0} ts=${uc[4]} = ${Number(uc[0]) + Number(uc[1]) + Number(uc[2]) + Number(uc[3] ?? 0) + Number(uc[4])} B`);
const uw = (await db.execute({
  sql: `SELECT LENGTH(uuid) u, LENGTH(password_hash) p, LENGTH(config) c, LENGTH(salt) s FROM users WHERE uuid = ?`,
  args: [uuid],
})).rows[0];
if (uw) console.log(`  users (Task211 compact) row: uuid=${uw[0]} bcrypt=${uw[1]} config(AES)=${uw[2]} salt=${uw[3]} = ${Number(uw[0]) + Number(uw[1]) + Number(uw[2]) + Number(uw[3])} B`);

try {
  const dbs = await db.execute(`SELECT name, SUM(pgsize) AS b FROM dbstat GROUP BY name ORDER BY b DESC`);
  console.log('  dbstat per object: ' + dbs.rows.map(r => `${r[0]}=${fmtB(Number(r[1]))}`).join(' | '));
} catch (e) { console.log('  dbstat unavailable'); }

const perUserEstimate = delta > 0 ? delta : (uc ? Number(uc[0]) + Number(uc[1]) + Number(uc[2]) + 100 : 0);
const GB5 = 5 * 1073741824;
console.log(`  → measured cost per account (incl. 2 config writes + index/btree pages): ~${fmtB(perUserEstimate)}`);
console.log(`  → users that fit in the 5GB free tier: ~${Math.floor((GB5 * 0.95) / perUserEstimate).toLocaleString()} (95% ceiling, before uploads)`);

console.log('\n── Phase D: cleanup (delete verification account) ──');
const del = await fetch(`${BASE}/api/config/delete-user/${uuid}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD }), signal: AbortSignal.timeout(60000),
});
t('delete-user 200', del.ok, `${del.status} ${JSON.stringify(await del.json().catch(() => '')).slice(0, 120)}`);
const loginGone = await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }), signal: AbortSignal.timeout(60000) });
t('deleted account cannot login', loginGone.status === 401 || loginGone.status === 404, loginGone.status);

const post = await dbBytes();
console.log(`  DB size after delete: ${fmtB(post)} (was ${fmtB(afterBytes)} with account, ${fmtB(beforeBytes)} empty)`);
const dbi2 = await fetch(`${BASE}/debug/userstore`, { signal: AbortSignal.timeout(30000) }).then(j);
console.log(`  prod userstore after cleanup: users=${dbi2?.users} accounts=${dbi2?.accounts} trusted=${dbi2?.trusted}`);

console.log(`\nRESULT ${pass}/${pass + fail}`);
console.log(`TASK151_SWAP ${fail ? 'FAILED' : 'ALL_OK'}`);
process.exit(fail ? 1 : 0);
