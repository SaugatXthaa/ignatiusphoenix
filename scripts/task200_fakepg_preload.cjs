// Task 200 — preload shim: inject the hermetic FakePool (same surface as
// task200_userstore_e2e.mjs) into the require cache so `node src/index.js`
// boots with a working user store WITHOUT a real Postgres. Used to run the
// task192_accounts_e2e battery against a fully local server.
const path = require('path');
const pgPath = require.resolve('pg');

const users = new Map();
const trusted = new Map();
const uploads = new Map();
const compactAccounts = new Map(); // Task 211 `users` table

class FakePool {
  constructor() {}
  async query(sql, params = []) {
    const s = String(sql).toLowerCase();
    if (s === 'select 1') return { rows: [{ ok: 1 }], rowCount: 1 };
    if (s.includes('information_schema')) {
      // Task 202 v2 shape probe — report uuid/bytea so the one-time reset
      // path never fires on the fake pool.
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
      return { rows: row ? [{ user_uuid: row.user_uuid, password_hash: row.password_hash, created_at: new Date() }] : [] };
    }
    if (s.includes('select password_hash, config_data')) {
      const row = users.get(params[0]);
      return { rows: row ? [{ password_hash: row.password_hash, config_data: row.config_data }] : [] };
    }
    if (s.includes('select password_hash from user_configs')) {
      const row = users.get(params[0]);
      return { rows: row ? [{ password_hash: row.password_hash }] : [] };
    }
    if (s.includes('select config_data from user_configs')) {
      const row = users.get(params[0]);
      return { rows: row ? [{ config_data: row.config_data }] : [] };
    }
    if (s.includes('insert into trusted_uuids')) { trusted.set(params[0], { trusted_at: new Date() }); return { rows: [], rowCount: 1 }; }
    if (s.includes('select trusted_at')) return { rows: trusted.has(params[0]) ? [{ trusted_at: new Date() }] : [] };
    if (s.includes('delete from trusted_uuids')) { trusted.delete(params[0]); return { rows: [], rowCount: 1 }; }
    if (s.includes('insert into uploads')) {
      const [name, mime, bytes, data] = params;
      uploads.set(name, { name, mime, bytes, data });
      return { rows: [], rowCount: 1 };
    }
    if (s.includes('select mime, bytes, data from uploads')) {
      const row = uploads.get(params[0]);
      return { rows: row ? [{ mime: row.mime, bytes: row.bytes, data: row.data }] : [] };
    }
    // Task 211: compact `users` table (uuid TEXT PK, bcrypt hash, AES config, salt)
    if (s.includes('insert into users (')) {
      const [uuid, hash, config, salt] = params;
      compactAccounts.set(uuid, { uuid, password_hash: hash, config, salt, created_at: new Date() });
      return { rows: [], rowCount: 1 };
    }
    if (s.includes('from users where uuid')) {
      const row = compactAccounts.get(params[0]);
      return { rows: row ? [{ uuid: row.uuid, password_hash: row.password_hash, config: row.config, salt: row.salt, created_at: row.created_at }] : [] };
    }
    if (s.includes('count(*)') && s.includes('from users')) {
      return { rows: [{ count: compactAccounts.size }] };
    }
    if (s.startsWith('delete from users')) {
      compactAccounts.delete(params[0]);
      return { rows: [], rowCount: 1 };
    }
    if (s.includes('count(*)')) {
      if (s.includes('trusted_uuids')) return { rows: [{ count: trusted.size }] };
      return { rows: [{ count: users.size }] };
    }
    throw new Error('fake pg preload: unexpected SQL: ' + String(sql).slice(0, 100));
  }
}

require.cache[pgPath] = { id: pgPath, filename: pgPath, loaded: true, exports: { Pool: FakePool } };
process.env.DATABASE_URL = process.env.DATABASE_URL?.startsWith('postgres')
  ? process.env.DATABASE_URL
  : 'postgres://fake/test';
