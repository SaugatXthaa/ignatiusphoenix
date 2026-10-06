// src/utils/userStore.cjs — Task 192: UUID CREDENTIAL ACCOUNTS on Neon Postgres
//
// Port of the AIOMetadata (github.com/cedya77/aiometadata, addon/lib/database.ts
// + configApi.js) per-user configuration account model — SAME-TO-SAME contract:
//   • user_configs / trusted_uuids tables, PostgreSQL dialect VERBATIM
//   • bcrypt(12) password hashes, with the SHA-256 (raw + trimmed) legacy
//     verify path and the automatic SHA-256 → bcrypt rehash-on-verify
//   • configHash = md5(config minus configHash).hex[0..16] embedded in the
//     stored config on every write
//   • generateUserUUID = crypto.randomUUID()
//   • verifyUserAndGetConfig / saveUserConfig(upsert) / trust / untrust
//
// Storage is Neon Postgres via DATABASE_URL (pooled connection string from
// `neon link` / the Render env). When DATABASE_URL is absent (local dev without
// a linked branch) the store reports enabled=false and every account endpoint
// degrades to a clean 503 — the addon itself keeps booting and serving exactly
// as before (the sync-id store in configSync.cjs remains the live layer; this
// module is the DURABLE cross-device/cross-redeploy layer behind it).

const crypto = require('crypto');

let bcrypt = null;
let Pool = null;
try { bcrypt = require('bcryptjs'); } catch { /* dependency missing — store disabled */ }
try { ({ Pool } = require('pg')); } catch { /* dependency missing — store disabled */ }

// ── repo cache discipline (Task 95/177/189): capped, TTL'd, evict-oldest ───
const CONFIG_CACHE_MAX = 500;               // parsed configs per process
const CONFIG_CACHE_TTL_MS = 10 * 60 * 1000; // 10 min read-through TTL
const NEG_TTL_MS = 60 * 1000;               // unknown-uuid negative cache
const REHYDRATE_BUDGET_MS = 4000;           // never hold a stream past this

const configCache = new Map(); // userUUID -> { config, at }
const negCache = new Map();    // userUUID -> missedAt
const inflight = new Map();    // userUUID -> Promise (stampede guard)

const state = {
  pool: null,
  connected: false,
  initialized: false,
  initPromise: null,
  lastError: null,
  endpointHost: null,
  database: null,
  lastConnectMs: null,
};

function enabled() {
  // Only a real Postgres URL enables the store — reject placeholder URLs
  // (e.g. a platform-injected file:/sqlite scaffold value) cleanly.
  return !!(
    Pool && bcrypt
    && /^postgres(ql)?:\/\//i.test(String(process.env.DATABASE_URL || ''))
  );
}

