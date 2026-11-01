// Task 434 — INACTIVITY PRUNE unit/integration suite.
// Owner order: "Create a automatically delete inactive user configurations uuid
// credentials with their config versions and their all configurations files and
// everything from the database … only delete config versions together with
// their main uuid if their main uuid is inactive for more than 30 days."
//
// Runs against a REAL local SQLite file database (the Task-274 file: rung of
// sqlPool) so every layer is exercised: the anchor merge, the horizon math,
// the Danger-Zone deletion ritual (both account tables + trusted_uuids +
// install_hints + activity_events + version_sids + sync-store sids), the
// orphan sweep, the post-delete VACUUM, and the retention coupling
// (hint/sid retention never shorter than horizon + 7).
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';

let pass = 0, fail = 0;

process.env.DATABASE_URL = `file:///tmp/task434-prune-${process.pid}.db`;
process.env.SECRET_KEY = 'task434-prune-test-secret-key';
delete process.env.PRUNE_INTERVAL;
delete process.env.PRUNE_MAX_DAYS;
delete process.env.INSTALL_HINT_RETENTION_DAYS;
delete process.env.VERSION_SID_RETENTION_DAYS;

const ROOT = new URL('..', import.meta.url).pathname;
const { default: userStore } = await import(pathToFileURL(ROOT + 'src/utils/userStore.cjs'));
const configSync = (await import(pathToFileURL(ROOT + 'src/utils/configSync.cjs'))).default;

const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();
const daysAgoText = (d) => new Date(now - d * DAY).toISOString().slice(0, 19).replace('T', ' ');
const daysAgoMs = (d) => now - d * DAY;

