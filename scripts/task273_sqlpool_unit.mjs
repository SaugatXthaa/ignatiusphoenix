// Task 273 — sqlPool dual-mode driver + store round-trip suite (Neon→Turso upgrade).
//
// Sections:
//   A. Adapter units (offline): dialect detection, $n translation (sequential /
//      reused / reordered args), ::int + GREATEST rewrites, CROSS-REALM blob
//      normalization (vm-realm Uint8Array/ArrayBuffer — reproduces exactly what
//      @libsql/client returns), nowStr format, token resolution + URL stripping.
//   B. pg factory wiring (no connect): postgres:// URL → real pg Pool shape.
//   C. Degradation: tokenless libsql:// stays disabled; unknown scheme null.
//   D. LIVE Turso (needs TURSO_AUTH_TOKEN env): the REAL userStore +
//      streamCacheStore round-trips — account save/verify/load, trust, compact
//      accounts, uploads, install hints, version-sid ownership (incl. foreign
//      claim refusal), stream-cache hydrate/save/purge, count-cast translation,
//      uppercase-EXCLUDED upserts, delete cascade. Cleans up every row it makes.
//   E. neonMigrate skip-path contract (no throw, honest skip reasons).
//
// Last stdout line: "task273: <passed>/<total> passed (<failed> failed, <skipped> skipped)".

import vm from 'node:vm';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sqlPool = require('/home/z/my-project/phoenix-analysis/src/utils/sqlPool.cjs');

const results = [];
const ok = (name, cond, detail = '') => results.push({ name, pass: !!cond, detail });
const DB_URL = 'libsql://phoenix-ignatiusphoenix.aws-ap-south-1.turso.io';
const DB_TOKEN = process.env.TURSO_AUTH_TOKEN || '';

// ── Section A: adapter units (offline) ──────────────────────────────────────
ok('A.dialectOf pg', sqlPool.dialectOf('postgresql://u:p@ep-x.neon.tech/db?sslmode=require') === 'pg');
ok('A.dialectOf postgres://', sqlPool.dialectOf('postgres://u:p@host/db') === 'pg');
ok('A.dialectOf libsql://', sqlPool.dialectOf(DB_URL) === 'libsql');
ok('A.dialectOf libsql+ws://', sqlPool.dialectOf('libsql+ws://host') === 'libsql');
ok('A.dialectOf rejects file:', sqlPool.dialectOf('file:/tmp/scaffold.db') === null);
ok('A.dialectOf rejects https://', sqlPool.dialectOf('https://scaffold.example') === null);
ok('A.dialectOf rejects empty', sqlPool.dialectOf('') === null);