function parseEndpoint(uri) {
  try {
    const u = new URL(uri);
    state.endpointHost = u.hostname;
    state.database = u.pathname.replace(/^\//, '') || null;
  } catch { /* keep nulls */ }
}

// AIOMetadata database.ts initialize(): lazy singleton, SELECT 1 probe, then
// CREATE TABLE IF NOT EXISTS (PG dialect verbatim).
function initialize() {
  if (state.initPromise) return state.initPromise;
  state.initPromise = (async () => {
    if (!enabled()) {
      state.lastError = !process.env.DATABASE_URL
        ? 'DATABASE_URL is not set'
        : 'pg/bcryptjs dependency unavailable';
      return false;
    }
    const t0 = Date.now();
    try {
      parseEndpoint(process.env.DATABASE_URL);
      state.pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
      await state.pool.query('SELECT 1');
      state.connected = true;
      state.lastConnectMs = Date.now() - t0;
      state.lastError = null;
      await createTables();
      state.initialized = true;
      return true;
    } catch (error) {
      state.connected = false;
      state.lastError = String(error?.message || error).slice(0, 200);
      state.initPromise = null; // allow a later request to retry the connect
      return false;
    }
  })();
  return state.initPromise;
}

// AIOMetadata createPostgreSQLTables() — the two account tables, verbatim.
// Task 192: this Neon project already carried a divergent, EMPTY user_configs
// (uuid/metadata shape) from an earlier scaffold — it is renamed aside
// (user_configs_pre192_<ts>, never dropped) so the AIOMetadata schema can be
// created exactly as the reference defines it. trusted_uuids already matched.
async function createTables() {
  try {
    const tbl = await getQuery(
      `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name='user_configs'`);
    const col = await getQuery(
      `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='user_configs' AND column_name='config_data'`);
    if (tbl && !col) {
      const suffix = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
      await runQuery(`ALTER TABLE user_configs RENAME TO user_configs_pre192_${suffix}`);
    }
  } catch (e) {
    state.lastError = `pre192 migration check failed: ${String(e?.message || e).slice(0, 120)}`;
  }
  const queries = [
    `CREATE TABLE IF NOT EXISTS user_configs (
      id SERIAL PRIMARY KEY,
      user_uuid VARCHAR(255) UNIQUE NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      config_data JSONB NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_user_configs_created_at ON user_configs(created_at)`,
    `CREATE TABLE IF NOT EXISTS trusted_uuids (
      user_uuid VARCHAR(255) UNIQUE NOT NULL,
      trusted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    // Task 195: DURABLE UPLOADS — Render's disk is ephemeral (every deploy
    // wipes public/uploads/), so uploaded images are persisted here with the
    // disk copy demoted to an L1 cache. Name is the random-prefixed filename
    // already served from /public/uploads/<name>.
    `CREATE TABLE IF NOT EXISTS uploads (
      name VARCHAR(160) PRIMARY KEY,
      mime VARCHAR(64) NOT NULL,
      bytes INTEGER NOT NULL,
      data BYTEA NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
  ];
  for (const query of queries) await runQuery(query);
}

// ── low-level helpers (AIOMetadata runQuery/getQuery PG branch) ────────────
async function runQuery(query, params = []) {
  return state.pool.query(query, params);
}
async function getQuery(query, params = []) {
  const result = await state.pool.query(query, params);
  return result.rows[0] ?? null;
}

// ── password primitives (database.ts:54-75, verbatim semantics) ────────────
// Task 200 (login speed): bcrypt cost 12 → 10. Measured on the Render free
// tier (0.1 CPU): cost-12 hash ≈ 12-15s and compare ≈ 2.5-3.5s — the whole
// "login takes forever" report (img 5056). Cost 10 stays at the OWASP floor
// while cutting every bcrypt op ~4x. Legacy cost-12 hashes are transparently
// downgraded by rehashDowngradeAsync() after a successful verify, so every
// existing account becomes permanently faster after ONE more login.
const BCRYPT_ROUNDS = 10;

async function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

// Task 200: fire-and-forget cost downgrade for legacy bcrypt hashes. Never
// blocks the caller (login latency must not include the rehash), single-flight
// per uuid, and silently records failures in state.lastError.
const rehashInflight = new Set();
function bcryptCostOf(hash) {
  const m = /^\$2[aby]\$(\d{2})\$/.exec(String(hash || ''));
  return m ? parseInt(m[1], 10) : null;
}
async function rehashDowngradeAsync(userUUID, password, storedHash) {
  try {
    const cost = bcryptCostOf(storedHash);
    if (!cost || cost <= BCRYPT_ROUNDS || rehashInflight.has(userUUID)) return;
    rehashInflight.add(userUUID);
    (async () => {
      try {
        const newHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
        if (!(await initialize())) return;
        await runQuery(
          'UPDATE user_configs SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE user_uuid = $2',
          [newHash, userUUID]
        );
      } catch (error) {
        state.lastError = `bcrypt downgrade failed: ${String(error?.message || error).slice(0, 120)}`;
      } finally {
        rehashInflight.delete(userUUID);
      }
    })();
  } catch { /* never throw from a fire-and-forget */ }
}

async function verifyPasswordHash(password, storedHash) {
  try {
    const bcryptMatch = await bcrypt.compare(password, storedHash);
    if (bcryptMatch) return true;
  } catch (error) {
    // Not a bcrypt hash, continue to SHA-256 check
  }
  const hashRaw = crypto.createHash('sha256').update(password).digest('hex');
  const hashTrim = crypto.createHash('sha256').update((password || '').trim()).digest('hex');
  return storedHash === hashRaw || storedHash === hashTrim;
}

function isBcryptHash(hash) {
  return hash.startsWith('$2a$') || hash.startsWith('$2b$') || hash.startsWith('$2y$');
}

function generateUserUUID() {
  return crypto.randomUUID();
}

// AIOMetadata saveUserConfig(): the configHash travels INSIDE the stored
// config (md5 of the config minus its own configHash key, 16 hex chars).
function configHashOf(normalizedConfig) {
  const configForHash = { ...normalizedConfig };
  delete configForHash.configHash;
  return crypto.createHash('md5').update(JSON.stringify(configForHash)).digest('hex').substring(0, 16);
}

// ── cache helpers ───────────────────────────────────────────────────────────
function cacheSet(userUUID, config) {
  if (configCache.has(userUUID)) configCache.delete(userUUID);
  configCache.set(userUUID, { config, at: Date.now() });
  if (configCache.size > CONFIG_CACHE_MAX) {
    configCache.delete(configCache.keys().next().value);
  }
}
function cacheGet(userUUID) {
  const e = configCache.get(userUUID);
  if (!e) return null;
  if (Date.now() - e.at > CONFIG_CACHE_TTL_MS) { configCache.delete(userUUID); return null; }
  return e.config;
}
function cacheDel(userUUID) { configCache.delete(userUUID); }

// ── core account methods (database.ts PG branch, verbatim SQL) ─────────────
async function saveUserConfig(userUUID, passwordHash, configData) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');

  let normalizedConfig = configData;
  if (typeof normalizedConfig === 'string') {
    try { normalizedConfig = JSON.parse(normalizedConfig); } catch { normalizedConfig = null; }
  }

  let configJson;
  if (normalizedConfig && typeof normalizedConfig === 'object' && !Array.isArray(normalizedConfig)) {
    configJson = JSON.stringify({ ...normalizedConfig, configHash: configHashOf(normalizedConfig) });
  } else {
    configJson = typeof configData === 'string' ? configData : JSON.stringify(configData);
  }

  // PG upsert — AIOMetadata verbatim
  await runQuery(
    `INSERT INTO user_configs (user_uuid, password_hash, config_data, created_at, updated_at)
     VALUES ($1, $2, $3, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
     ON CONFLICT (user_uuid)
     DO UPDATE SET password_hash = $2, config_data = $3, updated_at = CURRENT_TIMESTAMP`,
    [userUUID, passwordHash, configJson]
  );

  cacheDel(userUUID);
  try { return JSON.parse(configJson); } catch { return null; }
}

async function getUserConfig(userUUID) {
  const cached = cacheGet(userUUID);
  if (cached) return cached;
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  const row = await getQuery('SELECT config_data FROM user_configs WHERE user_uuid = $1', [userUUID]);
  if (!row) return null;
  try {
    const config = typeof row.config_data === 'string' ? JSON.parse(row.config_data) : row.config_data;
    cacheSet(userUUID, config);
    return config;
  } catch (error) {
    return null;
  }
}

async function getUser(userUUID) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  return getQuery('SELECT user_uuid, password_hash, created_at FROM user_configs WHERE user_uuid = $1', [userUUID]);
}

