#!/usr/bin/env node
// Task 211 — hermetic unit battery for the COMPACT USER ACCOUNT system
// (user-ordered spec: pg pool + Neon, `users` table, bcrypt(10) hashes,
// AES-256-GCM(SECRET_KEY) config at rest, encryptedPassword credentials).
//
// Runs fully offline: task200_fakepg_preload.cjs injects the FakePool into
// the require cache BEFORE userStore.cjs loads, so every DB touch lands in
// an in-memory Map. SECRET_KEY is pinned by the test itself.
import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
process.env.SECRET_KEY = 'task211-unit-test-key';
require_('./task200_fakepg_preload.cjs'); // must run BEFORE userStore requires pg
const userStore = require_('../src/utils/userStore.cjs');
const crypto = await import('crypto');

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.error(`  ✗ ${label}`); }
}

console.log('── Task 211 unit: AES-256-GCM codec ──');
{
  const ct = userStore.encryptText('hello phoenix');
  ok(ct.startsWith('PHX1.'), 'ciphertext carries the PHX1 version prefix');
  const token = ct.slice(5);
  ok(!/[+/=]/.test(token) && !token.includes('/'), 'base64url token is URL-safe (no + / =)');
  ok(userStore.decryptText(ct) === 'hello phoenix', 'decrypt(encrypt(x)) === x');
  ok(userStore.encryptText('same') !== userStore.encryptText('same'), 'random IV: identical plaintexts never repeat ciphertext');
  const bytes = Buffer.from(token, 'base64url');
  ok(bytes.length >= 12 + 16 + 1, 'payload packs iv(12)+tag(16)+ciphertext');
  // tamper: flip a ciphertext byte
  const raw = Buffer.from(token, 'base64url');
  raw[raw.length - 1] ^= 0x01;
  let threw = false;
  try { userStore.decryptText('PHX1.' + raw.toString('base64url')); } catch { threw = true; }
  ok(threw, 'GCM auth: tampered ciphertext throws');
  // wrong key
  const realKey = process.env.SECRET_KEY;
  process.env.SECRET_KEY = 'a-completely-different-key';
  threw = false;
  try { userStore.decryptText(ct); } catch { threw = true; }
  ok(threw, 'foreign SECRET_KEY throws (credentials are deployment-bound)');
  process.env.SECRET_KEY = realKey;
  threw = false;
  try { userStore.decryptText('not-a-phx1-token'); } catch { threw = true; }
  ok(threw, 'unknown ciphertext format throws');
  // aesKey derivation is deterministic + 32B
  const k1 = userStore.aesKey();
  ok(Buffer.isBuffer(k1) && k1.length === 32, 'SECRET_KEY derives a 32-byte AES-256 key');
}

console.log('── Task 211 unit: bcrypt(10) + salt shape ──');
{
  const out = await userStore.createUserAccount('s3cret-pw-42', { marker: 'unit-211', source_cineby: 'on' });
  ok(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(out.uuid), 'uuid is a v4 (crypto.randomUUID)');
  ok(out.encryptedPassword.startsWith('PHX1.'), 'encryptedPassword is a PHX1 token');
  ok(userStore.decryptText(out.encryptedPassword) === 's3cret-pw-42', 'encryptedPassword decrypts to the user password');
  // inspect the row the FakePool captured
  const { Pool } = require_('pg');
  const pool = new Pool();
  const row = (await pool.query('SELECT uuid, password_hash, config, salt FROM users WHERE uuid = $1', [out.uuid])).rows[0];
  ok(!!row, 'row inserted into users');
  ok(/^\$2[aby]\$10\$/.test(row.password_hash), 'password_hash is a bcrypt cost-10 hash');
  ok(!row.password_hash.includes('s3cret-pw-42') && JSON.stringify(row).indexOf('s3cret-pw-42') === -1, 'NO plaintext password anywhere in the row');
  ok(/^[0-9a-f]{32}$/.test(row.salt), 'salt is 16 random bytes, hex (32 chars)');
  ok(row.config.startsWith('PHX1.'), 'config column is AES-256-GCM ciphertext');
  ok(!row.config.includes('unit-211'), 'config marker NOT recoverable from the stored ciphertext');
  ok(JSON.parse(userStore.decryptText(row.config)).marker === 'unit-211', 'config decrypts back to the saved JSON');

  console.log('── Task 211 unit: authenticateUserAccount ──');
  const good = await userStore.authenticateUserAccount(out.uuid, out.encryptedPassword);
  ok(!!good && good.uuid === out.uuid, 'valid credential authenticates');
  ok(good.config && good.config.source_cineby === 'on', 'authenticated request carries the DECRYPTED config');
  let threw2 = false;
  try { userStore.decryptText('PHX1.' + Buffer.from('garbage!!!').toString('base64url')); } catch { threw2 = true; }
  ok(threw2, 'malformed credential fails decryption');
  ok((await userStore.authenticateUserAccount(out.uuid, 'PHX1.' + Buffer.from('garbage!!!').toString('base64url'))) === null, 'tampered credential → null (403)');
  const wrongEnc = userStore.encryptText('not-my-password');
  ok((await userStore.authenticateUserAccount(out.uuid, wrongEnc)) === null, 'valid token, WRONG password → bcrypt rejects → null (403)');
  ok((await userStore.authenticateUserAccount(crypto.randomUUID(), userStore.encryptText('whatever'))) === null, 'unknown uuid → null (403, timing-equalized bcrypt)');
  ok((await userStore.authenticateUserAccount('not-a-uuid', out.encryptedPassword)) === null, 'malformed uuid → null (never reaches the DB)');
  // second user: credentials must not cross
  const other = await userStore.createUserAccount('other-pw', { marker: 'other' });
  ok((await userStore.authenticateUserAccount(out.uuid, other.encryptedPassword)) === null, 'user B credential cannot open user A account');
}

console.log('── Task 211 unit: health surfaces accounts + secretKey ──');
{
  const h = await userStore.health();
  ok(h.enabled === true && h.connected === true, 'fake store reports enabled+connected');
  ok(h.secretKey === true, 'health reports SECRET_KEY presence (never the value)');
  ok(typeof h.accounts === 'number' && h.accounts >= 2, `health counts users-table accounts (${h.accounts})`);
}

console.log(`\ntask211_user_accounts_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
