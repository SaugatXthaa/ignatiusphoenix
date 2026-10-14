// Task 273 — Turso connectivity + token probe (pre-implementation verification).
// Verifies: libsql:// URL reachable, given token accepted, DDL/DML works,
// BLOB round-trips as Uint8Array, excluded./MAX() upsert syntax accepted,
// CURRENT_TIMESTAMP default shape, intMode numbers for epoch-ms columns.
// Leaves NO trace (scratch table dropped).
import { createClient } from '@libsql/client';

const URL_ = 'libsql://phoenix-ignatiusphoenix.aws-ap-south-1.turso.io';
const TOKEN = process.argv[2] ||
  'eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJqdGkiOiItcl90ZHNlbkVmR1JxZkkwUVROYi1nIiwib3JnX2lkIjoxMDAwMjcyNjU1fQ.ihX1CVIGtPxmJZMygDxJfA5k2d7CZTyfGvfbn8NYEUPRpiTGVZzqEazynhctqTyc2lB6qmpkJ-yvr1LSazS3CQ';

const db = createClient({ url: URL_, authToken: TOKEN });
const out = [];
const ok = (name, cond, detail = '') => {
  out.push(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};

// 1. Connectivity + auth
const t0 = Date.now();
const ping = await db.execute('SELECT 1 AS one');
ok('SELECT 1 (auth+connect)', ping.rows[0]?.one === 1, `${Date.now() - t0}ms`);

// 2. Scratch table DDL (v2-shaped, SQLite dialect as planned)
await db.execute(`CREATE TABLE IF NOT EXISTS __task273_probe (
  user_uuid TEXT PRIMARY KEY,
  password_hash BLOB NOT NULL,
  config_data BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now')),
  updated_at TEXT NOT NULL DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now'))
)`);
ok('CREATE TABLE', true);

// 3. BLOB round-trip: 49-byte v2 password hash shape + gzip config blob
const fakeHash = Buffer.concat([Buffer.from([1]), crypto.getRandomValues(new Uint8Array(16)), crypto.getRandomValues(new Uint8Array(32))]);
const fakeCfg = Buffer.from(JSON.stringify({ a: 'x'.repeat(200) })).subarray(0, 64);
await db.execute({
  sql: 'INSERT INTO __task273_probe (user_uuid, password_hash, config_data) VALUES (?,?,?) ON CONFLICT(user_uuid) DO NOTHING',
  args: ['550e8400-e29b-41d4-a716-446655440000', fakeHash, fakeCfg],
});
const row = (await db.execute('SELECT password_hash, config_data, created_at FROM __task273_probe WHERE user_uuid = ?', ['550e8400-e29b-41d4-a716-446655440000'])).rows[0];
ok('BLOB returns Uint8Array', row.password_hash instanceof Uint8Array, `ctor=${row.password_hash?.constructor?.name}`);
ok('BLOB→Buffer round-trip', Buffer.compare(Buffer.from(row.password_hash), fakeHash) === 0);
ok('created_at default format', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(String(row.created_at)), String(row.created_at));

// 4. Upsert with excluded. + scalar MAX() (install_hints pattern)
await db.execute(`CREATE TABLE IF NOT EXISTS __task273_probe2 (
  k TEXT NOT NULL, v TEXT NOT NULL, last_seen INTEGER NOT NULL, PRIMARY KEY (k, v))`);
await db.execute({ sql: 'INSERT INTO __task273_probe2 (k,v,last_seen) VALUES (?,?,?)', args: ['a', 'b', 100] });
await db.execute(`INSERT INTO __task273_probe2 (k,v,last_seen) VALUES (?,?,?)
  ON CONFLICT (k, v) DO UPDATE SET last_seen = MAX(__task273_probe2.last_seen, excluded.last_seen)`,
  ['a', 'b', 50]);
const r1 = (await db.execute('SELECT last_seen FROM __task273_probe2 WHERE k=? AND v=?', ['a', 'b'])).rows[0];
ok('upsert MAX keeps greater (50<100→100)', Number(r1.last_seen) === 100);
await db.execute(`INSERT INTO __task273_probe2 (k,v,last_seen) VALUES (?,?,?)
  ON CONFLICT (k, v) DO UPDATE SET last_seen = MAX(__task273_probe2.last_seen, excluded.last_seen)`,
  ['a', 'b', 200]);
const r2 = (await db.execute('SELECT last_seen FROM __task273_probe2 WHERE k=? AND v=?', ['a', 'b'])).rows[0];
ok('upsert MAX takes greater (200>100→200)', Number(r2.last_seen) === 200);

// 5. Owner-conditional upsert (version_sids pattern: WHERE on DO UPDATE)
await db.execute(`CREATE TABLE IF NOT EXISTS __task273_probe3 (sid TEXT PRIMARY KEY, owner TEXT NOT NULL, updated_at INTEGER NOT NULL)`);
await db.execute({ sql: 'INSERT INTO __task273_probe3 VALUES (?,?,?)', args: ['s1', 'uuid-1', 1] });
await db.execute(`INSERT INTO __task273_probe3 (sid, owner, updated_at) VALUES (?,?,?)
  ON CONFLICT (sid) DO UPDATE SET updated_at = excluded.updated_at WHERE __task273_probe3.owner = excluded.owner`, ['s1', 'uuid-2', 2]);
await db.execute(`INSERT INTO __task273_probe3 (sid, owner, updated_at) VALUES (?,?,?)
  ON CONFLICT (sid) DO UPDATE SET updated_at = excluded.updated_at WHERE __task273_probe3.owner = excluded.owner`, ['s1', 'uuid-1', 3]);
const r3 = (await db.execute('SELECT owner, updated_at FROM __task273_probe3 WHERE sid=?', ['s1'])).rows[0];
ok('owner-conditional upsert (foreign refused, owner updated)', r3.owner === 'uuid-1' && Number(r3.updated_at) === 3, `${r3.owner}@${r3.updated_at}`);

// 6. epoch-ms ints come back as numbers (not BigInt) — intMode default
ok('int mode number', Number.isInteger(Number(r3.updated_at)) && typeof r3.updated_at === 'number');

// 7. Latency sample (3 pings) — informs the 2.5s hydrate budget decision
const lat = [];
for (let i = 0; i < 3; i++) { const t = Date.now(); await db.execute('SELECT 1'); lat.push(Date.now() - t); }
ok('latency sample', true, lat.join('/') + 'ms');

// cleanup
await db.execute('DROP TABLE IF EXISTS __task273_probe');
await db.execute('DROP TABLE IF EXISTS __task273_probe2');
await db.execute('DROP TABLE IF EXISTS __task273_probe3');
ok('cleanup (scratch tables dropped)', true);

console.log(out.join('\n'));
const failed = out.filter((l) => l.startsWith('FAIL')).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