// Task 200 core: verify + return BOTH the config and the stored hash so the
// update route can reuse the ALREADY-VERIFIED hash instead of re-hashing the
// same password from scratch (measured 12-15s on the free tier — the dominant
// cost of the 18.6s save). The SHA-256 → bcrypt legacy migration stays here;
// the cost downgrade is the caller's fire-and-forget (rehashDowngradeAsync)
// so this function never extends the login latency with extra hashing.
async function verifyUserGetConfigAndHash(userUUID, password) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  const row = await getQuery('SELECT password_hash, config_data FROM user_configs WHERE user_uuid = $1', [userUUID]);
  if (!row) return null;

  let storedHash = row.password_hash;
  const isValidPassword = await verifyPasswordHash(password, storedHash);
  if (!isValidPassword) return null;

  if (!isBcryptHash(storedHash)) {
    try {
      const newBcryptHash = await hashPassword(password);
      await runQuery(
        'UPDATE user_configs SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE user_uuid = $2',
        [newBcryptHash, userUUID]
      );
      // Task 200 correctness: the caller may persist this hash back (update
      // route reuses it instead of re-hashing) — it must be the EFFECTIVE
      // (migrated) hash, or the upsert would resurrect the legacy value.
      storedHash = newBcryptHash;
    } catch (error) {
      state.lastError = `bcrypt migration failed: ${String(error?.message || error).slice(0, 120)}`;
    }
  }

  let config = null;
  try {
    config = typeof row.config_data === 'string' ? JSON.parse(row.config_data) : row.config_data;
  } catch {
    return null;
  }
  return { config, passwordHash: storedHash };
}

// AIOMetadata verifyUserAndGetConfig() — config-only wrapper for compat.
async function verifyUserAndGetConfig(userUUID, password) {
  const out = await verifyUserGetConfigAndHash(userUUID, password);
  return out ? out.config : null;
}

async function verifyPassword(userUUID, password) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  const row = await getQuery('SELECT password_hash FROM user_configs WHERE user_uuid = $1', [userUUID]);
  if (!row) return false;
  return verifyPasswordHash(password, row.password_hash);
}

// AIOMetadata trustUUID / isUUIDTrusted / untrustUUID (PG branch verbatim)
async function trustUUID(userUUID) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  await runQuery(
    `INSERT INTO trusted_uuids (user_uuid, trusted_at) VALUES ($1, CURRENT_TIMESTAMP)
     ON CONFLICT (user_uuid) DO UPDATE SET trusted_at = CURRENT_TIMESTAMP`,
    [userUUID]
  );
}

async function isUUIDTrusted(userUUID) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  const row = await getQuery('SELECT trusted_at FROM trusted_uuids WHERE user_uuid = $1', [userUUID]);
  return !!row;
}

async function untrustUUID(userUUID) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  await runQuery('DELETE FROM trusted_uuids WHERE user_uuid = $1', [userUUID]);
}