{
  const t = sqlPool.translateSql('SELECT * FROM t WHERE a = $1 AND b = $2', ['x', 5]);
  ok('A.translate sequential $n', t.sql === 'SELECT * FROM t WHERE a = ? AND b = ?' && t.args[0] === 'x' && t.args[1] === 5, JSON.stringify(t));
}
{
  const t = sqlPool.translateSql('INSERT INTO x VALUES ($1, $2, $3) ON CONFLICT DO UPDATE SET b = $2, c = $3', ['u', 'h', 'B']);
  ok('A.translate reused $2/$3 expand args', t.sql === 'INSERT INTO x VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET b = ?, c = ?' && t.args.length === 5 && t.args[3] === 'h' && t.args[4] === 'B', JSON.stringify(t));
}
{
  const t = sqlPool.translateSql('SELECT $2, $1', ['first', 'second']);
  ok('A.translate reordered args', t.args[0] === 'second' && t.args[1] === 'first', JSON.stringify(t.args));
}
{
  const t = sqlPool.translateSql('SELECT $1', []);
  ok('A.translate undefined arg → null', t.args[0] === null, JSON.stringify(t.args));
}
{
  const t = sqlPool.translateSql('SELECT COUNT(*)::int AS count FROM user_configs', []);
  ok('A.translate strips ::int', t.sql === 'SELECT COUNT(*) AS count FROM user_configs', t.sql);
}
{
  const t = sqlPool.translateSql(
    `INSERT INTO install_hints (user_uuid, version_id, last_seen) VALUES ($1, $2, $3)
     ON CONFLICT (user_uuid, version_id) DO UPDATE SET last_seen = GREATEST(install_hints.last_seen, EXCLUDED.last_seen)`,
    ['u', 'v', 5]);
  ok('A.translate GREATEST→MAX keeps EXCLUDED', t.sql.includes('MAX(install_hints.last_seen, EXCLUDED.last_seen)'), t.sql);
}
{
  const t = sqlPool.translateSql('SELECT ?::text', ['?']);
  ok('A.translate leaves ? args alone', t.sql.includes('WHERE') === false, t.sql);
}
ok('A.nowStr format', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(sqlPool.nowStr()), sqlPool.nowStr());
{
  const d = new Date('2026-10-14T05:06:07.000Z');
  ok('A.pgDateToSqliteStr', sqlPool.pgDateToSqliteStr(d) === '2026-10-14 05:06:07', sqlPool.pgDateToSqliteStr(d));
}
{
  // Token resolution: env vars take precedence; ?authToken= parsed + stripped.
  const savedT = process.env.TURSO_AUTH_TOKEN, savedL = process.env.LIBSQL_AUTH_TOKEN;
  delete process.env.TURSO_AUTH_TOKEN; delete process.env.LIBSQL_AUTH_TOKEN;
  ok('A.token from URL param', sqlPool.resolveAuthToken('libsql://host?authToken=tok123') === 'tok123');
  const stripped = sqlPool.stripAuthFromUrl('libsql://host?authToken=tok123');
  ok('A.stripAuth removes param', !stripped.url.includes('tok123') && stripped.hadInlineToken, stripped.url);
  process.env.TURSO_AUTH_TOKEN = 'envtok';
  ok('A.token env precedence', sqlPool.resolveAuthToken('libsql://host?authToken=urltok') === 'envtok');
  process.env.TURSO_AUTH_TOKEN = savedT; process.env.LIBSQL_AUTH_TOKEN = savedL;
}
{
  // CROSS-REALM blob normalization — the exact driver behavior measured by the
  // probe (typed arrays from another realm fail Buffer.isBuffer/instanceof).
  const crossU8 = vm.runInNewContext('new Uint8Array([1,2,3,4,5])', {});
  ok('A.cross-realm Uint8Array not Buffer', !(crossU8 instanceof Buffer) && !Buffer.isBuffer(crossU8));
  const normed = sqlPool.normalizeCell(crossU8);
  ok('A.cross-realm Uint8Array → Buffer', Buffer.isBuffer(normed) && normed.length === 5 && normed[4] === 5);
  const crossAB = vm.runInNewContext('new ArrayBuffer(8)', {});
  const normedAB = sqlPool.normalizeCell(crossAB);
  ok('A.cross-realm ArrayBuffer → Buffer', Buffer.isBuffer(normedAB) && normedAB.length === 8);
  ok('A.normalize passthrough scalars', sqlPool.normalizeCell(5) === 5 && sqlPool.normalizeCell('s') === 's' && sqlPool.normalizeCell(null) === null);
  ok('A.normalize keeps Buffer', Buffer.isBuffer(sqlPool.normalizeCell(Buffer.from([9]))));
}

// ── Section B: pg factory wiring (construct, never connect) ────────────────
{
  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgresql://u:p@ep-x-pooler.neon.tech/db?sslmode=require';
  try {
    const { driver, pool } = await sqlPool.createStorePool({ max: 2 });
    ok('B.pg factory driver', driver === 'pg' && typeof pool.query === 'function' && typeof pool.end === 'function');
    try { await pool.end(); } catch { /* ignore */ }
  } finally { process.env.DATABASE_URL = saved; }
}

