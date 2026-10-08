#!/usr/bin/env node
// Task 211 — E2E for the COMPACT USER ACCOUNT system against REAL Neon.
//
// Boots `node src/index.js` with DATABASE_URL / SECRET_KEY STRIPPED from the
// environment — the server must pick both up from .env via the Task 211
// loader — then walks the user-ordered spec end to end:
//   POST /api/user → { uuid, encryptedPassword }
//   /stremio/:uuid/:encryptedPassword/{manifest,stream,configure}
//   403 paths (tamper / wrong password / unknown uuid / malformed uuid)
//   real-DB row audit (bcrypt(10), PHX1 ciphertext, 16B-hex salt, NO plaintext)
//   spec-exact table shape via information_schema
//   legacy one-segment /stremio/<uuid>/… form untouched
//   row cleanup + post-delete 403
import { createRequire } from 'module';
import { spawn } from 'child_process';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const require_ = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const PORT = 7111;
const BASE = `http://127.0.0.1:${PORT}`;

// ── parse .env directly (no module side effects) for the direct-DB checks ──
const envFile = readFileSync(join(ROOT, '.env'), 'utf8');
const ENV = {};
for (const line of envFile.split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
  if (m && !line.trim().startsWith('#')) ENV[m[1]] = m[2];
}
if (!ENV.DATABASE_URL || !ENV.SECRET_KEY) {
  console.error('e2e prereq missing: .env must carry DATABASE_URL + SECRET_KEY');
  process.exit(1);
}

let pass = 0, fail = 0;
const out = (s) => console.log(s);
const err = (s) => process.stderr.write(s + '\n');
function ok(cond, label) {
  if (cond) { pass++; out(`  ✓ ${label}`); }
  else { fail++; err(`  ✗ ${label}`); }
}
const fetchJson = async (url, opts = {}, timeoutMs = 40000) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal });
    let body = null;
    try { body = await r.json(); } catch { body = null; }
    return { status: r.status, body };
  } finally { clearTimeout(t); }
};
const flipChar = (s) => {
  const i = Math.floor(s.length / 2);
  const alt = s[i] === 'A' ? 'B' : 'A';
  return s.slice(0, i) + alt + s.slice(i + 1);
};

// ── boot the server WITHOUT the secrets in env (the .env loader must work) ──
const childEnv = { ...process.env };
delete childEnv.DATABASE_URL;
delete childEnv.SECRET_KEY;
const child = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...childEnv, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
let bootLog = '';
child.stdout.on('data', (d) => { bootLog += d; });
child.stderr.on('data', (d) => { bootLog += d; });

const waitHealthy = async () => {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetchJson(`${BASE}/health`, {}, 3000);
      if (r.status === 200) return true;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};