// ── bridge helpers for the sync-id store ────────────────────────────────────
// A UUID account's deterministic sync id: 'u' + uuid-without-dashes (33 chars,
// inside configSync's 4-48 [a-zA-Z0-9_-] rule). Same derivation everywhere
// (segment middleware, account endpoints, configure page) so the account's
// store entry is stable across devices, instances and redeploys.
function sidForUuid(userUUID) {
  return `u${String(userUUID || '').replace(/-/g, '').toLowerCase()}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuid(s) { return UUID_RE.test(String(s || '')); }

// Store-miss rehydrate used by the segment middleware: pull the account
// snapshot from Neon into configSync under the account's deterministic sid.
// Budget-capped (REHYDRATE_BUDGET_MS) so a slow Neon can never stall streams;
// single-flight + short negative cache keep repeat misses cheap.
async function rehydrateIntoSyncStore(userUUID) {
  if (!enabled()) return null;
  const now = Date.now();
  const missedAt = negCache.get(userUUID);
  if (missedAt && now - missedAt < NEG_TTL_MS) return null;
  const sid = sidForUuid(userUUID);
  try {
    let p = inflight.get(userUUID);
    if (!p) {
      p = Promise.race([
        getUserConfig(userUUID),
        new Promise((resolve) => setTimeout(() => resolve(undefined), REHYDRATE_BUDGET_MS)),
      ]).finally(() => inflight.delete(userUUID));
      inflight.set(userUUID, p);
    }
    const config = await p;
    if (config === undefined) return null;              // budget exceeded — treat as miss
    if (!config || typeof config !== 'object') {         // unknown uuid
      negCache.set(userUUID, now);
      if (negCache.size > 300) negCache.delete(negCache.keys().next().value);
      return null;
    }
    negCache.delete(userUUID);
    const { setConfig } = require('./configSync.cjs');
    const out = setConfig(sid, config);
    return out.ok ? { sid, config } : null;
  } catch {
    return null;
  }
}

// ── Task 195: durable uploads (Neon-backed, disk is only a cache) ──────────
// saveUpload is idempotent per name (ON CONFLICT DO NOTHING — the random
// 4-byte prefix makes collisions negligible and re-seeding harmless).
async function saveUpload(name, mime, data) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  await runQuery(
    `INSERT INTO uploads (name, mime, bytes, data) VALUES ($1, $2, $3, $4)
     ON CONFLICT (name) DO NOTHING`,
    [name, mime, data.length, data]
  );
}

// pg returns BYTEA as a Buffer — served as-is by the /public/uploads fallback.
async function getUpload(name) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  const row = await getQuery('SELECT mime, bytes, data FROM uploads WHERE name = $1', [name]);
  if (!row || !row.data) return null;
  return { name, mime: row.mime, bytes: row.bytes, data: row.data };
}

// ── diagnostics for /debug/userstore ────────────────────────────────────────
async function health() {
  if (!enabled()) {
    return {
      enabled: false, connected: false, endpointHost: state.endpointHost, database: state.database,
      users: null, trusted: null, connectMs: null, tablesReady: state.initialized, lastError: state.lastError,
    };
  }
  if (!(await initialize())) {
    return {
      enabled: true, connected: false, endpointHost: state.endpointHost, database: state.database,
      users: null, trusted: null, connectMs: null, tablesReady: state.initialized, lastError: state.lastError,
    };
  }
  const info = {
    enabled: true,
    connected: false,
    endpointHost: state.endpointHost,
    database: state.database,
    users: null,
    trusted: null,
    connectMs: null,
    tablesReady: state.initialized,
    lastError: state.lastError,
  };
  const t0 = Date.now();
  try {
    const ping = await runQuery('SELECT 1');
    info.connected = !!ping;
    info.connectMs = Date.now() - t0;
    const users = await getQuery('SELECT COUNT(*)::int AS count FROM user_configs');
    info.users = users ? users.count : null;
    const trusted = await getQuery('SELECT COUNT(*)::int AS count FROM trusted_uuids');
    info.trusted = trusted ? trusted.count : null;
    info.lastError = null;
  } catch (error) {
    info.lastError = String(error?.message || error).slice(0, 200);
  }
  return info;
}

module.exports = {
  initialize, enabled, health,
  hashPassword, verifyPasswordHash, isBcryptHash, generateUserUUID,
  verifyUserGetConfigAndHash, verifyUserAndGetConfig, rehashDowngradeAsync, BCRYPT_ROUNDS,
  saveUserConfig, getUserConfig, getUser, verifyPassword,
  trustUUID, isUUIDTrusted, untrustUUID,
  sidForUuid, isUuid, rehydrateIntoSyncStore,
  saveUpload, getUpload,
  REHYDRATE_BUDGET_MS,
};