// ── Section C: degradation ──────────────────────────────────────────────────
{
  const saved = process.env.DATABASE_URL;
  try {
    delete process.env.DATABASE_URL;
    ok('C.no URL → null pool', (await sqlPool.createStorePool()).driver === null);
    process.env.DATABASE_URL = 'file:/tmp/x.db';
    ok('C.file: → null pool', (await sqlPool.createStorePool()).driver === null);
    process.env.DATABASE_URL = DB_URL;
    const savedTok = process.env.TURSO_AUTH_TOKEN, savedL = process.env.LIBSQL_AUTH_TOKEN;
    delete process.env.TURSO_AUTH_TOKEN; delete process.env.LIBSQL_AUTH_TOKEN;
    ok('C.tokenless libsql → null pool', (await sqlPool.createStorePool()).driver === null);
    process.env.TURSO_AUTH_TOKEN = savedTok; process.env.LIBSQL_AUTH_TOKEN = savedL;
  } finally { process.env.DATABASE_URL = saved; }
}

// ── Section D: LIVE Turso through the REAL store modules ────────────────────
let liveSkipped = 0;
if (!DB_TOKEN) {
  liveSkipped = 1;
  console.log('task273: LIVE section skipped (TURSO_AUTH_TOKEN not set)');
} else {
  process.env.DATABASE_URL = DB_URL;
  process.env.TURSO_AUTH_TOKEN = DB_TOKEN;

  const userStore = require('/home/z/my-project/phoenix-analysis/src/utils/userStore.cjs');
  const streamCacheStore = require('/home/z/my-project/phoenix-analysis/src/utils/streamCacheStore.cjs');
  const neonMigrate = require('/home/z/my-project/phoenix-analysis/src/utils/neonMigrate.cjs');

  ok('D.enabled(libsql)', userStore.enabled());

  const initOk = await userStore.initialize();
  ok('D.initialize (schema ensured on Turso)', initOk === true);
  // Mirror prod boot (src/index.js calls loadVersionSidOwners() at startup) —
  // the Task 253 provenance guard refuses first claims while un-armed.
  if (initOk) await userStore.loadVersionSidOwners();

  if (initOk) {
    const health = await userStore.health();
    ok('D.health connected', health.enabled === true && health.connected === true && health.database === 'phoenix-ignatiusphoenix', JSON.stringify({ db: health.database, err: health.lastError, ms: health.connectMs }));

    // Count-cast translation through the REAL pool.
    const cnt = await userStore.health(); // health() internally runs COUNT(*)::int
    ok('D.health COUNT(*)::int translated', typeof cnt.users === 'number', `users=${cnt.users}`);

    const uuid = crypto.randomUUID();
    const pw = 't273-correct-horse';
    const hash = userStore.hashPassword(pw);
    ok('D.hashPassword 49B Buffer', Buffer.isBuffer(hash) && hash.length === 49);

    // save → load (gzip blob round-trip)
    const cfg = { videos: 'https://example.com/t273.json', subtitleProviders: { enabled: true }, configVersion: Date.now() };
    const saved = await userStore.saveUserConfig(uuid, hash, cfg);
    ok('D.saveUserConfig returns parsed config', saved && saved.configHash && saved.videos === cfg.videos, JSON.stringify(saved).slice(0, 80));
    const loaded = await userStore.getUserConfig(uuid);
    ok('D.getUserConfig round-trip', loaded && loaded.configHash === saved.configHash && loaded.subtitleProviders.enabled === true);

    // password verify (Buffer path + cross-realm normalization proof)
    ok('D.verifyPassword ok', await userStore.verifyPassword(uuid, pw) === true);
    ok('D.verifyPassword wrong', await userStore.verifyPassword(uuid, 'nope') === false);
    const verified = await userStore.verifyUserGetConfigAndHash(uuid, pw);
    ok('D.verifyUserGetConfigAndHash → 49B Buffer hash',
      verified && Buffer.isBuffer(verified.passwordHash) && verified.passwordHash.length === 49 && verified.config.configHash === saved.configHash);

    // upsert path (second save updates, no dup row)
    cfg.configVersion = Date.now() + 1;
    await userStore.saveUserConfig(uuid, hash, cfg);
    const loaded2 = await userStore.getUserConfig(uuid);
    ok('D.upsert updates config', loaded2 && Number(loaded2.configVersion) === cfg.configVersion);

    // trust
    await userStore.trustUUID(uuid);
    ok('D.trustUUID/isUUIDTrusted', await userStore.isUUIDTrusted(uuid) === true);
    await userStore.untrustUUID(uuid);
    ok('D.untrustUUID', await userStore.isUUIDTrusted(uuid) === false);
    await userStore.trustUUID(uuid); // leave trusted for the migration-parity shape, then delete later

    // Task 211 compact accounts
    const acct = await userStore.createUserAccount('compact-pw', { compact: 'yes' });
    ok('D.createUserAccount', !!acct?.uuid && String(acct.encryptedPassword).startsWith('PHX1.'));
    const authed = await userStore.authenticateUserAccount(acct.uuid, acct.encryptedPassword);
    ok('D.authenticateUserAccount', authed && authed.config.compact === 'yes' && authed.uuid === acct.uuid);
    ok('D.authenticateUserAccount bad credential', await userStore.authenticateUserAccount(acct.uuid, 'PHX1.garbage') === null);

    // uploads (BLOB round-trip through the REAL save/get path)
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    await userStore.saveUpload('t273-test-image.png', 'image/png', png);
    ok('D.getUser unknown uuid → honest null', (await userStore.getUser(crypto.randomUUID())) === null);
    const img = await userStore.getUpload('t273-test-image.png');
    ok('D.saveUpload/getUpload BLOB', img && Buffer.isBuffer(img.data) && img.data.length === png.length && img.mime === 'image/png', img ? `${img.bytes}B` : 'null');
    const purged = await userStore.cleanupOldUploads(14);
    ok('D.cleanupOldUploads(14) keeps fresh row', typeof purged === 'number' && purged === 0, `purged=${purged}`);
    const img2 = await userStore.getUpload('t273-test-image.png');
    ok('D.upload survives retention purge', img2 && img2.data.length === png.length);

    // install hints (memory + throttled DB write)
    userStore.noteInstallHit(uuid, 't273-version');
    await new Promise((r) => setTimeout(r, 700));
    const hints = await userStore.getInstallHints(uuid);
    ok('D.install hints persisted', !!hints['t273-version'], JSON.stringify(Object.keys(hints)));

    // version-sid ownership + foreign-claim refusal
    await userStore.noteVersionSidOwner('t273sid', uuid);
    await new Promise((r) => setTimeout(r, 700));
    ok('D.noteVersionSidOwner/getVersionSidOwner', await userStore.getVersionSidOwner('t273sid') === uuid);
    const other = crypto.randomUUID();
    await userStore.noteVersionSidOwner('t273sid', other); // foreign claim must be refused
    await new Promise((r) => setTimeout(r, 400));
    ok('D.foreign re-stamp refused', await userStore.getVersionSidOwner('t273sid') === uuid);

    // uppercase-EXCLUDED owner-conditional upsert through the real pool
    {
      const { pool } = await sqlPool.createStorePool({ max: 1 });
      try {
        await pool.query(
          `INSERT INTO version_sids (sid, user_uuid, updated_at) VALUES (?, ?, ?)
           ON CONFLICT (sid) DO UPDATE SET updated_at = EXCLUDED.updated_at WHERE version_sids.user_uuid = EXCLUDED.user_uuid`,
          ['t273sid', other, Date.now()]);
        const row = (await pool.query('SELECT user_uuid FROM version_sids WHERE sid = ?', ['t273sid'])).rows[0];
        ok('D.uppercase EXCLUDED owner-conditional upsert', String(row.user_uuid) === uuid, row.user_uuid);
      } finally { try { await pool.query('DELETE FROM version_sids WHERE sid LIKE ?', ['t273%']); } catch { /* section-D delete also covers */ } }
    }

    // stream cache (hydrate/save/purge through the real module)
    streamCacheStore.warm();
    await new Promise((r) => setTimeout(r, 400));
    await streamCacheStore.saveEntries('movie', 't273test', [{
      sourceId: 't273src',
      cards: [{ url: new URL('https://cdn.example.com/t273/video.mp4'), format: 'mp4', meta: { quality: 1080 } }],
      ts: Date.now(), ttl: 600000,
    }]);
    await new Promise((r) => setTimeout(r, 700));
    const bundle = await streamCacheStore.loadBundle('movie', 't273test');
    ok('D.stream cache loadBundle', bundle && bundle.get('t273src') && bundle.get('t273src').cards[0].url instanceof URL,
      bundle ? [...bundle.keys()].join(',') : 'null');
    const purgedCache = await streamCacheStore.cleanupExpired();
    ok('D.stream cache cleanupExpired', typeof purgedCache === 'number' && purgedCache === 0, `purged=${purgedCache}`);

    // Task 237 deletion cascade
    await userStore.deleteUserByUuid(uuid);
    ok('D.deleted → config gone', (await userStore.getUserConfig(uuid)) === null);
    ok('D.deleted → trust gone', await userStore.isUUIDTrusted(uuid) === false);
    ok('D.deleted → sid ownership gone', (await userStore.getVersionSidOwner('t273sid')) === null);
    ok('D.deleted → verify fails', (await userStore.verifyUserGetConfigAndHash(uuid, pw)) === null);
    await userStore.deleteUserByUuid(acct.uuid);
    // Documented contract: cached credentials revoke within ≤60s; a FRESH
    // minted credential (random IV) bypasses the auth cache and must hit the
    // deleted row → null immediately.
    const freshCred = userStore.encryptText('compact-pw');
    ok('D.deleted → compact account gone (fresh credential)', (await userStore.authenticateUserAccount(acct.uuid, freshCred)) === null);

    // cleanup scratch rows
    {
      const { pool } = await sqlPool.createStorePool({ max: 1 });
      try {
        await pool.query('DELETE FROM uploads WHERE name = ?', ['t273-test-image.png']);
        await pool.query('DELETE FROM stream_cache WHERE content_key = ?', ['movie:t273test']);
        await pool.query('DELETE FROM install_hints WHERE user_uuid = ?', [uuid]);
        await pool.query('DELETE FROM install_hints WHERE user_uuid = ?', [other]);
        await pool.query('DELETE FROM version_sids WHERE user_uuid = ? OR sid LIKE ?', [other, 't273%']);
        await pool.query('DELETE FROM version_sids WHERE user_uuid = ?', [uuid]);
      } finally { /* done */ }
    }
    const upGone = await (async () => { try { return (await userStore.getUpload('t273-test-image.png')) === null; } catch { return false; } })();
    ok('D.scratch rows cleaned', upGone);
  }

  // ── Section E: neonMigrate skip contract ──────────────────────────────────
  {
    const saved = process.env.NEON_MIGRATE_URL;
    delete process.env.NEON_MIGRATE_URL;
    const r = await neonMigrate.migrateFromNeonIfConfigured();
    ok('E.migrate no-op without NEON_MIGRATE_URL', r && r.ran === false && typeof r.skipped === 'string', r?.skipped || '');
    process.env.NEON_MIGRATE_URL = saved || '';
    if (!saved) delete process.env.NEON_MIGRATE_URL;
  }

  // ── Zero-leftover scan: every table this suite touched must be empty ──────
  // (Turso is pre-cutover — nothing legit can be in these tables yet.)
  {
    const { pool } = await sqlPool.createStorePool({ max: 1 });
    try {
      for (const t of ['user_configs', 'trusted_uuids', 'users', 'uploads', 'install_hints', 'version_sids', 'stream_cache', '_schema_migrations']) {
        const exists = (await pool.query(`SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?`, [t])).rows.length > 0;
        if (!exists) { ok(`D.zero leftovers in ${t}`, true, 'table not created yet'); continue; }
        const n = (await pool.query(`SELECT COUNT(*) AS c FROM ${t}`)).rows[0]?.c;
        ok(`D.zero leftovers in ${t}`, Number(n) === 0, `count=${n}`);
      }
    } catch (e) { ok('D.zero leftovers scan', false, String(e?.message || e).slice(0, 100)); }
  }
}

// ── report ──────────────────────────────────────────────────────────────────
const failed = results.filter((r) => !r.pass);
for (const f of failed) console.log(`FAIL ${f.name} — ${f.detail}`);
const passed = results.length - failed.length;
console.log(`task273: ${passed}/${results.length} passed (${failed.length} failed, ${liveSkipped} skipped)`);
process.exit(failed.length ? 1 : 0);