let cleanupUuid = null;
try {
  out('── boot ──');
  ok(await waitHealthy(), `server healthy on :${PORT} (secrets came from .env, not env)`);
  // boot-time initialize() is async (≈6 Neon round trips) — poll the log for
  // its verdict line before asserting, it can land seconds after /health.
  for (let i = 0; i < 40 && !/userStore (ready|unavailable|init error)/.test(bootLog); i++) {
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!/userStore ready/.test(bootLog)) err('    bootLog tail: ' + bootLog.slice(-700).replace(/\n/g, ' | '));
  ok(/userStore ready/.test(bootLog), 'boot log: userStore ready (schema ensured, users table created)');

  console.log('── POST /api/user (spec flow) ──');
  const PASSWORD = `e2e-pw-${Date.now()}`;
  const MARKER = `phoenix211marker-${Date.now()}`;
  const created = await fetchJson(`${BASE}/api/user`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD, config: { marker: MARKER, formatter_name: 'PHX211 {quality}' } }),
  }, 30000);
  ok(created.status === 200, `POST /api/user → 200 (got ${created.status} ${JSON.stringify(created.body)?.slice(0, 120)})`);
  ok(created.body && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(created.body.uuid || ''), 'returns a UUID v4');
  ok(created.body && typeof created.body.encryptedPassword === 'string' && created.body.encryptedPassword.startsWith('PHX1.'), 'returns a PHX1 encryptedPassword');
  const { uuid, encryptedPassword } = created.body;
  cleanupUuid = uuid;
  ok(!/[+/= ]/.test(encryptedPassword), 'encryptedPassword is URL-safe (usable as a path segment)');

  console.log('── /stremio/:uuid/:encryptedPassword/* (authenticated) ──');
  const man = await fetchJson(`${BASE}/stremio/${uuid}/${encryptedPassword}/manifest.json`);
  ok(man.status === 200 && man.body?.id === 'community.phoenix.addon', 'authed manifest → 200 community.phoenix.addon');
  const man2 = await fetchJson(`${BASE}/stremio/${uuid}/${encryptedPassword}/manifest.json`);
  ok(man2.status === 200, 'repeat manifest → 200 (auth-cache warm path)');
  const stream = await fetchJson(`${BASE}/stremio/${uuid}/${encryptedPassword}/stream/movie/tmdb:27205.json`);
  ok(stream.status === 200 && Array.isArray(stream.body?.streams), `authed stream (Inception) → 200 with streams array (${stream.body?.streams?.length ?? 'n/a'} cards)`);
  const cfg = await fetch(`${BASE}/stremio/${uuid}/${encryptedPassword}/configure`);
  ok(cfg.status === 200 && /text\/html/.test(cfg.headers.get('content-type') || ''), 'authed /configure → 200 HTML');

  console.log('── 403 paths (spec: failure → 403) ──');
  const tampered = flipChar(encryptedPassword);
  const t1 = await fetchJson(`${BASE}/stremio/${uuid}/${tampered}/manifest.json`);
  ok(t1.status === 403, `tampered encryptedPassword → 403 (got ${t1.status})`);
  const uStore = require_('../src/utils/userStore.cjs');
  const wrongEnc = uStore.encryptText('totally-wrong-password');
  const t2 = await fetchJson(`${BASE}/stremio/${uuid}/${wrongEnc}/manifest.json`);
  ok(t2.status === 403, `valid token + wrong password (bcrypt reject) → 403 (got ${t2.status})`);
  const { randomUUID } = await import('crypto');
  const t3 = await fetchJson(`${BASE}/stremio/${randomUUID()}/${uStore.encryptText('whatever')}/manifest.json`);
  ok(t3.status === 403, `unknown uuid → 403 (got ${t3.status})`);
  const t4 = await fetchJson(`${BASE}/stremio/not-a-uuid/${encryptedPassword}/manifest.json`);
  ok(t4.status === 403, `malformed uuid → 403 (got ${t4.status})`);
  const t5 = await fetchJson(`${BASE}/stremio/${uuid}/plain-not-encrypted/manifest.json`);
  ok(t5.status === 403, `plaintext-in-URL credential → 403 (got ${t5.status})`);

  console.log('── real-DB row audit (Neon, direct pg) ──');
  const { Pool } = require_('pg');
  const pool = new Pool({ connectionString: ENV.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
  const shape = await pool.query(
    `SELECT column_name, data_type, is_nullable FROM information_schema.columns
     WHERE table_schema='public' AND table_name='users' ORDER BY ordinal_position`);
  const cols = shape.rows.map((r) => `${r.column_name}:${r.data_type}`);
  ok(cols.join(',') === 'uuid:text,password_hash:text,config:text,salt:text,created_at:timestamp with time zone',
    `users table matches the spec shape exactly (${cols.join(', ')})`);
  const pk = await pool.query(
    `SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
     WHERE i.indrelid='users'::regclass AND i.indisprimary`);
  ok(pk.rows.length === 1 && pk.rows[0].attname === 'uuid', 'PRIMARY KEY is uuid (single key, no extra indexes)');
  const row = (await pool.query('SELECT * FROM users WHERE uuid = $1', [uuid])).rows[0];
  ok(!!row, 'row exists in Neon');
  ok(/^\$2[aby]\$10\$/.test(row.password_hash), 'password_hash is bcrypt cost 10');
  ok(row.config.startsWith('PHX1.'), 'config is AES-256-GCM ciphertext');
  const rowStr = JSON.stringify(row);
  ok(!rowStr.includes(PASSWORD), 'NO plaintext password anywhere in the row');
  ok(!rowStr.includes(MARKER) && !row.config.includes('PHX211'), 'config marker/segments NOT recoverable from the stored ciphertext');
  ok(/^[0-9a-f]{32}$/.test(row.salt), 'salt = 16 random bytes, hex');
  ok(!!row.created_at, 'created_at present (TIMESTAMPTZ DEFAULT NOW())');
  ok(uStore.decryptText(row.config).includes(MARKER), 'config decrypts server-side to the saved JSON');
  await pool.end();

  console.log('── legacy layers untouched ──');
  const bare = await fetchJson(`${BASE}/manifest.json`);
  ok(bare.status === 200 && bare.body?.id === 'community.phoenix.addon', 'bare /manifest.json → 200');
  const legacy = await fetchJson(`${BASE}/stremio/${randomUUID()}/manifest.json`);
  ok(legacy.status === 200, 'legacy one-segment /stremio/<uuid>/manifest.json → 200 (uuid-only accounts unaffected)');
  const health = await fetchJson(`${BASE}/debug/userstore`);
  ok(health.status === 200 && health.body?.accounts >= 1 && health.body?.secretKey === true, `/debug/userstore: accounts=${health.body?.accounts} secretKey=${health.body?.secretKey}`);

  console.log('── cleanup (leave no test rows in prod DB) ──');
  const pool2 = new Pool({ connectionString: ENV.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
  await pool2.query('DELETE FROM users WHERE uuid = $1', [uuid]);
  const gone = (await pool2.query('SELECT uuid FROM users WHERE uuid = $1', [uuid])).rows.length;
  await pool2.end();
  ok(gone === 0, 'test row deleted from Neon');
  // Fresh token for the SAME password → unique cache key (random IV) → real
  // DB lookup → row gone → 403. (The ORIGINAL token may ride the ≤60s auth
  // cache by design — revocation window documented in userStore.cjs.)
  const freshEnc = uStore.encryptText(PASSWORD);
  const afterDel = await fetchJson(`${BASE}/stremio/${uuid}/${freshEnc}/manifest.json`);
  ok(afterDel.status === 403, `post-delete fresh credential → 403 (no orphan access, got ${afterDel.status})`);
  cleanupUuid = null;
} catch (e) {
  fail++;
  console.error('  ✗ e2e crashed:', e?.message || e);
} finally {
  child.kill('SIGTERM');
}

out(`\ntask211_user_accounts_e2e: ${pass} pass / ${fail} fail`);
// give the async pipe buffers a beat before exit
await new Promise((r) => setTimeout(r, 300));
process.exit(fail ? 1 : 0);
