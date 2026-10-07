// Task 200/202 — userStore logic tests with a hermetic in-memory Pool.
//
// Why a fake pool: this environment has no real Postgres and the injected
// DATABASE_URL is a file:/ scaffold placeholder (the store correctly rejects
// it). The fake implements EXACTLY the SQL surface userStore.cjs uses, so the
// REAL store code (v2 password codec, gzip config codec, verify semantics,
// legacy upgrade, update-route hash-reuse contract) is exercised end-to-end
// without a database server.
//
// Proves (Task 202 v2 storage redesign):
//  1. hashPassword produces the 49B v2 bytea [ver=1][salt16][sha256-32]
//  2. saveUserConfig + verifyUserGetConfigAndHash round-trip (config + hash)
//  3. wrong password → null (no leak)
//  4. config_data is stored GZIPPED (magic 1f 8b) and smaller than raw JSON
//  5. legacy bare-SHA-256 hex hash verifies + transparently upgrades to v2
//     (returned passwordHash is the EFFECTIVE v2 buffer, DB row rewritten)
//  6. legacy bcrypt hash verifies + upgrades identically
//  7. verifyUserAndGetConfig compat wrapper intact
//  8. update-route contract: saving with the VERIFIED hash keeps the stored
//     hash byte-identical (no re-hash churn)
//  9. verifyPassword helper intact; invalid uuid fails soft (no driver 500)
// 10. rehashDowngradeAsync compat call is a safe no-op
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);

// ── hermetic in-memory Pool (v2 SQL surface) ────────────────────────────────
const users = new Map();   // uuid -> { user_uuid, password_hash (Buffer), config_data (Buffer) }
const trusted = new Map(); // uuid -> { trusted_at }

class FakePool {
  constructor() {}
  async query(sql, params = []) {
    const s = String(sql).toLowerCase();
    if (s === 'select 1') return { rows: [{ ok: 1 }], rowCount: 1 };
    if (s.includes('information_schema')) {
      // Task 202 v2 shape probe — report uuid/bytea so the reset path no-ops.
      return { rows: [{ uuid_type: 'uuid', cfg_type: 'bytea' }], rowCount: 1 };
    }
    if (s.startsWith('drop table')) return { rows: [], rowCount: 0 };
    if (s.startsWith('create table') || s.startsWith('create index')) return { rows: [], rowCount: 0 };
    if (s.includes('alter table')) return { rows: [], rowCount: 0 };
    if (s.includes('insert into user_configs')) {
      const [uuid, hash, blob] = params;
      users.set(uuid, { user_uuid: uuid, password_hash: hash, config_data: blob });
      return { rows: [], rowCount: 1 };
    }
    if (s.includes('update user_configs set password_hash')) {
      const [hash, uuid] = params;
      const row = users.get(uuid);
      if (row) row.password_hash = hash;
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (s.includes('select user_uuid, password_hash, created_at')) {
      const row = users.get(params[0]);
      return { rows: row ? [{ user_uuid: row.user_uuid, password_hash: row.password_hash, created_at: new Date() }] : [], rowCount: row ? 1 : 0 };
    }
    if (s.includes('select password_hash, config_data')) {
      const row = users.get(params[0]);
      return { rows: row ? [{ password_hash: row.password_hash, config_data: row.config_data }] : [], rowCount: row ? 1 : 0 };
    }
    if (s.includes('select password_hash from user_configs')) {
      const row = users.get(params[0]);
      return { rows: row ? [{ password_hash: row.password_hash }] : [], rowCount: row ? 1 : 0 };
    }
    if (s.includes('select config_data from user_configs')) {
      const row = users.get(params[0]);
      return { rows: row ? [{ config_data: row.config_data }] : [], rowCount: row ? 1 : 0 };
    }
    if (s.includes('insert into trusted_uuids')) {
      trusted.set(params[0], { trusted_at: new Date() });
      return { rows: [], rowCount: 1 };
    }
    if (s.includes('select trusted_at')) return { rows: trusted.has(params[0]) ? [{ trusted_at: new Date() }] : [], rowCount: trusted.has(params[0]) ? 1 : 0 };
    if (s.includes('delete from trusted_uuids')) { trusted.delete(params[0]); return { rows: [], rowCount: 1 }; }
    if (s.includes('insert into uploads')) return { rows: [], rowCount: 1 };
    if (s.includes('select mime, bytes, data from uploads')) return { rows: [], rowCount: 0 };
    if (s.includes('count(*)')) {
      if (s.includes('trusted_uuids')) return { rows: [{ count: trusted.size }], rowCount: 1 };
      return { rows: [{ count: users.size }], rowCount: 1 };
    }
    throw new Error('fake pool: unexpected SQL: ' + sql.slice(0, 80));
  }
}

// Inject BEFORE requiring userStore so its `({ Pool } = require('pg'))` binds the fake.
const pgPath = require.resolve('pg');
require.cache[pgPath] = { id: pgPath, filename: pgPath, loaded: true, exports: { Pool: FakePool } };
process.env.DATABASE_URL = 'postgres://fake/test';

// Task 207: resolve from THIS repo — the old absolute path pointed into the
// stale phoenix-analysis clone (deleted with the task143-integration cleanup)
// and crashed the suite with MODULE_NOT_FOUND once that directory was gone.
const userStore = require(new URL('../src/utils/userStore.cjs', import.meta.url).pathname);
const bcrypt = require('bcryptjs');

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}

console.log('task202 userStore v2 logic (hermetic pool)');
check('store enabled with fake pool', userStore.enabled());

