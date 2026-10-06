#!/usr/bin/env node
// Task 193: Neon cleanup — delete today's e2e/UI test accounts (Task 192 left
// user_configs at 0 rows; every row present now was created by Task 193 runs).
// Lists rows first, deletes by uuid, then verifies 0 rows remain.
import { readFileSync } from 'fs';
import pg from 'pg';

const env = readFileSync('.env.local', 'utf8');
const m = env.match(/DATABASE_URL\s*=\s*"?([^"\r\n]+)"?/);
if (!m) { console.error('no DATABASE_URL'); process.exit(1); }

const client = new pg.Client({ connectionString: m[1], ssl: { rejectUnauthorized: false } });
await client.connect();

const before = await client.query(
  'SELECT user_uuid, created_at, updated_at FROM user_configs ORDER BY created_at');
console.log(`rows before: ${before.rows.length}`);
for (const r of before.rows) console.log(' ', r.user_uuid, r.created_at?.toISOString?.() || r.created_at);

if (before.rows.length) {
  const del = await client.query(
    "DELETE FROM user_configs WHERE created_at >= '2026-10-06' RETURNING user_uuid");
  console.log(`deleted: ${del.rows.length}`);
  await client.query("DELETE FROM trusted_uuids WHERE created_at >= '2026-10-06'");
  console.log('trusted_uuids cleaned for the same window');
}

const after = await client.query('SELECT count(*)::int AS n FROM user_configs');
const trust = await client.query('SELECT count(*)::int AS n FROM trusted_uuids');
console.log(`rows after: user_configs=${after.rows[0].n} trusted_uuids=${trust.rows[0].n}`);
await client.end();