const results = [];
const ok = (cond, msg) => { results.push([!!cond, msg]); if (!cond) fail++; else pass++; };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (got ${JSON.stringify(a)})`);

const db = createClient({ url: process.env.DATABASE_URL });
const q = async (sql, args = []) => (await db.execute({ sql, args })).rows;
const count = async (sql, args = []) => Number((await q(sql, args))[0]?.c ?? 0);

// ── boot the store (creates every table) ─────────────────────────────────────
ok(await userStore.initialize(), 'store initializes on a fresh file DB');

const U = {
  inactive: 'a0000000-0000-4000-8000-000000000001', // stale everywhere → DELETED
  activeHint: 'a0000000-0000-4000-8000-000000000002', // fresh hint, ancient version → KEPT WHOLE
  freshSave: 'a0000000-0000-4000-8000-000000000003', // fresh config save → KEPT
  newborn: 'a0000000-0000-4000-8000-000000000004', // created_at now, no anchors → KEPT
  usersOnly: 'a0000000-0000-4000-8000-000000000005', // compact-layer row, stale birth → DELETED
  undated: 'a0000000-0000-4000-8000-000000000006', // NULL updated_at, no anchors → KEPT (unprovable)
};

// Fixtures: real config blobs (valid gzip) via the store, then backdate.
for (const u of [U.inactive, U.activeHint, U.freshSave, U.undated]) {
  await userStore.saveUserConfig(u, Buffer.from('phx2'), {
    sub_langs_primary: 'en', local_versions: u === U.inactive ? [{ id: 'task434v1' }] : [],
  });
}
await q(`UPDATE user_configs SET updated_at = ? WHERE user_uuid = ?`, [daysAgoText(40), U.inactive]);
await q(`UPDATE user_configs SET updated_at = ? WHERE user_uuid = ?`, [daysAgoText(2), U.freshSave]);
await q(`UPDATE user_configs SET updated_at = '' WHERE user_uuid = ?`, [U.undated]); // un-datable (NOT NULL column — empty text)
await q(`UPDATE user_configs SET created_at = ? WHERE user_uuid = ?`, [daysAgoText(40), U.inactive]);

// The active account's ancient version sid (the "active uuid keeps old
// versions" rule) — bridged 400 days ago, owner STILL active via hints.
await q(`INSERT INTO version_sids (sid, user_uuid, updated_at) VALUES (?,?,?)`, ['task434v2', U.activeHint, daysAgoMs(400)]);
// The inactive account's durable version sid + a pre-seeded sync-store snapshot.
await q(`INSERT INTO version_sids (sid, user_uuid, updated_at) VALUES (?,?,?)`, ['task434v3', U.inactive, daysAgoMs(41)]);
configSync.setConfig('task434v1', { marker: 'embedded' }, { verified: true });
configSync.setConfig('task434v3', { marker: 'durable-map' }, { verified: true });
configSync.setConfig(userStore.sidForUuid(U.inactive), { marker: 'account-sid' }, { verified: true });
configSync.setConfig(userStore.sidForUuid(U.activeHint), { marker: 'active-account-sid' }, { verified: true });

// Anchors: the inactive account's last gasp was a stream fetch 40 days ago;
// the active account streamed 1 day ago.
await q(`INSERT INTO install_hints (user_uuid, version_id, last_seen) VALUES (?,?,?)`, [U.inactive, '__main__', daysAgoMs(40)]);
await q(`INSERT INTO install_hints (user_uuid, version_id, last_seen) VALUES (?,?,?)`, [U.activeHint, '__main__', daysAgoMs(1)]);
await q(`INSERT INTO trusted_uuids (user_uuid, trusted_at) VALUES (?,?)`, [U.inactive, daysAgoText(40)]);
await q(`INSERT INTO trusted_uuids (user_uuid, trusted_at) VALUES (?,?)`, [U.activeHint, daysAgoText(40)]); // trust 40d ago — hint 1d ago still wins
await q(`INSERT INTO activity_events (uuid, kind, m, t) VALUES (?,?,?,?)`, [U.inactive, 'settings', 'old push', daysAgoMs(45)]);

// users-only account (compact layer never mirrored): stale birth, no other anchors.
await q(`INSERT INTO users (uuid, password_hash, config, salt, created_at) VALUES (?,?,?,?,?)`,
  [U.usersOnly, 'x', userStore.encryptText('{}'), 'ab', daysAgoText(60)]);
// newborn account in the v2 table: birth NOW, no activity yet.
await q(`INSERT INTO users (uuid, password_hash, config, salt, created_at) VALUES (?,?,?,?,?)`,
  [U.newborn, 'x', userStore.encryptText('{}'), 'cd', daysAgoText(0)]);
// orphan sid: owner gone from both account tables, older than the horizon.
await q(`INSERT INTO version_sids (sid, user_uuid, updated_at) VALUES (?,?,?)`, ['task434orph', 'b0000000-0000-4000-8000-000000000009', daysAgoMs(50)]);
// fresh orphan sid: owner gone, but WITHIN the horizon — must survive.
await q(`INSERT INTO version_sids (sid, user_uuid, updated_at) VALUES (?,?,?)`, ['task434orph2', 'b0000000-0000-4000-8000-000000000008', daysAgoMs(5)]);

// ── env parsing ──────────────────────────────────────────────────────────────
eq(userStore.pruneIntervalSeconds(), 86400, 'PRUNE_INTERVAL default = 86400s (1 day)');
process.env.PRUNE_INTERVAL = '3600'; eq(userStore.pruneIntervalSeconds(), 3600, 'PRUNE_INTERVAL=3600 → hourly checks');
process.env.PRUNE_INTERVAL = '5'; eq(userStore.pruneIntervalSeconds(), 60, 'PRUNE_INTERVAL=5 floored to 60s (no hot loop)');
process.env.PRUNE_INTERVAL = '0'; eq(userStore.pruneIntervalSeconds(), 0, 'PRUNE_INTERVAL=0 is the kill switch');
process.env.PRUNE_INTERVAL = 'abc'; eq(userStore.pruneIntervalSeconds(), 86400, 'PRUNE_INTERVAL=garbage → default (never silently disabled)');
process.env.PRUNE_INTERVAL = '-3'; eq(userStore.pruneIntervalSeconds(), 86400, 'PRUNE_INTERVAL negative → default');
delete process.env.PRUNE_INTERVAL;
eq(userStore.pruneMaxDays(), 30, 'PRUNE_MAX_DAYS default = 30');
process.env.PRUNE_MAX_DAYS = '90'; eq(userStore.pruneMaxDays(), 90, 'PRUNE_MAX_DAYS=90 honored');
process.env.PRUNE_MAX_DAYS = '0'; eq(userStore.pruneMaxDays(), 30, 'PRUNE_MAX_DAYS=0 refused (0 would mean prune-everything)');
process.env.PRUNE_MAX_DAYS = 'junk'; eq(userStore.pruneMaxDays(), 30, 'PRUNE_MAX_DAYS garbage → default');
process.env.PRUNE_MAX_DAYS = '2'; eq(userStore.pruneMaxDays(), 2, 'PRUNE_MAX_DAYS=2 honored (floor 1)');
process.env.PRUNE_MAX_DAYS = '0.5'; eq(userStore.pruneMaxDays(), 1, 'PRUNE_MAX_DAYS floored at 1 day');
delete process.env.PRUNE_MAX_DAYS;

// ── guards ───────────────────────────────────────────────────────────────────
const oldUrl = process.env.DATABASE_URL;
process.env.DATABASE_URL = '';
eq((await userStore.pruneInactiveUsers()).skipped, 'store-disabled', 'prune skips honestly when the store is disabled');
process.env.DATABASE_URL = oldUrl;
// (the enabled-store path is proven by THE RUN below — a guard probe here
// would itself be a destructive pass over the fixtures)

// ── THE RUN (default horizon 30d) ────────────────────────────────────────────
const r = await userStore.pruneInactiveUsers();
eq(r.skipped, undefined, 'run executes');
eq(r.pruned, 2, `exactly the two stale uuids deleted (got ${JSON.stringify(r.victims)})`);
eq(r.victims.map((v) => v.uuid).sort(), [U.inactive, U.usersOnly].sort(), 'the victims are the inactive + users-only accounts');
eq(r.kept, 4, 'the four anchored/new accounts kept');

// Deleted: every row in every per-account table.
eq(await count(`SELECT COUNT(*) AS c FROM user_configs WHERE user_uuid = ?`, [U.inactive]), 0, 'user_configs row gone (credentials)');
eq(await count(`SELECT COUNT(*) AS c FROM users WHERE uuid = ?`, [U.inactive]), 0, 'users row absent');
eq(await count(`SELECT COUNT(*) AS c FROM trusted_uuids WHERE user_uuid = ?`, [U.inactive]), 0, 'trusted_uuids rows gone');
eq(await count(`SELECT COUNT(*) AS c FROM install_hints WHERE user_uuid = ?`, [U.inactive]), 0, 'install_hints rows gone');
eq(await count(`SELECT COUNT(*) AS c FROM activity_events WHERE uuid = ?`, [U.inactive]), 0, 'activity_events rows gone');
eq(await count(`SELECT COUNT(*) AS c FROM version_sids WHERE user_uuid = ?`, [U.inactive]), 0, 'version_sids rows gone (config versions die WITH the uuid)');
eq(configSync.getConfig('task434v1'), null, 'embedded-version sync-store snapshot purged');
eq(configSync.getConfig('task434v3'), null, 'durable-map version sync-store snapshot purged');
eq(configSync.getConfig(userStore.sidForUuid(U.inactive)), null, 'the account\'s own sync-store entry purged');
ok(typeof r.vacuum === 'string' && r.vacuum.length > 0, `post-delete VACUUM ran (${r.vacuum})`);

// Kept: the ACTIVE uuid keeps EVERYTHING — including a 400-day-old version.
eq(await count(`SELECT COUNT(*) AS c FROM user_configs WHERE user_uuid = ?`, [U.activeHint]), 1, 'active uuid survives (fresh hint beats the 40d-old trust row)');
eq(await count(`SELECT COUNT(*) AS c FROM version_sids WHERE sid = 'task434v2'`), 1, 'an ACTIVE uuid keeps its 400-day-old config version');
eq(configSync.getConfig(userStore.sidForUuid(U.activeHint))?.marker, 'active-account-sid', 'active uuid sync-store entry untouched');
eq(await count(`SELECT COUNT(*) AS c FROM user_configs WHERE user_uuid = ?`, [U.freshSave]), 1, 'fresh-save uuid survives');
eq(await count(`SELECT COUNT(*) AS c FROM users WHERE uuid = ?`, [U.newborn]), 1, 'newborn uuid survives (birth is an anchor)');
eq(await count(`SELECT COUNT(*) AS c FROM user_configs WHERE user_uuid = ?`, [U.undated]), 1, 'undated uuid survives (never delete what cannot be dated)');

// Orphan sweep: stale orphan gone, fresh orphan kept.
eq(await count(`SELECT COUNT(*) AS c FROM version_sids WHERE sid = 'task434orph'`), 0, 'stale orphan version_sids row swept');
eq(await count(`SELECT COUNT(*) AS c FROM version_sids WHERE sid = 'task434orph2'`), 1, 'fresh orphan version_sids row kept');
eq(r.orphanSids, 1, `orphan sweep reported (got ${r.orphanSids})`);

// A second pass is a clean no-op (and must NOT run a vacuum).
const r2 = await userStore.pruneInactiveUsers();
eq(r2.pruned, 0, 'second pass prunes nothing');
eq(r2.vacuum, undefined, 'no-op pass skips the vacuum');
eq(r2.candidates, 4, 'second pass sees the four survivors');

// ── horizon override (env-driven semantics) ─────────────────────────────────
process.env.PRUNE_MAX_DAYS = '3'; // freshSave is idle 2d < 3d horizon → kept (text stamps are second-precision, so the exact boundary is not representable)
const r3 = await userStore.pruneInactiveUsers();
eq(await count(`SELECT COUNT(*) AS c FROM user_configs WHERE user_uuid = ?`, [U.freshSave]), 1, '2d-idle account kept at a 3-day horizon');
process.env.PRUNE_MAX_DAYS = '1'; // now 2d idle > 1d horizon → deletable
const r4 = await userStore.pruneInactiveUsers();
eq(r4.pruned, 1, 'tightening the horizon to 1d prunes the 2d-idle account');
eq(await count(`SELECT COUNT(*) AS c FROM install_hints WHERE user_uuid = ?`, [U.activeHint]), 1, 'the 1d-fresh hint account still survives');
delete process.env.PRUNE_MAX_DAYS;

// ── retention coupling: anchors outlive the horizon ─────────────────────────
await q(`INSERT INTO install_hints (user_uuid, version_id, last_seen) VALUES (?,?,?)`, [U.freshSave, 'hintA', daysAgoMs(33)]); // > old 30d retention, < horizon+7
await q(`INSERT INTO install_hints (user_uuid, version_id, last_seen) VALUES (?,?,?)`, [U.freshSave, 'hintB', daysAgoMs(40)]); // older than horizon+7
await userStore.cleanupOldUploads(); // default INSTALL_HINT_RETENTION_DAYS=30, PRUNE_MAX_DAYS=30 → 37
eq(await count(`SELECT COUNT(*) AS c FROM install_hints WHERE version_id = 'hintA'`), 1, '33d-old hint SURVIVES (retention extended to horizon+7=37d — the anchor outlives the prune)');
eq(await count(`SELECT COUNT(*) AS c FROM install_hints WHERE version_id = 'hintB'`), 0, '40d-old hint swept (beyond horizon+7)');
process.env.INSTALL_HINT_RETENTION_DAYS = '0'; // explicit disable stays disabled
await q(`INSERT INTO install_hints (user_uuid, version_id, last_seen) VALUES (?,?,?)`, [U.freshSave, 'hintC', daysAgoMs(400)]);
await userStore.cleanupOldUploads();
eq(await count(`SELECT COUNT(*) AS c FROM install_hints WHERE version_id = 'hintC'`), 1, 'INSTALL_HINT_RETENTION_DAYS=0 keeps its disable semantics');
delete process.env.INSTALL_HINT_RETENTION_DAYS;
// version_sids retention coupling: 100d row swept at default 90 (>= horizon+7=37 → 90 stays)
await q(`INSERT INTO version_sids (sid, user_uuid, updated_at) VALUES (?,?,?)`, ['task434ret', U.freshSave, daysAgoMs(100)]);
await userStore.cleanupOldUploads();
eq(await count(`SELECT COUNT(*) AS c FROM version_sids WHERE sid = 'task434ret'`), 0, 'version_sids retention still sweeps at its own 90d default');
// and a 40d row survives (40 < 90) even though the old prune would never see it
await q(`INSERT INTO version_sids (sid, user_uuid, updated_at) VALUES (?,?,?)`, ['task434ret2', U.freshSave, daysAgoMs(40)]);
await userStore.cleanupOldUploads();
eq(await count(`SELECT COUNT(*) AS c FROM version_sids WHERE sid = 'task434ret2'`), 1, '40d version_sids row survives its 90d retention');

// ── wire needles (static, the task269 style) ────────────────────────────────
const { readFileSync } = await import('node:fs');
const store = readFileSync(ROOT + 'src/utils/userStore.cjs', 'utf8');
const idx = readFileSync(ROOT + 'src/index.js', 'utf8');
ok(store.includes('PRUNE_INTERVAL') && store.includes('PRUNE_MAX_DAYS'), 'both env vars are read in the store');
ok(idx.includes('userStore.startPruneLoop('), 'index.js arms the prune loop at boot');
ok(store.includes("require('./configSync.cjs').deleteConfig(sid)"), 'the prune purges sync-store sids (the Danger-Zone ritual)');
ok(store.includes('storageMaintenance({ full: true })'), 'the prune reclaims space with a full vacuum after deletions');
ok(/DELETE FROM version_sids WHERE updated_at < \?[\s\S]*NOT IN \(SELECT user_uuid FROM user_configs\)/.test(store), 'the orphan-sid sweep never touches a live account');

let failed = 0;
for (const [p, msg] of results) { if (!p) { console.log(`FAIL ${msg}`); failed++; } }
console.log(JSON.stringify({ suite: 'task434_prune_unit', pass: results.length - failed, fail: failed }));
process.exit(failed ? 1 : 0);