// 1. hash shape + speed
const PW = 'PhxT200#unit';
const tHash0 = process.hrtime.bigint();
const h = await userStore.hashPassword(PW);
const hashMs = Number(process.hrtime.bigint() - tHash0) / 1e6;
check('hashPassword → 49B v2 buffer [1][salt16][sha256-32]',
  Buffer.isBuffer(h) && h.length === 49 && h[0] === 1, `${h.length}B, ${hashMs.toFixed(2)}ms`);

// 2. save + verify round-trip
const uuid = crypto.randomUUID();
const CONFIG = { timeout: 15, marker: 'task200-unit', nested: { sources: ['a', 'b'], fmt: 'x'.repeat(2048) } };
await userStore.saveUserConfig(uuid, h, CONFIG);
const blob = users.get(uuid).config_data;
const rawJsonLen = JSON.stringify(CONFIG).length;
check('config blob is gzip (1f 8b magic)', Buffer.isBuffer(blob) && blob[0] === 0x1f && blob[1] === 0x8b);
check('gzip blob smaller than raw JSON', blob.length < rawJsonLen, `${blob.length}B vs ${rawJsonLen}B (${(rawJsonLen / blob.length).toFixed(1)}x)`);
const tVer0 = process.hrtime.bigint();
const ver = await userStore.verifyUserGetConfigAndHash(uuid, PW);
const verMs = Number(process.hrtime.bigint() - tVer0) / 1e6;
check('verify returns config (round-trip)', !!ver && ver.config?.marker === 'task200-unit' && ver.config?.nested?.fmt?.length === 2048);
check('verify returns the stored hash buffer', Buffer.isBuffer(ver?.passwordHash) && ver.passwordHash.equals(h));
check('verify < 5ms (was 60-100ms bcrypt-10)', verMs < 5, `${verMs.toFixed(2)}ms`);

// 3. wrong password
check('wrong password → null (core)', (await userStore.verifyUserGetConfigAndHash(uuid, 'wrong')) === null);
check('wrong password → null (compat)', (await userStore.verifyUserAndGetConfig(uuid, 'wrong')) === null);

// 4/5. legacy bare-SHA-256 hex: verifies + upgrades to v2
const legacyUuid = crypto.randomUUID();
const sha = crypto.createHash('sha256').update(PW).digest('hex');
await userStore.saveUserConfig(legacyUuid, sha, { marker: 'task200-legacy' });
const legacyVer = await userStore.verifyUserGetConfigAndHash(legacyUuid, PW);
check('legacy sha256 verify ok', !!legacyVer && legacyVer.config?.marker === 'task200-legacy');
check('returned hash is the EFFECTIVE v2 buffer', Buffer.isBuffer(legacyVer?.passwordHash) && legacyVer.passwordHash.length === 49 && legacyVer.passwordHash[0] === 1);
check('DB row rewritten to v2', Buffer.isBuffer(users.get(legacyUuid).password_hash) && users.get(legacyUuid).password_hash.length === 49);

// 6. legacy bcrypt: verifies + upgrades
const bcryptUuid = crypto.randomUUID();
const b10 = await bcrypt.hash(PW, 10);
await userStore.saveUserConfig(bcryptUuid, b10, { marker: 'task200-bcrypt' });
const bVer = await userStore.verifyUserGetConfigAndHash(bcryptUuid, PW);
check('legacy bcrypt verify ok + upgraded', !!bVer && bVer.config?.marker === 'task200-bcrypt' && Buffer.isBuffer(bVer.passwordHash) && bVer.passwordHash[0] === 1);

// 7. compat wrapper (v2 path)
check('verifyUserAndGetConfig returns config only', (await userStore.verifyUserAndGetConfig(uuid, PW))?.marker === 'task200-unit');

// 8. update-route contract: reused hash keeps stored hash identical
const before = Buffer.from(users.get(uuid).password_hash);
await userStore.saveUserConfig(uuid, ver.passwordHash, { ...CONFIG, timeout: 20 });
check('update with reused hash → hash unchanged', Buffer.from(users.get(uuid).password_hash).equals(before));

// 9. verifyPassword helper + invalid uuid soft-fail
check('verifyPassword helper works', (await userStore.verifyPassword(uuid, PW)) === true);
check('invalid uuid → verify null (no driver 500)', (await userStore.verifyUserGetConfigAndHash('not-a-uuid', PW)) === null);
check('invalid uuid → getConfig null', (await userStore.getUserConfig('not-a-uuid')) === null);
check('invalid uuid → isTrusted false', (await userStore.isUUIDTrusted('not-a-uuid')) === false);
let threwClean = false;
try { await userStore.saveUserConfig('not-a-uuid', h, CONFIG); } catch (e) { threwClean = /invalid user uuid/.test(String(e?.message || e)); }
check('invalid uuid → saveUserConfig throws clean', threwClean);

// 10. rehashDowngradeAsync compat no-op
let noopOk = true;
try { await userStore.rehashDowngradeAsync(uuid, PW, ver.passwordHash); } catch { noopOk = false; }
check('rehashDowngradeAsync compat no-op', noopOk);

// storage accounting for the report
const perRowBefore = 37 + 60 + rawJsonLen * 1.6 + 40; // uuid text + bcrypt text + JSONB inflation + tuple/index overhead
const perRowAfter = 16 + 49 + blob.length + 24;
console.log(`\n  storage/account: ≈${Math.round(perRowBefore / 1024 * 10) / 10}KB (old) → ${Math.round(perRowAfter / 1024 * 10) / 10}KB (v2) — ${(perRowBefore / perRowAfter).toFixed(1)}x smaller`);
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
