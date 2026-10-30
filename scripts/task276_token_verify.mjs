// Task 276 — credential rotation verifier (see docs/task276_rotation_runbook.md).
// Usage:
//   TURSO_URL=libsql://… TURSO_AUTH_TOKEN=<NEW> node scripts/task276_token_verify.mjs
// Optional: OLD_TURSO_TOKEN to assert the history-exposed token stays dead.
// Exit 0 = all required checks pass.

const TURSO_URL = process.env.TURSO_URL || 'libsql://phoenix-ignatiusphoenix.aws-ap-south-1.turso.io';
const TOKEN = process.env.TURSO_AUTH_TOKEN || '';
const OLD = process.env.OLD_TURSO_TOKEN || '';

let pass = 0, fail = 0;
const ok = (cond, label, detail = '') => {
  if (cond) { pass++; console.log(`PASS ${label}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL ${label}${detail ? ' — ' + detail : ''}`); }
};

async function pipeline(token, stmts) {
  const httpUrl = TURSO_URL.replace(/^libsql:\/\//, 'https://') + '/v2/pipeline';
  const r = await fetch(httpUrl, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: stmts.map(sql => ({ type: 'execute', stmt: { sql } })) }),
    signal: AbortSignal.timeout(15000),
  });
  return { status: r.status, body: r.status === 200 ? await r.json() : await r.text() };
}

if (!TOKEN) {
  console.log('FAIL no TURSO_AUTH_TOKEN in env — nothing to verify');
  process.exit(1);
}

// 1. new token authenticates
let t = await pipeline(TOKEN, ['SELECT 1 AS ok']);
ok(t.status === 200, 'new token authenticates (SELECT 1)', t.status === 200 ? 'HTTP 200' : `HTTP ${t.status}: ${JSON.stringify(t.body).slice(0, 120)}`);

// 2. write round-trip on a scratch table (never touches user tables)
const marker = `task276_${Date.now()}`;
let rt = await pipeline(TOKEN, [
  'CREATE TABLE IF NOT EXISTS task276_rotation_probe (marker TEXT PRIMARY KEY, ts TEXT)',
  `INSERT INTO task276_rotation_probe (marker, ts) VALUES ('${marker}', '${new Date().toISOString()}')`,
  `SELECT marker FROM task276_rotation_probe WHERE marker = '${marker}'`,
]);
const sawRow = t.status === 200 && JSON.stringify(rt.body).includes(marker);
ok(rt.status === 200 && sawRow, 'write round-trip (create/insert/select)', sawRow ? 'marker seen' : `HTTP ${rt.status}`);

// cleanup
await pipeline(TOKEN, [`DELETE FROM task276_rotation_probe WHERE marker = '${marker}'`]);

// 3. prod health (the value Render actually uses)
try {
  const r = await fetch('https://ignatiusphoenix-r82q.onrender.com/debug/userstore', { signal: AbortSignal.timeout(30000) });
  const j = await r.json();
  ok(j.connected === true, 'prod /debug/userstore connected', `users=${j.users} trusted=${j.trusted} schema=${j.schema}`);
} catch (e) {
  ok(false, 'prod /debug/userstore connected', e.message);
}

// 4. informational: history-exposed token dead?
if (OLD) {
  const o = await pipeline(OLD, ['SELECT 1']);
  ok(o.status === 401, 'old history-exposed token is DEAD (401)', `HTTP ${o.status}`);
}

console.log(`TOKEN_VERIFY ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
