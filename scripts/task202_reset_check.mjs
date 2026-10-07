#!/usr/bin/env node
// Task 202 — verify the DB FRESH-START reset path: a pool reporting the
// LEGACY schema (user_uuid varchar / config_data jsonb) must receive the
// DROP TABLE statements for both account tables, then the v2 CREATEs —
// while a pool already reporting v2 must receive NO drops.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pgPath = require.resolve('pg');
const userStorePath = '/home/z/my-project/phoenix-analysis/src/utils/userStore.cjs';

async function runScenario(name, shape) {
  const calls = [];
  class ShapePool {
    constructor() {}
    async query(sql) {
      const s = String(sql).toLowerCase();
      calls.push(s.slice(0, 60));
      if (s === 'select 1') return { rows: [{ ok: 1 }], rowCount: 1 };
      if (s.includes('information_schema')) {
        return shape === 'legacy'
          ? { rows: [{ uuid_type: 'character varying', cfg_type: 'jsonb' }], rowCount: 1 }
          : { rows: [{ uuid_type: 'uuid', cfg_type: 'bytea' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
  }
  require.cache[pgPath] = { id: pgPath, filename: pgPath, loaded: true, exports: { Pool: ShapePool } };
  delete require.cache[userStorePath];
  const userStore = require(userStorePath);
  process.env.DATABASE_URL = 'postgres://fake/test';
  const ok = await userStore.initialize();
  const drops = calls.filter(c => c.startsWith('drop table'));
  const creates = calls.filter(c => c.startsWith('create table'));
  console.log(`${name}: init=${ok} drops=${drops.length} creates=${creates.length}`);
  return { ok, drops, creates };
}

let fail = 0;
const legacy = await runScenario('legacy db (pre-202)', 'legacy');
if (!(legacy.ok && legacy.drops.length === 2 && legacy.creates.length >= 2)) fail++;
if (!legacy.drops.some(d => d.includes('user_configs')) || !legacy.drops.some(d => d.includes('trusted_uuids'))) {
  console.log('  FAIL — legacy reset must drop BOTH account tables'); fail++;
} else console.log('  PASS — both account tables dropped for the user-ordered fresh start');

const fresh = await runScenario('already-v2 db', 'v2');
if (!(fresh.ok && fresh.drops.length === 0 && fresh.creates.length >= 2)) {
  console.log('  FAIL — v2 db must NOT be dropped'); fail++;
} else console.log('  PASS — v2 db left untouched (reset is one-time)');

console.log(fail ? `\n${fail} FAIL` : '\nreset path OK');
process.exit(fail ? 1 : 0);
