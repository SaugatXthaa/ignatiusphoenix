// Task 200 — userStore logic tests with a hermetic in-memory Pool.
//
// Why a fake pool: this environment has no real Postgres and the injected
// DATABASE_URL is a file:/ scaffold placeholder (the store correctly rejects
// it). The fake implements EXACTLY the SQL surface userStore.cjs uses, so the
// REAL store code (hash costs, verify semantics, effective-hash migration,
// background downgrade, update-route hash-reuse contract) is exercised
// end-to-end without a database server.
//
// Proves:
//  1. hashPassword produces cost-10 bcrypt hashes (BCRYPT_ROUNDS = 10)
//  2. saveUserConfig + verifyUserGetConfigAndHash round-trip (config + hash)
//  3. wrong password → null (no leak)
//  4. legacy SHA-256 hash auto-migrates; returned passwordHash is EFFECTIVE
//  5. rehashDowngradeAsync downgrades cost-12 → cost-10 in the background
//  6. verifyUserAndGetConfig compat wrapper intact
//  7. update-route contract: saving with the VERIFIED hash keeps the stored
//     hash byte-identical (no re-hash churn)
//  8. verifyPassword helper intact
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// ── hermetic in-memory Pool ────────────────────────────────────────────────
const users = new Map();   // uuid -> { user_uuid, password_hash, config_data }
const trusted = new Map(); // uuid -> { trusted_at }

class FakePool {
  constructor() {}
  async query(sql, params = []) {
    const s = String(sql).toLowerCase();
    if (s === 'select 1') return { rows: [{ ok: 1 }], rowCount: 1 };
    if (s.includes('information_schema')) return { rows: [], rowCount: 0 };
    if (s.startsWith('create table') || s.startsWith('create index')) return { rows: [], rowCount: 0 };
    if (s.includes('alter table')) return { rows: [], rowCount: 0 };
    if (s.includes('insert into user_configs')) {
      const [uuid, hash, json] = params;
      users.set(uuid, { user_uuid: uuid, password_hash: hash, config_data: json });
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
    if (s.includes('count(*)')) return { rows: [{ count: users.size }], rowCount: 1 };
    throw new Error('fake pool: unexpected SQL: ' + sql.slice(0, 80));
  }
}

// Inject BEFORE requiring userStore so its `({ Pool } = require('pg'))` binds the fake.
const pgPath = require.resolve('pg');
require.cache[pgPath] = { id: pgPath, filename: pgPath, loaded: true, exports: { Pool: FakePool } };
process.env.DATABASE_URL = 'postgres://fake/test';

const userStore = require('/home/z/my-project/phoenix-analysis/src/utils/userStore.cjs');
const bcrypt = require('bcryptjs');

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}

console.log('task200 userStore logic (hermetic pool)');
check('store enabled with fake pool', userStore.enabled());
check('BCRYPT_ROUNDS === 10', userStore.BCRYPT_ROUNDS === 10);

// 1. hash cost
const PW = 'PhxT200#unit';
const h = await userStore.hashPassword(PW);
check('hashPassword produces cost-10', /^\$2[aby]\$10\$/.test(h), h.slice(0, 7));

// 2. save + verify round-trip
const uuid = crypto.randomUUID();
await userStore.saveUserConfig(uuid, h, { timeout: 15, marker: 'task200-unit' });
const ver = await userStore.verifyUserGetConfigAndHash(uuid, PW);
check('verify returns config', !!ver && ver.config?.marker === 'task200-unit');
check('verify returns stored hash', ver?.passwordHash === h);

// 3. wrong password
check('wrong password → null (core)', (await userStore.verifyUserGetConfigAndHash(uuid, 'wrong')) === null);
check('wrong password → null (compat)', (await userStore.verifyUserAndGetConfig(uuid, 'wrong')) === null);

// 4. legacy SHA-256 migration with EFFECTIVE hash returned
const legacyUuid = crypto.randomUUID();
const sha = crypto.createHash('sha256').update(PW).digest('hex');
await userStore.saveUserConfig(legacyUuid, sha, { marker: 'task200-legacy' });
const legacyVer = await userStore.verifyUserGetConfigAndHash(legacyUuid, PW);
check('legacy sha256 verify ok', !!legacyVer && legacyVer.config?.marker === 'task200-legacy');
check('returned hash is the EFFECTIVE bcrypt(10)', /^\$2[aby]\$10\$/.test(legacyVer?.passwordHash || ''));
check('DB row now bcrypt(10)', /^\$2[aby]\$10\$/.test(users.get(legacyUuid).password_hash));

// 6. compat wrapper (bcrypt path)
check('verifyUserAndGetConfig returns config only', (await userStore.verifyUserAndGetConfig(uuid, PW))?.marker === 'task200-unit');

// 5. rehashDowngradeAsync: cost-12 → cost-10 in the background
const dnUuid = crypto.randomUUID();
const hash12 = await bcrypt.hash(PW, 12);
await userStore.saveUserConfig(dnUuid, hash12, { marker: 'task200-downgrade' });
userStore.rehashDowngradeAsync(dnUuid, PW, hash12);
let done = false;
for (let i = 0; i < 40 && !done; i++) {
  await new Promise((r) => setTimeout(r, 100));
  done = /^\$2[aby]\$10\$/.test(users.get(dnUuid)?.password_hash || '');
}
check('downgrade lands in background (≤4s local)', done);
check('account still verifies after downgrade', (await userStore.verifyUserGetConfigAndHash(dnUuid, PW))?.config?.marker === 'task200-downgrade');
// cost-10 hash → no-op (no write churn)
const beforeNoop = users.get(dnUuid).password_hash;
userStore.rehashDowngradeAsync(dnUuid, PW, beforeNoop);
await new Promise((r) => setTimeout(r, 300));
check('cost-10 input → no-op', users.get(dnUuid).password_hash === beforeNoop);

// 7. update-route contract: reused hash keeps stored hash identical
const before = users.get(uuid).password_hash;
await userStore.saveUserConfig(uuid, ver.passwordHash, { timeout: 20, marker: 'task200-unit' });
check('update with reused hash → hash unchanged', users.get(uuid).password_hash === before);

// 8. verifyPassword helper
check('verifyPassword helper works', (await userStore.verifyPassword(uuid, PW)) === true);

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
