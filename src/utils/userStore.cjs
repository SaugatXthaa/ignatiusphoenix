// src/utils/userStore.cjs — Task 192: UUID CREDENTIAL ACCOUNTS on the SQL store
// Task 274: Turso libSQL ONLY (src/utils/sqlPool.cjs is the driver seam; the
// dual-mode/pg era is removed). All SQL shapes, hashes, blob codecs and JSON
// contracts are unchanged.
//
// Port of the AIOMetadata (github.com/cedya77/aiometadata, addon/lib/database.ts
// + configApi.js) per-user configuration account model — SAME-TO-SAME contract:
//   • user_configs / trusted_uuids tables
//   • configHash = md5(config minus configHash).hex[0..16] embedded in the
//     stored config on every write
//   • generateUserUUID = crypto.randomUUID()
//   • verifyUserAndGetConfig / saveUserConfig(upsert) / trust / untrust
//
// Task 202 — STORAGE + LATENCY REDESIGN (user order: "optimize the uuid and
// password for database to consume/use extremely less storage space without
// creating any issue or errors or latency, so more users can create uuid
// credentials and password with quicker login less latency. Reset the
// database storage to fresh start."):
//
//   ┌───────────────┬──────────────────────────────────┬─────────────────────┐
//   │ field         │ before (AIOMetadata verbatim)     │ after (Task 202)    │
//   ├───────────────┼──────────────────────────────────┼─────────────────────┤
//   │ row id        │ SERIAL + separate UNIQUE index    │ uuid PRIMARY KEY    │
//   │ user_uuid     │ VARCHAR(255) "36 chars" ≈ 37-60B  │ native uuid = 16B   │
//   │ password_hash │ bcrypt(10) text, 60 chars         │ BYTEA 49B:          │
//   │               │ verify ≈ 60-100ms on 0.1-CPU      │ [ver u8][salt 16B]  │
//   │               │                                   │ [sha256 32B],       │
//   │               │                                   │ verify < 0.1ms      │
//   │ config_data   │ JSONB (expanded binary tree,      │ BYTEA = gzip(JSON,  │
//   │               │ often 1.5-3x the raw JSON)        │ level 9) ≈ 1/5 size │
//   │ timestamps    │ TIMESTAMP (8B, no tz)             │ TIMESTAMPTZ (8B)    │
//   └───────────────┴──────────────────────────────────┴─────────────────────┘
//
// Per-account storage drops from ≈11KB to ≈2KB for a typical config (~5x);
// login drops the 60-100ms bcrypt compare — verification is a single sha256
// over the per-user salt. The JSON contract of every /api/config/* route is
// UNCHANGED: configVersion/configHash keep living inside the config JSON and
// compress with it; pg hands BYTEA back as Buffers, so the verified hash a
// route reuses for its upsert is the same 49B Buffer — zero re-hash.
//
// SECURITY NOTE (explicit trade-off, user-ordered): salted SHA-256 is not
// memory-hard like bcrypt. The threat model is a hosted streaming-config
// gate, per-user 16B random salts defeat rainbow tables, and the login speed
// / storage budget was the explicit requirement. Legacy bcrypt and legacy
// bare SHA-256 hex hashes still VERIFY (transparent upgrade to the new
// format on the next successful verify) so a restored/legacy row can never
// lock its owner out.
//
// Storage is Turso libSQL via DATABASE_URL (libsql:// URL + TURSO_AUTH_TOKEN
// from the Render env). When DATABASE_URL is absent (local dev without a
// database) the store reports enabled=false and every account endpoint
// degrades to a clean 503 — the addon itself keeps booting and serving exactly
// as before (the sync-id store in configSync.cjs remains the live layer; this
// module is the DURABLE cross-device/cross-redeploy layer behind it).

const crypto = require('crypto');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

// ── Task 211: zero-dependency .env loader ─────────────────────────────────
// The user-order spec reads DATABASE_URL (+ SECRET_KEY) from .env. Render
// injects the same names as real env vars and MUST win over the file, so
// existing process.env entries are never overridden. No dotenv dependency:
// the Dockerfile/npm-ci layer stays untouched.
function loadDotEnv() {
  try {
    const envPath = path.join(__dirname, '..', '..', '.env');
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of String(raw).split(/\r?\n/)) {
      if (!line || /^\s*#/.test(line)) continue;
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!m) continue;
      let value = m[2];
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (process.env[m[1]] === undefined || process.env[m[1]] === null || process.env[m[1]] === '') {
        process.env[m[1]] = value;
      }
    }
  } catch { /* no .env file — Render env vars (or nothing) apply */ }
}
loadDotEnv();

let bcrypt = null;
try { bcrypt = require('bcryptjs'); } catch { /* dependency missing — legacy verify degrades to sha256 only */ }
const sqlPool = require('./sqlPool.cjs'); // Task 273: dual-mode driver (pg | libsql)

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
  // Task 274: only a libsql (Turso) URL enables the store — placeholder URLs
  // (e.g. a platform-injected file:/sqlite scaffold
  // value) are still rejected cleanly, and a tokenless libsql:// can only
  // 401 so it stays disabled too.
  return !!sqlPool.driverAvailable(sqlPool.dialectOf(String(process.env.DATABASE_URL || '')));
}

function parseEndpoint(uri) {
  try {
    const u = new URL(uri);
    state.endpointHost = u.hostname;
    state.database = u.pathname.replace(/^\//, '') || null;
    // libsql://phoenix-ignatiusphoenix.<region>.turso.io has no db path —
    // label health/debug output with the host's first segment instead.
    if (!state.database && sqlPool.dialectOf(uri) === 'libsql') {
      state.database = u.hostname.split('.')[0] || null;
    }
  } catch { /* keep nulls */ }
}

// Lazy singleton: SELECT 1 probe, then the Task 202 v2 schema.
function initialize() {
  if (state.initPromise) return state.initPromise;
  state.initPromise = (async () => {
    if (!enabled()) {
      state.lastError = !process.env.DATABASE_URL
        ? 'DATABASE_URL is not set'
        : 'sql driver unavailable';
      return false;
    }
    const t0 = Date.now();
    try {
      parseEndpoint(process.env.DATABASE_URL);
      // Task 274: driver is Turso libsql, selected by URL scheme — the
      // token-resolved client is the only path.
      const { pool } = await sqlPool.createStorePool({ max: 5, connectionTimeoutMs: 10000 });
      if (!pool) throw new Error('sql driver unavailable');
      state.pool = pool;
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

// Task 285 r13: true once the security_email column is confirmed present on
// BOTH tables (fresh CREATE TABLE, successful ALTER, or pre-existing column).
let emailColumnsOk = false;

// Task 202 v2 schema (Task 274: Turso-only — the legacy-shape probe, pg DDL
// and RLS blocks are gone; a fresh Turso
// database starts v2-shaped, and libSQL has no RLS — token-layer auth is
// the database gate; the API layer's per-request authorization stays the
// primary gate exactly as before).
async function createTables() {
  const queries = [
    // v2: minimal tuple. uuid TEXT PK = ~36B + ONE btree (the PK itself); no
    // SERIAL, no secondary unique index, no padding.
    `CREATE TABLE IF NOT EXISTS user_configs (
      user_uuid TEXT PRIMARY KEY,
      password_hash BLOB NOT NULL,
      config_data BLOB NOT NULL,
      security_email TEXT,
      -- Task 516: the Stream Badge gist-token remember (salted hash of the user's GitHub
      -- token + display fingerprint + gist bookkeeping; never the token itself)
      gist_token_hash BLOB,
      gist_token_fp TEXT,
      gist_gist_id TEXT,
      gist_login TEXT,
      -- Task 555: the Stream Badge editor pack (the chip state JSON, gzip blob) — the
      -- pack syncs with the DB like every other configuration setting (owner law), so
      -- a login on any device shows the saved badges. It deliberately does NOT ride
      -- config_data: the pack alone compresses to ~460KB, which against the shared
      -- 512KB durable config ceiling would 413 every save. Own column, own ceiling.
      badge_pack BLOB,
      created_at TEXT NOT NULL DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now')),
      updated_at TEXT NOT NULL DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now'))
    )`,
    `CREATE TABLE IF NOT EXISTS trusted_uuids (
      user_uuid TEXT PRIMARY KEY,
      trusted_at TEXT NOT NULL DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now'))
    )`,
    // Task 211 — user-ordered compact account table. SEPARATE from the
    // Task 192/202 account layer above (user_configs keeps serving the
    // configure-page accounts untouched). Exactly the spec'd shape: uuid
    // TEXT PK (crypto.randomUUID()), bcrypt(10) password_hash TEXT, config
    // TEXT = AES-256-GCM(SECRET_KEY) ciphertext of the config JSON, salt
    // TEXT = 16 random bytes hex. No indexes beyond the PK — single small
    // table, minimal storage.
    `CREATE TABLE IF NOT EXISTS users (
      uuid TEXT PRIMARY KEY,
      password_hash TEXT NOT NULL,
      config TEXT NOT NULL,
      salt TEXT NOT NULL,
      security_email TEXT,
      created_at TEXT DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now'))
    )`,
    // Task 195: DURABLE UPLOADS — Render's disk is ephemeral (every deploy
    // wipes public/uploads/), so uploaded images are persisted here with the
    // disk copy demoted to an L1 cache. Name is the random-prefixed filename
    // already served from /public/uploads/<name>.
    `CREATE TABLE IF NOT EXISTS uploads (
      name TEXT PRIMARY KEY,
      mime TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      data BLOB NOT NULL,
      created_at TEXT DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now'))
    )`,
    // r23 security-audit run-1 (NV `storage-accumulation`): the daily
    // durable-bytes budget read scans TODAY's rows — keep it indexed.
    `CREATE INDEX IF NOT EXISTS uploads_created_at_idx ON uploads(created_at)`,
    // r23 prod bounded test batch MEASURED the durable row limit: 16MB BLOB
    // rows persist, 20MB rows FAIL (the driver/HTTP layer rejects them —
    // saveUpload throws, the route degrades to disk-only). Uploads larger
    // than the chunk threshold persist as CHUNK rows here (part-ordered
    // slices, metadata written LAST so a partial write is never readable);
    // getUpload reassembles. Chunks sweep with the same retention cutoff.
    `CREATE TABLE IF NOT EXISTS upload_chunks (
      name TEXT NOT NULL,
      part INTEGER NOT NULL,
      data BLOB NOT NULL,
      created_at TEXT DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now')),
      PRIMARY KEY (name, part)
    )`,
    `CREATE INDEX IF NOT EXISTS upload_chunks_created_at_idx ON upload_chunks(created_at)`,
    // Task 232 — INSTALL HINTS. Stremio/Nuvio never call home about installs,
    // but they DO fetch the addon's manifest (install, app start, update
    // checks) and its streams. Every such hit on an account install is a
    // durable "this version is in the app" signal: version_id '__main__'
    // marks the main account addon, any other id is a config-version addon.
    // Writes are throttled + fire-and-forget (see noteInstallHit) — the
    // request path never waits on this table.
    `CREATE TABLE IF NOT EXISTS install_hints (
      user_uuid TEXT NOT NULL,
      version_id TEXT NOT NULL,
      last_seen INTEGER NOT NULL,
      PRIMARY KEY (user_uuid, version_id)
    )`,
    // Task 243: which account OWNS each config-version sid. The s-form
    // (/s<sid>/…) carries no uuid, so a store miss (Render restart wiped
    // /tmp + memory) could only fail-open to ALL sources — the exact
    // "version addon serves the main config" class. This map lets the
    // s-form rehydrate the owner account from the store and re-bridge the
    // version's real saved snapshot instead.
    `CREATE TABLE IF NOT EXISTS version_sids (
      sid TEXT PRIMARY KEY,
      user_uuid TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    // r26 — RECENT CHANGES SYNC (user: "want the card to also log
    // stream-count changes or provider-health shifts (not just settings),
    // and also want entries to sync across devices"). One lean table for
    // BOTH feeds: uuid = '' marks the addon's own GLOBAL events (provider
    // health flips, per-source stream-count shifts, emitted by the source
    // monitor); uuid = <account uuid> marks that account's dashboard feed
    // (settings changes pushed by the configure UI). UNIQUE (uuid, t, m) +
    // INSERT OR IGNORE makes client re-pushes idempotent (SQLite treats NULL
    // as distinct in UNIQUE, hence the '' sentinel, never NULL). Rows are
    // ~150B and hard-capped per side (40 per account, 80 global, pruned on
    // write) — the table cannot grow with traffic.
    `CREATE TABLE IF NOT EXISTS activity_events (
      id INTEGER PRIMARY KEY,
      uuid TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'settings',
      m TEXT NOT NULL,
      t INTEGER NOT NULL,
      UNIQUE (uuid, t, m)
    )`,
  ];
  // Task 626 LATENCY FIX: this used to be ~10 SEQUENTIAL Turso round-trips —
  // and because initialize() is lazy (single-flight), the FIRST user request
  // after a cold boot could pay every one of them inside its own wall (the
  // measured pre-race class: the 43.7s subtitle wall carried the store
  // phase). The statements are idempotent (IF NOT EXISTS) and mutually
  // independent, so they run as ONE parallel round (allSettled). ~10 RTTs →
  // 1; a real CREATE failure still throws exactly as the sequential loop did.
  const createResults = await Promise.allSettled(queries.map(q => runQuery(q)));
  const createFail = createResults.find(r => r.status === 'rejected');
  if (createFail) throw createFail.reason;
  // Task 285 r13 — SECURITY EMAIL (user order: "add box for Email Address
  // below of confirm password ... as a security for when users tries to reset
  // password", OPTIONAL). Fresh databases get the column from the CREATE
  // TABLE statements above; pre-existing databases are migrated here with an
  // idempotent ADD COLUMN (a nullable TEXT column is a metadata-only change:
  // zero rows are touched, zero data can be lost). A "duplicate column"
  // error means a previous boot already added it — that is success, not
  // failure. emailColumnsOk gates every INSERT that references the column so
  // account creation can never break on an exotic store state.
  // Task 626 LATENCY FIX: the column migrations used to run as ~9 SEQUENTIAL
  // round-trips (each try/catch flipping its module flag). All the ALTERs are
  // idempotent, mutually independent ADD COLUMNs on tables this function just
  // guaranteed to exist, so they now run as ONE parallel round (plus the
  // gist bookkeeping trio gated on gistColumnsOk exactly as before). Flag
  // semantics preserved: success OR "duplicate column" = true; a real failure
  // warns and leaves the flag false so the gated INSERTs stay safe.
  // Fresh databases get every column from the CREATE TABLE statements above;
  // pre-existing databases are migrated here with idempotent ADD COLUMNs (a
  // nullable TEXT/BLOB/INTEGER column is a metadata-only change: zero rows
  // are touched, zero data can be lost). "duplicate column" = a previous
  // boot (or the fresh CREATE) already added it — success, not failure.
  // emailColumnsOk gates every INSERT referencing the column; the Task-404
  // addon_protected flag never enters config_data; the Task-516/558/555 gist
  // + badge columns carry the hash/enc/fp/gist_id/login and badge pack.
  const alterOutcome = async (sql) => {
    try {
      await runQuery(sql);
      return true;
    } catch (error) {
      if (/duplicate column/i.test(String(error?.message || error))) return true;
      console.warn(`[userStore] ALTER failed (${sql.slice(12, 60)}…): ${String(error?.message || error).slice(0, 120)}`);
      return false;
    }
  };
  const [emailOkA, emailOkB, partsOk, protOk, hashOk, encOk, packOk] = await Promise.all([
    alterOutcome(`ALTER TABLE user_configs ADD COLUMN security_email TEXT`),
    alterOutcome(`ALTER TABLE users ADD COLUMN security_email TEXT`),
    alterOutcome(`ALTER TABLE uploads ADD COLUMN parts INTEGER DEFAULT 1`),
    alterOutcome(`ALTER TABLE users ADD COLUMN addon_protected INTEGER DEFAULT 0`),
    alterOutcome(`ALTER TABLE user_configs ADD COLUMN gist_token_hash BLOB`),
    alterOutcome(`ALTER TABLE user_configs ADD COLUMN gist_token_enc TEXT`),
    alterOutcome(`ALTER TABLE user_configs ADD COLUMN badge_pack BLOB`),
  ]);
  emailColumnsOk = emailOkA && emailOkB;
  uploadPartsColumnOk = partsOk;
  addonProtectedColumnOk = protOk;
  gistColumnsOk = hashOk;
  if (gistColumnsOk) {
    await Promise.all([
      alterOutcome(`ALTER TABLE user_configs ADD COLUMN gist_token_fp TEXT`),
      alterOutcome(`ALTER TABLE user_configs ADD COLUMN gist_gist_id TEXT`),
      alterOutcome(`ALTER TABLE user_configs ADD COLUMN gist_login TEXT`),
    ]);
  }
}

// ── low-level helpers ───────────────────────────────────────────────────────
async function runQuery(query, params = []) {
  return state.pool.query(query, params);
}

// Task 626: light keepalive for the config client. The userStore client had
// NO warm probe (streamCacheStore.warm() covered only the stream-cache
// client), so the rotted-socket class — the documented "27.8s → 52.7s →
// 101.7s" /debug/userstore degradation — was first felt by a USER's login or
// subtitle request. One SELECT 1 through the SAME pool query path feeds the
// sqlPool slow-watchdog (recycle after 2 consecutive ≥5s queries) and keeps
// the HTTP connection fresh between real traffic. Silent no-op when the
// store is disabled or not connected; never throws.
async function warmPing() {
  try {
    if (!enabled() || !state.connected || !state.pool) return false;
    await state.pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
async function getQuery(query, params = []) {
  const result = await state.pool.query(query, params);
  return result.rows[0] ?? null;
}
async function getQueryAll(query, params = []) {
  const result = await state.pool.query(query, params);
  return result.rows ?? [];
}

// ── password primitives (Task 202) ──────────────────────────────────────────
// Format: BYTEA(49) = [version u8 = 1][salt 16B random][sha256(salt||password)
// 32B]. Hash ≈ 0.05ms, compare ≈ 0.05ms (vs bcrypt-10's 60-100ms on the free
// tier) — the login path is now pure network RTT + one sha256.
// r19 audit fix (F5): PW_VERSION 2 = PEPPERED hash. digest =
// sha256(salt || HMAC-SHA256(PEPPER, password)) — a DB-ONLY leak (SQL
// injection, backup, provider compromise) can no longer be cracked
// offline: the pepper derives from SECRET_KEY, which lives in the
// environment, never in the database. Same 49B layout, same ~0.05ms
// verify (the Task-202 free-tier latency contract is unchanged —
// bcrypt-10's 60-100ms per login was explicitly rejected for the 0.1-CPU
// tier; the pepper adds zero cost). Rotating SECRET_KEY already
// invalidates every AES blob (encryptedPassword, compact configs), so
// deriving the pepper from it adds NO new failure mode. v1 rows
// (salted sha256) still verify and transparently upgrade on next login.
const PW_VERSION = 2;

function hashPepper() {
  const key = aesKey();
  if (!key) return null;
  // Domain-separated from the AES key (HKDF-style single-step derive).
  return crypto.createHash('sha256').update(Buffer.concat([key, Buffer.from('phoenix-pw-pepper-v2', 'utf8')])).digest();
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const pepper = hashPepper();
  if (!pepper) throw new Error('SECRET_KEY is not set');
  const mac = crypto.createHmac('sha256', pepper).update(Buffer.from(String(password ?? ''), 'utf8')).digest();
  const digest = crypto.createHash('sha256').update(Buffer.concat([salt, mac])).digest();
  return Buffer.concat([Buffer.from([PW_VERSION]), salt, digest]); // 49B
}

function verifyPasswordHash(password, storedHash) {
  // v2 (peppered) bytea fast path (pg returns BYTEA as Buffer)
  if (Buffer.isBuffer(storedHash) && storedHash.length === 49 && storedHash[0] === 2) {
    const pepper = hashPepper();
    if (!pepper) return false; // store disabled — SECRET_KEY missing
    const salt = storedHash.subarray(1, 17);
    const expect = storedHash.subarray(17, 49);
    const mac = crypto.createHmac('sha256', pepper).update(Buffer.from(String(password ?? ''), 'utf8')).digest();
    const got = crypto.createHash('sha256').update(Buffer.concat([salt, mac])).digest();
    return crypto.timingSafeEqual(expect, got);
  }
  // v1 (salted sha256, pre-r19 rows) — verify, caller upgrades on success.
  if (Buffer.isBuffer(storedHash) && storedHash.length === 49 && storedHash[0] === 1) {
    const salt = storedHash.subarray(1, 17);
    const expect = storedHash.subarray(17, 49);
    const got = crypto.createHash('sha256').update(Buffer.concat([salt, Buffer.from(String(password ?? ''), 'utf8')])).digest();
    return crypto.timingSafeEqual(expect, got);
  }
  // Legacy forms — string hashes (bcrypt / bare sha256 hex). Kept so a
  // legacy row (restored backup, pre-reset DB) can never lock its owner
  // out; a successful legacy verify transparently upgrades to v2.
  // run-5 hardening (residual "verifyPasswordHash legacy arms"): the sha256
  // hex arm compares constant-time now (the old `===` leaked prefix-match
  // timing on a public surface) and both accepted arms (raw / trimmed
  // password) are preserved — the trim arm stays because legacy rows were
  // written by both eras and removing either locks real owners out.
  const hashStr = Buffer.isBuffer(storedHash) ? storedHash.toString('utf8') : String(storedHash || '');
  if (hashStr.startsWith('$2') && bcrypt) {
    try { return bcrypt.compareSync(String(password ?? ''), hashStr); } catch { return false; }
  }
  if (/^[0-9a-f]{64}$/i.test(hashStr)) {
    const expect = Buffer.from(hashStr.toLowerCase(), 'hex');
    for (const candidate of [String(password ?? ''), String(password ?? '').trim()]) {
      const got = Buffer.from(crypto.createHash('sha256').update(candidate).digest('hex'), 'hex');
      if (got.length === expect.length && crypto.timingSafeEqual(expect, got)) return true;
    }
    return false;
  }
  return false;
}

// Legacy hashes are upgraded inside verifyUserGetConfigAndHash (below).
function isLegacyHash(storedHash) {
  if (Buffer.isBuffer(storedHash)) return !(storedHash.length === 49 && storedHash[0] === PW_VERSION);
  return true; // strings are always legacy
}

// Task 200 compat no-op (Task 202): the v2 password format has no bcrypt
// cost ladder to downgrade — every stored hash is already the 49B fast
// form. The routes call this after load/update; keeping the export makes
// that call a zero-cost no-op instead of a code change.
async function rehashDowngradeAsync() { /* v2: nothing to downgrade */ }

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

// ── Task 621: the VERIFIED-LOGIN CACHE (owner: "our addon takes alot of time to
// login in uuid it get stuck and hung for long time, fix it and make it login
// faster, quicker without any latency") ─────────────────────────────────────
// MEASURED (2026-11-25, live production): the store queries themselves answer
// in seconds and DEGRADE under traffic — POST /api/config/load walked
// 3.6s → 9.2s → 22.3s on identical requests, /debug/userstore 27.8s → 52.7s →
// 101.7s, while /health held 0.21s (the loop is fine; the store RTT is not).
// Every login pays 1+ sequential round trips, so the login hangs exactly when
// the store degrades. This cache makes a REPEAT login (the dominant case — the
// same device re-logging after a save or deploy) answer with ZERO store
// queries: the password verifies against the remembered 49B v2 hash with the
// SAME verifyPasswordHash the DB row verify runs (timingSafeEqual sha256, no
// plaintext held), and the remembered config/badgePack/securityEmail/trusted
// tuple serves the exact response shape. HYGIENE (the Task-337/run-10 law —
// a stale credential never outlives a write): EVERY user_configs / users /
// trusted_uuids write path calls credCacheDel(); the TTL bounds anything ever
// missed to the same 10-min law as configCache; max 200 entries, LRU. An
// entry is created ONLY after a fully-verified DB login — never from the
// compact-fallback or unverified paths. A wrong password against a cached
// entry falls through to the DB path, so failure accounting (login locks)
// keeps its single owner in the route.
const CRED_CACHE_MAX = 200;
// Task 634 (owner: "server takes more than 1 minutes every time when user tries
// to login … also if user open configuration and try to login after a day or 2
// make it instantly, faster and quicker login without any freezing, latency").
// MEASURED (2026-11-27, live production): the awake DB login answers the 401
// wrong-password class in 5.9-6.8s (3 store reads + the ~860KB config blob
// download + parse) — every cache-expired login paid that. The TTL therefore
// leaves the 10-min read-through law: repeat logins within a day or two are
// the owner's exact scenario. Safety does NOT ride the TTL: every write path
// deletes the entry in-process (the Task-621 hygiene law), the deployment is
// single-instance (no out-of-band row writes), and the login route now
// revalidates EVERY cache hit against the row's updated_at with ONE light
// query (getUserConfigUpdatedAt — Task 634) before serving, so a row that
// moved since the remembered login can never be served. The TTL is only the
// last-resort bound for anything ever missed.
const CRED_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 h — bounded by write-path invalidation + per-hit revalidation (see above)
const credCache = new Map(); // uuid -> { passwordHash: Buffer(49), config, badgePack, securityEmail, trusted, at }
// The config handed to a login route is MUTATED server-side (configSync's
// write-path heal edits formatter_templates/local_versions in place), so the
// cache stores and serves VALUE CLONES — a cached login can never accumulate
// caller mutations the way a DB path re-decode never does. badge_pack rides as
// a STRING (Task 555 decodeBadgePack) and is re-attached uncloned so its type
// and identity stay byte-identical to what the DB path serves.
function cloneLoginConfig(config) {
  if (!config || typeof config !== 'object') return config;
  const { badge_pack, ...rest } = config;
  const clone = JSON.parse(JSON.stringify(rest));
  if (badge_pack !== undefined) clone.badge_pack = badge_pack;
  return clone;
}
function credCacheGet(userUUID, password) {
  const e = credCache.get(userUUID);
  if (!e) return null;
  if (Date.now() - e.at > CRED_CACHE_TTL_MS || !Buffer.isBuffer(e.passwordHash) || e.passwordHash.length !== 49 || e.passwordHash[0] !== PW_VERSION) {
    credCache.delete(userUUID);
    return null;
  }
  if (!verifyPasswordHash(password, e.passwordHash)) return null; // wrong password → caller falls through to the DB path
  credCache.delete(userUUID);
  credCache.set(userUUID, e); // LRU refresh
  // updatedAt (Task 634): the durable row's updated_at at remember time — the
  // login route's per-hit revalidation compares it against the CURRENT row
  // before serving (one light query); absent on edge-path remembers (compact
  // upgrade tuples), which makes those entries always-revalidate-fall-through
  // (the safe direction — one DB login, then a fresh tuple).
  return { config: cloneLoginConfig(e.config), badgePack: e.badgePack, passwordHash: Buffer.from(e.passwordHash), securityEmail: e.securityEmail, trusted: e.trusted, updatedAt: e.updatedAt };
}
function credCacheRemember(userUUID, rec) {
  if (!userUUID || !rec || !Buffer.isBuffer(rec.passwordHash) || rec.passwordHash.length !== 49 || rec.passwordHash[0] !== PW_VERSION) return;
  credCache.delete(userUUID);
  credCache.set(userUUID, {
    passwordHash: Buffer.from(rec.passwordHash), // Task 621 audit (run-16 F5): clone — a caller mutating its hash copy must never poison the cached credential
    config: cloneLoginConfig(rec.config || null),
    badgePack: rec.badgePack || null,
    securityEmail: rec.securityEmail === undefined ? null : rec.securityEmail,
    trusted: rec.trusted === true,
    updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : null, // Task 634: the row's updated_at at remember time (per-hit revalidation)
    at: Date.now(),
  });
  if (credCache.size > CRED_CACHE_MAX) credCache.delete(credCache.keys().next().value);
}
function credCacheDel(userUUID) { if (userUUID) credCache.delete(userUUID); }

// ── config blob codec (Task 202: gzip bytea) ────────────────────────────────
// A typical 8-20KB config JSON compresses to 1.5-4KB; gzip/degzip on that
// size is well under 1ms even on the 0.1-CPU Render tier — negligible next
// to one SQL round trip, and ~5x smaller than the JSONB binary encoding.
function encodeConfigBlob(configJson) {
  return zlib.gzipSync(Buffer.from(configJson, 'utf8'), { level: 9 });
}
// Task 383 (user law: UNLIMITED name/description templates): the durable size
// gate is measured on the COMPRESSED bytes — what Turso actually stores — not
// on the raw JSON. Dense template text (emoji-heavy, repetitive scaffolding)
// compresses 10-50×, so a multi-MB template pair lands well under this
// ceiling (effectively unlimited for text), while the run-5 abuse class
// (incompressible ~2MB payloads filling the shared store at 360MB/min) stays
// bounded at the same order it always was. The store's own gzip (encodeConfigBlob)
// is the single source of truth for the metric.
const MAX_DURABLE_CONFIG_BYTES = 512 * 1024; // compressed (gzip-9) durable-row ceiling
function decodeConfigBlob(blob) {
  const buf = Buffer.isBuffer(blob) ? blob : Buffer.from(blob);
  // v2 blobs are gzip; a raw-JSON bytea (only possible from a manual restore)
  // still decodes — detect by the gzip magic bytes.
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) return zlib.gunzipSync(buf).toString('utf8');
  return buf.toString('utf8');
}

// uuid guard: the v2 column is a native uuid — an invalid string would 500
// at the driver. Every public path validates first and fails soft instead.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuid(s) { return UUID_RE.test(String(s || '')); }

// Task 337: CAS bookkeeping — a guarded (expectedHash) write that matched
// zero rows means the credential changed between verify and write; fail loud
// so the route can answer 409 instead of claiming a save that never landed
// (or worse, having the caller retry into the same race).
function assertCasApplied(result, expectedHash) {
  if (!expectedHash) return;
  const affected = Number(result?.rowCount ?? result?.rowsAffected ?? result?.changes ?? 0);
  if (affected === 0) {
    const err = new Error('account credential changed during save');
    err.code = 'SAVE_CAS_CONFLICT';
    throw err;
  }
}

// Task 337: verify + return the CURRENT stored hash (the CAS anchor for the
// gated /api/config/save write). Same gate as verifyPassword, one more
// returned fact; null = verify failed.
async function verifyPasswordGetHash(userUUID, password) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID)) return null;
  const row = await getQuery('SELECT password_hash FROM user_configs WHERE user_uuid = $1', [userUUID]);
  if (!row) return null;
  if (!verifyPasswordHash(password, row.password_hash)) return null;
  return row.password_hash;
}

// ── core account methods (SQL shapes changed, JSON contract identical) ─────
// Task 337 (run-10, confirmed low account-password-verify-write-no-cas): the
// verify-then-write window — every gated write verifies the CURRENT password,
// then upserts — could revert a CONCURRENT credential reset: the verify read
// OLD=true, a reset landed (row now NEW=false-shaped), and the unconditional
// `DO UPDATE SET password_hash = <hash-of-old>` restored the pre-reset
// credential (fixture: OLD=true/NEW=false post-reset). Fix: CAS predicate —
// the caller passes the hash it VERIFIED (expectedHash); the durable upsert
// only lands `WHERE user_configs.password_hash = expectedHash`. A concurrent
// reset (or any credential change) between verify and write makes the UPDATE
// match zero rows and the save FAILS LOUDLY (SAVE_CAS_CONFLICT) instead of
// silently reverting the reset or silently dropping the write.
async function saveUserConfig(userUUID, passwordHash, configData, securityEmail, expectedHash = null) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID)) throw new Error('invalid user uuid format');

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

  const blob = encodeConfigBlob(configJson);
  // Task 274 (Turso-only): no now() — UTC 'YYYY-MM-DD HH:MM:SS' parameters
  // (the same format the STRFTIME defaults produce).
  const ts = sqlPool.nowStr();
  // Task 285 r13: optional security email. Written at birth (INSERT branch)
  // and — when the caller EXPLICITLY passes one — also on the update branch
  // (a password-verified re-save may add or correct it). undefined / null →
  // the stored email is left untouched on updates.
  const emailNorm = securityEmail != null ? normalizeSecurityEmail(securityEmail) : null;
  if (emailNorm === false) throw new Error('invalid security email format');
  const emailCol = emailColumnsOk && emailNorm ? ', security_email' : '';
  // Task 337: CAS predicate on the UPDATE branch — the write lands only when
  // the row still carries the hash the caller verified. expectedHash === null
  // keeps the unconditional upsert (byte-identical for non-gated callers).
  const casCol = expectedHash ? ' WHERE user_configs.password_hash = ?' : '';
  const casParams = expectedHash ? [expectedHash] : [];
  // Task 558: a PASSWORD CHANGE (the caller verified the OLD hash and writes a NEW one)
  // kills the gist-token remember's ciphertext leg — the token stays recoverable only
  // while the credential that encrypted it is current. The digest/fp die with it; the
  // non-secret gist id + login survive so the next remember patches the SAME gist.
  const hashIsBuffer = (v) => Buffer.isBuffer(v);
  const sameHash = (a, b) => {
    if (!a || !b) return false;
    if (hashIsBuffer(a) && hashIsBuffer(b)) return a.equals(b);
    return String(a) === String(b);
  };
  const pwChanged = Boolean(expectedHash && passwordHash && !sameHash(passwordHash, expectedHash));
  const gistKill = pwChanged ? ', gist_token_enc = NULL, gist_token_hash = NULL, gist_token_fp = NULL' : '';
  if (emailCol) {
    const r = await runQuery(
      `INSERT INTO user_configs (user_uuid, password_hash, config_data, created_at, updated_at${emailCol})
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_uuid)
       DO UPDATE SET password_hash = ?, config_data = ?, updated_at = ?, security_email = ?${gistKill}${casCol}`,
      [userUUID, passwordHash, blob, ts, ts, emailNorm, passwordHash, blob, ts, emailNorm, ...casParams]
    );
    assertCasApplied(r, expectedHash);
  } else {
    const r = await runQuery(
      `INSERT INTO user_configs (user_uuid, password_hash, config_data, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_uuid)
       DO UPDATE SET password_hash = ?, config_data = ?, updated_at = ?${gistKill}${casCol}`,
      [userUUID, passwordHash, blob, ts, ts, passwordHash, blob, ts, ...casParams]
    );
    assertCasApplied(r, expectedHash);
  }

  cacheDel(userUUID);
  credCacheDel(userUUID); // Task 621: a config write invalidates the remembered login tuple too
  try { return JSON.parse(configJson); } catch { return null; }
}

async function getUserConfig(userUUID) {
  const cached = cacheGet(userUUID);
  if (cached) return cached;
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID)) return null;
  const row = await getQuery('SELECT config_data FROM user_configs WHERE user_uuid = $1', [userUUID]);
  if (row) {
    try {
      const config = JSON.parse(decodeConfigBlob(row.config_data));
      cacheSet(userUUID, config);
      return config;
    } catch (error) {
      // fall through to the compact copy (r7) instead of returning null
    }
  }
  // Task 285 r7: compact fallback — a compact account (users table) whose v2
  // mirror is missing still resolves for the rehydrate path (bare-uuid
  // install URLs), and the read upgrades it lazily so every later path sees
  // the v2 row.
  const compact = await getCompactRow(userUUID);
  if (!compact) return null;
  const compactConfig = decodeCompactConfig(compact);
  if (!compactConfig) return null;
  // No plaintext here — the upgrade stores an unverifiable random v2 hash;
  // the first real login rehashes through the compact-fallback branch.
  mirrorCompactIntoV2(userUUID, null, compactConfig).catch(() => {});
  cacheSet(userUUID, compactConfig);
  return compactConfig;
}

// Task 318: boot-warmup enumeration — the sync store is /tmp-persisted
// (ephemeral on Render), so EVERY deploy started with an empty store and the
// owner-default subtitle sync was dead until the operator's first dashboard
// login re-seeded it. This lists the durable account uuids (newest first,
// bounded) so the boot warmup can rehydrate them into the sync store via the
// existing rehydrateIntoSyncStore path (same verified semantics as Task 242).
async function listAccountUuids(limit = 200) {
  if (!enabled()) return [];
  if (!(await initialize())) return [];
  try {
    const cap = Math.max(1, Math.min(500, Number(limit) || 200));
    const rows = await getQueryAll(
      'SELECT user_uuid FROM user_configs ORDER BY updated_at DESC LIMIT $1',
      [cap],
    );
    return (rows || []).map((r) => r.user_uuid).filter((u) => isUuid(u));
  } catch {
    // v2 mirror empty (compact-era accounts only) — try the compact table.
    try {
      const rows = await getQueryAll('SELECT uuid FROM users LIMIT 200', []);
      return (rows || []).map((r) => r.uuid).filter((u) => isUuid(u));
    } catch { return []; }
  }
}

async function getUser(userUUID) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID)) return null;
  return getQuery('SELECT user_uuid, password_hash, created_at FROM user_configs WHERE user_uuid = $1', [userUUID]);
}

// Core: verify + return BOTH the config and the stored hash so the update
// route can reuse the ALREADY-VERIFIED hash (a 49B Buffer) instead of
// re-hashing. Legacy hashes transparently upgrade to the v2 bytea format on
// a successful verify (single extra write ONLY on the upgrade path).
async function verifyUserGetConfigAndHash(userUUID, password) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID)) return null;
  const row = await getQuery('SELECT password_hash, config_data, badge_pack, updated_at FROM user_configs WHERE user_uuid = $1', [userUUID]);
  if (row) {
    const storedHash = row.password_hash;
    if (verifyPasswordHash(password, storedHash)) {
      let effectiveHash = storedHash;
      if (isLegacyHash(storedHash)) {
        try {
          const v2 = hashPassword(password);
          // Task 337: same CAS discipline as the gated saves — the upgrade
          // only lands when the row still carries the legacy hash we proved;
          // a concurrent reset keeps its credential (upgrade skipped, the
          // effective hash stays the legacy value and the caller's own CAS
          // then refuses the save — the reset always wins the race).
          await runQuery(
            'UPDATE user_configs SET password_hash = ?, updated_at = ? WHERE user_uuid = ? AND password_hash = ?',
            [v2, sqlPool.nowStr(), userUUID, storedHash]
          );
          credCacheDel(userUUID); // Task 635c audit hygiene: the upgrade bumped the row's credential + updated_at — kill any remembered tuple NOW (the revalidate would catch it anyway; belt-and-braces)
          // The caller may persist this hash back (update route reuses it) — it
          // must be the EFFECTIVE (upgraded) hash, or the upsert would restore
          // the legacy value.
          effectiveHash = v2;
        } catch (error) {
          state.lastError = `v2 hash upgrade failed: ${String(error?.message || error).slice(0, 120)}`;
        }
      }

      let config = null;
      try {
        config = JSON.parse(decodeConfigBlob(row.config_data));
      } catch {
        config = null;
      }
      if (config) return { config, passwordHash: effectiveHash, badgePack: decodeBadgePack(row.badge_pack), updatedAt: row.updated_at };
      // r7: a v2 row whose bytes no longer parse falls through to the compact
      // copy below instead of locking the account out.
    }
    // r7: credential parity — the compact table's bcrypt password is the SAME
    // account's second credential (it rides the install URL by Task 211
    // design). A v2 hash miss must try it before declaring 401, or a compact
    // user who never set a dashboard password can never sign in (measured on
    // prod: 'Invalid UUID or password'). On compact success the v2 row is
    // RE-HASHED to the just-proven credential (recent-proven-credential-wins;
    // documented risk: possession of the addon URL is account access, exactly
    // like the enc-URL streams it already serves) and its config wins ONLY if
    // the v2 bytes were unreadable — a healthy v2 row stays canonical.
    const compact = await getCompactRow(userUUID);
    if (compact) {
      let compactOk = false;
      // r22 security-audit run-1 (confirmed high: sync-bcrypt-unthrottled):
      // the synchronous compare blocked the event loop for the full bcrypt(10)
      // cost on every wrong password (measured 70ms dev-core; the repo's own
      // note prices 1-2s on the 0.1-CPU tier). The async form yields the loop.
      try { compactOk = await bcrypt.compare(String(password), compact.password_hash); } catch { compactOk = false; }
      if (compactOk) {
        const compactConfig = decodeCompactConfig(compact);
        let config = null;
        try { config = JSON.parse(decodeConfigBlob(row.config_data)); } catch { config = null; }
        const chosen = canonicalAccountConfig(config, compactConfig);
        if (!chosen) return null;
        const rehashed = await mirrorCompactIntoV2(userUUID, password, chosen.config, { rehash: true, previousHash: row.password_hash });
        // updatedAt is the PRE-rehash row value here (the rehash rewrote the row) —
        // the route's revalidation treats a mismatch as stale and re-loads (safe direction).
        return { config: chosen.config, passwordHash: rehashed || hashPassword(String(password)), updatedAt: row.updated_at };
      }
    }
    return null;
  }
  // r7: NO v2 row — compact fallback + upgrade-on-first-login. The next
  // load/update/rehydrate for this uuid hits user_configs normally.
  const compact = await getCompactRow(userUUID);
  if (!compact) return null;
  let compactOk = false;
  // r22: async compare — same sync→async conversion as the v2-row fallback.
  try { compactOk = await bcrypt.compare(String(password), compact.password_hash); } catch { compactOk = false; }
  if (!compactOk) return null;
  const compactConfig = decodeCompactConfig(compact);
  if (!compactConfig) return null;
  const v2Hash = await mirrorCompactIntoV2(userUUID, password, compactConfig);
  // no updatedAt here (the row was born mid-call) — the route's revalidation
  // always falls through for this tuple; the NEXT login carries a fresh one.
  return { config: compactConfig, passwordHash: v2Hash || hashPassword(String(password)), upgraded: true };
}

// config-only wrapper for compat.
async function verifyUserAndGetConfig(userUUID, password) {
  const out = await verifyUserGetConfigAndHash(userUUID, password);
  return out ? out.config : null;
}

// Task 634: the login-cache freshness probe — ONE light query (a single
// small column off the PK row, ~one RTT) that lets the login route prove the
// remembered tuple still matches the durable row before serving it. Every
// user_configs write bumps updated_at, so "row updated_at ≠ cached updated_at"
// means the row moved since the verified login → the route falls through to
// the full DB path (which re-verifies and re-remembers). Returns null when
// the row is gone (the route then falls through and the DB path 401s
// honestly). Throws on store unavailability (the route decides fail-open).
async function getUserConfigUpdatedAt(userUUID) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID)) return null;
  const row = await getQuery('SELECT updated_at FROM user_configs WHERE user_uuid = $1', [userUUID]);
  return row ? row.updated_at : null;
}

async function verifyPassword(userUUID, password) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID)) return false;
  const row = await getQuery('SELECT password_hash FROM user_configs WHERE user_uuid = $1', [userUUID]);
  if (!row) return false;
  return verifyPasswordHash(password, row.password_hash);
}

// trustUUID / isUUIDTrusted / untrustUUID
async function trustUUID(userUUID) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID)) throw new Error('invalid user uuid format');
  const ts = sqlPool.nowStr();
  await runQuery(
    `INSERT INTO trusted_uuids (user_uuid, trusted_at) VALUES (?, ?)
     ON CONFLICT (user_uuid) DO UPDATE SET trusted_at = ?`,
    [userUUID, ts, ts]
  );
  credCacheDel(userUUID); // Task 621: the remembered login tuple carries the trusted flag
}

async function isUUIDTrusted(userUUID) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID)) return false;
  const row = await getQuery('SELECT trusted_at FROM trusted_uuids WHERE user_uuid = $1', [userUUID]);
  return !!row;
}

async function untrustUUID(userUUID) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID)) return;
  await runQuery('DELETE FROM trusted_uuids WHERE user_uuid = $1', [userUUID]);
  credCacheDel(userUUID); // Task 621: the remembered login tuple carries the trusted flag
}

// ── Task 457: ADDON PROTECTION RETIRED (boot healing) ─────────────────────
// The Task 404 per-account protect toggle is gone (owner gate: sync must work
// for the main addon AND every config version — protected mode dead-ended the
// credential-free version installs by design, measured on the production e2e).
// The addon_protected COLUMN stays in the schema (no destructive migration);
// this one-time sweep unlocks any account the retired flag still marks so
// their existing installs serve again from the first post-deploy request.
// Idempotent: every boot runs it, only flagged rows change.
async function retireAddonProtection() {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!addonProtectedColumnOk) return 0;
  const r = await runQuery('UPDATE users SET addon_protected = 0 WHERE addon_protected = 1', []);
  return (r && (r.changes ?? r.rowCount ?? r.affectedRows)) || 0;
}

// ── Task 237: PERMANENT ACCOUNT DELETION (user-ordered Danger Zone) ────────
// "when someone permanently deletes account make it remove accounts from
// database also, so we can have free space for other users" — the DELETE
// route verifies the password FIRST (in the route, reusing the verify+hash
// machinery), then this removes EVERY stored row for the uuid:
//   • user_configs   — the config + password (the account itself)
//   • trusted_uuids  — the addon-password trust grant
//   • install_hints  — the In-app badge history
//   • users          — belt+braces: the Task 211 compact-account layer uses
//                      its own uuid space, but if a row ever shares the uuid
//                      it dies too (idempotent no-op when absent)
// The per-version sync-store entries are purged by the ROUTE (it enumerates
// them from the config before deletion). All deletes are idempotent — a
// partially-deleted account (crash mid-way) cleans up on a retry.
async function deleteUserByUuid(userUUID) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID)) throw new Error('invalid user uuid format');
  await runQuery('DELETE FROM user_configs WHERE user_uuid = $1', [userUUID]);
  await runQuery('DELETE FROM trusted_uuids WHERE user_uuid = $1', [userUUID]);
  await runQuery('DELETE FROM install_hints WHERE user_uuid = $1', [userUUID]);
  // Task 243: the deleted account's version sids must not rehydrate a dead
  // account — drop the ownership rows (the s-form then degrades to honest
  // empties for those versions, never another account's config).
  try { await runQuery('DELETE FROM version_sids WHERE user_uuid = $1', [userUUID]); } catch { /* best-effort */ }
  for (const [sid, owner] of versionSidOwnerMem) { if (owner === userUUID) { versionSidOwnerMem.delete(sid); versionSidWriteAt.delete(sid); } }
  await runQuery('DELETE FROM users WHERE uuid = $1', [userUUID]);
  // Task 321 (security audit run-1, confirmed-low deletion-orphan-activity-
  // events-rows): activity_events was added after the original deletion list
  // (r26) and never joined it — deleted accounts' feed rows persisted forever
  // with no retention path (the only per-account delete is the same-uuid
  // write-time prune, which can never fire post-deletion) while the route
  // answers "all associated data have been permanently deleted".
  try { await runQuery('DELETE FROM activity_events WHERE uuid = $1', [userUUID]); } catch { /* best-effort — table may predate the column set */ }
  // Cache hygiene: the read-through caches and the stampede guard must not
  // resurrect a deleted account (a stale configCache row would keep serving
  // the deleted config until its TTL).
  configCache.delete(userUUID);
  credCacheDel(userUUID); // Task 621: deletion kills the remembered login tuple with the row
  negCache.delete(userUUID);
  inflight.delete(userUUID);
  // Task 337 (run-10, confirmed low userstore-deleteuserbyuuid-authcache-residual):
  // the deletion path cleared configCache/negCache/inflight but NOT the auth
  // cache — a warm deleted-credential entry kept authenticating
  // /stremio/:uuid/:enc/* for up to AUTH_CACHE_TTL_MS (60s) after deletion.
  // (The reset path's authCache.clear() covers reset; deletion had no
  // equivalent.) Entries are keyed by sha256(uuid\u0000credential) — no uuid
  // column to index — so match on the cached userData.uuid; the map is capped
  // at AUTH_CACHE_MAX (500) so the scan is bounded, and only the deleted
  // account's entries die (no cross-account cache impact).
  for (const [k, v] of authCache) {
    if (v?.userData?.uuid === userUUID) authCache.delete(k);
  }
}

// Task 401 — the Task-398 install-URL rotation helper (uuid rotation) is
// REMOVED per owner order ("Remove this regenerate install url completely
// from the configuration ui page and our file, We don't need this"). The
// install UUID is a permanent bearer credential again; the leak response is
// account deletion via the Danger Zone. No rotation code remains in the store.

// Task 321 (security audit run-1, confirmed-medium delete-user-version-sid-
// syncstore-orphan): the durable record of EVERY version sid an account ever
// bridged — the delete route enumerates from this map BEFORE deleteUserByUuid
// destroys the rows, so removed/cap-evicted versions are purged too (their
// stale snapshots carry real provider key values). Hard cap: 500 rows per
// account (far above the 20-version library cap × save history; a corrupted
// row farm cannot turn this into an unbounded purge loop).
async function listVersionSidsForOwner(userUUID) {
  if (!isUuid(userUUID)) return [];
  if (!(await initialize().catch(() => false))) {
    // DB unavailable — fall back to the in-memory mirror (covers the live map).
    const out = [];
    for (const [sid, owner] of versionSidOwnerMem) { if (owner === userUUID) out.push(sid); }
    return out.slice(0, 500);
  }
  try {
    const rows = await getQueryAll('SELECT sid FROM version_sids WHERE user_uuid = $1 LIMIT 500', [userUUID]);
    return (Array.isArray(rows) ? rows : []).map((r) => String(r.sid || '')).filter(Boolean);
  } catch { return []; }
}

// ── bridge helpers for the sync-id store ────────────────────────────────────
// A UUID account's deterministic sync id: 'u' + uuid-without-dashes (33 chars,
// inside configSync's 4-48 [a-zA-Z0-9_-] rule). Same derivation everywhere
// (segment middleware, account endpoints, configure page) so the account's
// store entry is stable across devices, instances and redeploys.
function sidForUuid(userUUID) {
  return `u${String(userUUID || '').replace(/-/g, '').toLowerCase()}`;
}

// Store-miss rehydrate used by the segment middleware: pull the account
// snapshot from Turso into configSync under the account's deterministic sid.
// Budget-capped (REHYDRATE_BUDGET_MS) so a slow database can never stall streams;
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
    // Task 242: the rehydrated account entry's store timestamp is the row's
    // own DURABLE configVersion (epoch-ms stamped by every save / update /
    // library-PUT), not Date.now(). The version-install heal compares a
    // verified version entry's write time against this timestamp — a login
    // must not look "newer" than the user's own verified armed save (whose
    // paired library PUT may have failed), or the heal would roll the addon
    // back to staler library bytes.
    const durableAt = Number(config && config.configVersion) || Date.now();
    const out = setConfig(sid, config, { verified: false, updatedAt: durableAt });
    return out.ok ? { sid, config } : null;
  } catch {
    return null;
  }
}

// ── Task 195: durable uploads (SQL-backed, disk is only a cache) ──────────
// saveUpload is idempotent per name (ON CONFLICT DO NOTHING — the random
// 4-byte prefix makes collisions negligible and re-seeding harmless).
// r23: uploads larger than UPLOAD_BLOB_CHUNK_BYTES (default 8MB — the
// measured durable-row limit sits between 16MB (persisted) and 20MB
// (rejected), so 8MB keeps a 2× margin) persist as part-ordered CHUNK rows
// with the metadata row written LAST (a partial chunk write is never
// readable — getUpload keys off the uploads row's parts marker). Chunks
// upsert so a re-save of the same name never duplicates rows.
let uploadPartsColumnOk = false;
// Task 516: the Stream Badge gist-token remember columns (gist_token_hash/fp, gist_gist_id, gist_login)
let gistColumnsOk = false;
// Task 404: addon auth mode column gate — false until the idempotent ADD
// COLUMN succeeds (fresh CREATE TABLEs lack the column until the migration
// runs; both paths set it true).
let addonProtectedColumnOk = false;
function uploadChunkBytes() {
  const n = parseInt(process.env.UPLOAD_BLOB_CHUNK_BYTES ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : 8 * 1024 * 1024;
}
async function saveUpload(name, mime, data) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  const chunkBytes = uploadChunkBytes();
  if (uploadPartsColumnOk && chunkBytes > 0 && data.length > chunkBytes) {
    const parts = Math.ceil(data.length / chunkBytes);
    for (let p = 0; p < parts; p++) {
      const slice = data.subarray(p * chunkBytes, Math.min((p + 1) * chunkBytes, data.length));
      await runQuery(
        `INSERT INTO upload_chunks (name, part, data) VALUES ($1, $2, $3)
         ON CONFLICT (name, part) DO UPDATE SET data = $3`,
        [name, p, slice]
      );
    }
    // metadata LAST — the route's serve path reads through getUpload, which
    // only reassembles when this row exists, so a failed chunk write can
    // never surface truncated bytes.
    await runQuery(
      `INSERT INTO uploads (name, mime, bytes, data, parts) VALUES ($1, $2, $3, x'', $4)
       ON CONFLICT (name) DO NOTHING`,
      [name, mime, data.length, parts]
    );
    return;
  }
  await runQuery(
    `INSERT INTO uploads (name, mime, bytes, data) VALUES ($1, $2, $3, $4)
     ON CONFLICT (name) DO NOTHING`,
    [name, mime, data.length, data]
  );
}

// pg returns BYTEA as a Buffer — served as-is by the /public/uploads fallback.
// r23: chunked uploads (parts > 1) reassemble from upload_chunks in part
// order; a missing chunk (impossible via the metadata-last write order, but
// defensive) fails the read honestly instead of serving truncated bytes.
async function getUpload(name) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  const row = await getQuery(`SELECT mime, bytes, data${uploadPartsColumnOk ? ', parts' : ''} FROM uploads WHERE name = $1`, [name]);
  if (!row) return null;
  const parts = uploadPartsColumnOk ? (Number(row.parts) || 1) : 1;
  if (parts > 1) {
    const result = await runQuery('SELECT part, data FROM upload_chunks WHERE name = $1 ORDER BY part ASC', [name]);
    const rows = Array.isArray(result?.rows) ? result.rows : [];
    if (rows.length !== parts) return null;
    const buffers = rows.map((r) => Buffer.from(r.data || ''));
    const data = Buffer.concat(buffers);
    return { name, mime: row.mime, bytes: Number(row.bytes) || data.length, data };
  }
  if (!row.data) return null;
  return { name, mime: row.mime, bytes: row.bytes, data: row.data };
}

// r23 security-audit run-1 (NV `storage-accumulation`, owner decision
// executed): durable upload bytes accumulated in the operator's Turso DB
// with NO aggregate cap — retention bounds AGE (14 days) but not VOLUME, and
// the audit's worst case (~30 × 20MB every 10 min per client ≈ 864GB/day)
// would fill the Turso Free plan's 5GB total storage in minutes. The
// /api/upload route now enforces per-client and global DAILY durable
// budgets; this is its accounting read — the sum of bytes already persisted
// TODAY (UTC, same string format the created_at defaults produce). The
// schema adds uploads_created_at_idx so the scan stays bounded, and the
// call site is rate-limited (30/10min/client) so the extra query can never
// become a load lever. Throws on DB failure so the caller falls back to its
// existing disk-only durable:false contract.
async function uploadsDayBytes(dayStartStr) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  const row = await getQuery('SELECT COALESCE(SUM(bytes), 0) AS total FROM uploads WHERE created_at >= $1', [dayStartStr]);
  return Number(row?.total) || 0;
}

// Task 252 security-audit run-1 (confirmed medium): uploads used to persist
// forever — no quota, no retention, durable across redeploys — so repeated
// uploads (limiter keyed on a spoofable XFF) accumulated 20MB BYTEA rows in
// the operator's database without bound. Retention cleanup, env-tunable
// (UPLOAD_RETENTION_DAYS; 0 disables).
// Task 322 (user: "reset database to fresh start. Make sure extremely less
// storage usages"): default tightened 14 → 7 days — the operator's uploads
// are bug-report screenshots whose usefulness decays in days, and uploads
// BLOBs were the single biggest live-data block in the measured 119.7MB DB.
// Task 325 (user: "DB takes too much storage for only 1 user"): 7 → 3 days.
// Screenshot evidence is embedded in a bug report within hours; three days
// still covers every realistic review window at half the steady-state bytes.
async function cleanupOldUploads(days) {
  const d = parseInt(days ?? process.env.UPLOAD_RETENTION_DAYS ?? 3, 10);
  if (!(await initialize())) return 0;
  let purged = 0;
  // Task 322: the age sweep is skippable (0 disables) but the volume cap and
  // sid retention below must still run — they are independent guarantees.
  if (Number.isFinite(d) && d > 0) {
    try {
      // Task 274 (Turso-only): no ::interval arithmetic — compute the UTC
      // cutoff in JS in the exact format the created_at defaults produce.
      const cutoff = sqlPool.nowStr(new Date(Date.now() - d * 24 * 60 * 60 * 1000));
      const result = await runQuery('DELETE FROM uploads WHERE created_at < ?', [cutoff]);
      // r23: chunk rows sweep on the same cutoff (they carry their own
      // created_at; orphans from a failed metadata write sweep sweep too).
      try { await runQuery('DELETE FROM upload_chunks WHERE created_at < ?', [cutoff]); } catch { /* pre-migration store */ }
      purged += result?.rowCount || 0;
    } catch { }
  }
  // Task 322: HARD TOTAL-VOLUME CAP on the durable uploads layer
  // (UPLOAD_DURABLE_TOTAL_BYTES, default 48MB; 0 disables). The daily
  // budgets bound the RATE, but 7 retention days × a busy screenshot day
  // could still stack >100MB of BLOBs — the measured failure mode that
  // pushed the production DB to 119.7MB (29MB from quota). Oldest-first
  // eviction: today's uploads (the ones still being embedded in fresh bug
  // reports) always survive; the sweep runs ONLY in the boot + 30-min
  // maintenance window — never on the request path (zero added latency).
  // Task 325: 48MB → 6MB — durable uploads exist so one user's bug-report
  // screenshots survive redeploys; 6MB holds a handful at full 20MB-per-file
  // headroom while bounding the whole layer to ≈5% of its previous worst
  // case. The disk copy (always written first) is unaffected.
  const totalCap = parseInt(process.env.UPLOAD_DURABLE_TOTAL_BYTES ?? String(6 * 1024 * 1024), 10);
  if (Number.isFinite(totalCap) && totalCap > 0) {
    try {
      for (let pass = 0; pass < 20; pass++) {
        const row = await getQuery('SELECT COALESCE(SUM(bytes),0) AS total FROM uploads');
        const total = Number(row?.total) || 0;
        if (total <= totalCap) break;
        // Evict the OLDEST rows first, bounded per pass (200 rows) so one
        // pathological table can never spin the sweep.
        const victims = await runQuery(
          'SELECT name FROM uploads ORDER BY created_at ASC LIMIT 200');
        const names = Array.isArray(victims?.rows) ? victims.rows.map(r => r.name) : [];
        if (!names.length) break;
        for (const name of names) {
          try { await runQuery('DELETE FROM uploads WHERE name = ?', [name]); purged++; } catch { }
          try { await runQuery('DELETE FROM upload_chunks WHERE name = ?', [name]); } catch { }
        }
      }
    } catch { /* best-effort cap — retention above still ran */ }
  }
  // Task 322: version_sids AGE RETENTION (90 days, VERSION_SID_RETENTION_DAYS;
  // 0 disables). The sid→owner map had NO retention path — every config-version
  // share minted a row forever. Stale sids past 90 days are dead install URLs
  // (Render restarts have long since wiped the /tmp snapshots they point at).
  const sidDaysRaw = parseInt(process.env.VERSION_SID_RETENTION_DAYS ?? 90, 10);
  // Task 434: version_sids.updated_at is a prune activity anchor — the
  // retention must never run SHORTER than the prune horizon (+7 margin), or
  // an account whose last activity was a version bridge would look older
  // than it is and the prune could eat a live account.
  const sidDays = Number.isFinite(sidDaysRaw) && sidDaysRaw > 0
    ? Math.max(sidDaysRaw, pruneMaxDays() + 7)
    : sidDaysRaw;
  if (Number.isFinite(sidDays) && sidDays > 0) {
    try {
      const r = await runQuery('DELETE FROM version_sids WHERE updated_at < ?',
        [Date.now() - sidDays * 24 * 60 * 60 * 1000]);
      purged += r?.rowCount || 0;
    } catch { /* table may predate the column set */ }
  }
  // Task 325: install_hints AGE RETENTION (30 days, INSTALL_HINT_RETENTION_DAYS;
  // 0 disables). The (user_uuid, version_id) upsert had NO retirement path —
  // every addon version bump minted a fresh row per user forever. The badge
  // history only ever meaningfully reads recent versions (a hint older than a
  // month can no longer drive any update decision), so the oldest rows are
  // pure dead weight. Rows are tiny; this is hygiene, not rescue.
  // Task 434: last_seen is the prune's STRONGEST activity anchor (every
  // manifest/streams fetch) — the retention never runs SHORTER than the prune
  // horizon (+7 margin), or an account that streams daily but rarely saves
  // would look stale and the prune could eat a live account. 0 keeps its
  // explicit-disable semantics.
  const hintDaysRaw = parseInt(process.env.INSTALL_HINT_RETENTION_DAYS ?? 30, 10);
  const hintDays = Number.isFinite(hintDaysRaw) && hintDaysRaw > 0
    ? Math.max(hintDaysRaw, pruneMaxDays() + 7)
    : hintDaysRaw;
  if (Number.isFinite(hintDays) && hintDays > 0) {
    try {
      const r = await runQuery('DELETE FROM install_hints WHERE last_seen < ?',
        [Date.now() - hintDays * 24 * 60 * 60 * 1000]);
      purged += r?.rowCount || 0;
    } catch { /* table may predate the column set */ }
  }
  return purged;
}

// r24: purge THIS workstream's own probe artifacts ahead of retention — the
// r23/r24 quota-probe uploads carry documented self-cleaning name prefixes;
// they were ~60MB of the measured 114MB prod DB. Deletes the uploads rows
// (and their chunk rows) for every given prefix, best-effort, returning the
// count. OWNER uploads never match these prefixes.
async function purgeProbeUploads(prefixes) {
  if (!Array.isArray(prefixes) || !prefixes.length) return 0;
  if (!(await initialize())) return 0;
  let total = 0;
  for (const p of prefixes) {
    const safe = String(p).replace(/[^a-z0-9-]/gi, '');
    if (!safe) continue;
    try {
      // SUBSTRING match: the upload route stores `<4hex>-<base>.<ext>` — the
      // random hex prefix comes FIRST, so an anchored LIKE 'r23-…' never
      // matches. '%r23-quota-probe-%' matches the documented probe base names
      // wherever they sit in the stored name; owner names never contain these
      // workstream markers.
      const names = await runQuery('SELECT name FROM uploads WHERE name LIKE ?', [`%${safe}%`]);
      const list = Array.isArray(names?.rows) ? names.rows.map(r => r.name) : [];
      for (const name of list) {
        try { await runQuery('DELETE FROM uploads WHERE name = ?', [name]); total++; } catch { }
        try { await runQuery('DELETE FROM upload_chunks WHERE name = ?', [name]); } catch { }
      }
    } catch { }
  }
  return total;
}

// ── Task 211: COMPACT USER ACCOUNTS (user-ordered spec) ────────────────────
// A second, minimal account system alongside user_configs (legacy layer stays
// untouched): single `users` table, bcrypt(10) password hashes, config stored
// AES-256-GCM-encrypted with SECRET_KEY, and a URL-safe `encryptedPassword`
// credential — the user's own password encrypted under the server key — that
// the /stremio/:uuid/:encryptedPassword/* middleware decrypts + verifies.
// NO plaintext password is ever persisted: the only password material in the
// row is the bcrypt hash; the encryptedPassword lives with the user, not us.

// SECRET_KEY → 32-byte AES-256 key (sha256-derive: the env value is an
// arbitrary-length string). Missing key = accounts disabled (fail closed).
function aesKey() {
  const secret = process.env.SECRET_KEY;
  if (!secret || !String(secret).trim()) return null;
  return crypto.createHash('sha256').update(String(secret)).digest();
}

// Wire format: 'PHX1.' + base64url(iv[12] || tag[16] || ciphertext).
//  • base64url is URL-safe (no / + =) so the SAME codec doubles as the
//    /stremio/:uuid/:encryptedPassword path segment — one format everywhere.
//  • random 12-byte IV per encryption → identical plaintexts never repeat.
//  • version prefix lets a future format rotate without ambiguity.
const PHX1_PREFIX = 'PHX1.';
function encryptText(plaintext) {
  const key = aesKey();
  if (!key) throw new Error('SECRET_KEY is not set');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(String(plaintext ?? ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PHX1_PREFIX + Buffer.concat([iv, tag, ct]).toString('base64url');
}

function decryptText(payload) {
  const key = aesKey();
  if (!key) throw new Error('SECRET_KEY is not set');
  const s = String(payload ?? '');
  if (!s.startsWith(PHX1_PREFIX)) throw new Error('unknown ciphertext format');
  const raw = Buffer.from(s.slice(PHX1_PREFIX.length), 'base64url');
  if (raw.length < 12 + 16 + 1) throw new Error('ciphertext too short');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ct = raw.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag); // GCM auth: any tamper/foreign-key throws here
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

// POST /api/user: { password, config } → { uuid, encryptedPassword }.
// bcrypt(10) hash stored; config JSON AES-256-GCM'd; the password ITSELF is
// AES-256-GCM'd into the returned encryptedPassword (only SECRET_KEY holders
// — i.e. this deployment — can read it back).
// Task 285 r7 (SPLIT-BRAIN CURE — "Still no dual subtitles in app", repro'd
// end-to-end on prod): the compact table and the v2 account layer were two
// islands. A compact account's config was invisible to the sync-store
// rehydrate, to /api/config/load and to /api/config/update (all read ONLY
// user_configs) — the dashboard could not even log into it (measured 401
// "Invalid UUID or password"), while the enc-URL install served the frozen
// compact bytes forever. Dashboard saves landed on whatever OTHER v2 row the
// session held; the app never saw any of it. From this task the v2 row is
// the CANONICAL config for every account: creation mirrors the config into
// user_configs at birth (same password → v2 49B hash), and every read path
// below falls back to the compact row + lazily upgrades it, so both install
// URL forms (bare uuid and /stremio/<uuid>/<enc>/) and the dashboard all
// converge on one config. The compact row keeps the enc-URL credential.
async function createUserAccount(password, config, securityEmail) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!bcrypt) throw new Error('bcrypt dependency unavailable');
  if (!aesKey()) throw new Error('SECRET_KEY is not set');
  const uuid = crypto.randomUUID(); // UUID v4 per spec
  const salt = crypto.randomBytes(16).toString('hex'); // 16 random bytes, hex
  // r19 audit fix (F6): hashSync BLOCKED the event loop ~60-100ms per call —
  // a burst of creations stalled ALL playback on the 0.1-CPU tier. The async
  // form keeps the identical bcrypt(10) credential off the hot loop.
  const passwordHash = await bcrypt.hash(String(password), 10); // bcrypt, cost 10
  const configJson = JSON.stringify(config && typeof config === 'object' ? config : {});
  // Task 285 r13: optional security email (user order — OPTIONAL at signup).
  // Normalized once (trim + lowercase), stored in BOTH tables so the verify
  // path can read either. Invalid format throws — the route 400s it; absent
  // → null (the reset-by-email path then honestly reports "no security email
  // is set on this account").
  const emailNorm = securityEmail != null ? normalizeSecurityEmail(securityEmail) : null;
  if (emailNorm === false) throw new Error('invalid security email format');
  const emailCols = emailColumnsOk && emailNorm ? ', security_email' : '';
  await runQuery(
    `INSERT INTO users (uuid, password_hash, config, salt${emailCols}) VALUES ($1, $2, $3, $4${emailCols ? ', $5' : ''})`,
    emailCols ? [uuid, passwordHash, encryptText(configJson), salt, emailNorm] : [uuid, passwordHash, encryptText(configJson), salt]
  );
  // r7: mirror-at-birth — the v2 row makes the account first-class from the
  // first byte (rehydrate, dashboard load/update, version bridging all key
  // off user_configs). Failure here must not fail the creation: the lazy
  // upgrade paths (verify/enc/rehydrate) heal it on first touch.
  // r13 FIX: config_data is the GZIP blob format (encodeConfigBlob — every
  // read path decodes with decodeConfigBlob); it was encryptText (the COMPACT
  // users.config format), which no v2 read path can decode — the row was
  // born parse-dead and only the compact fallback ever masked it.
  try {
    await runQuery(
      `INSERT INTO user_configs (user_uuid, password_hash, config_data${emailCols}) VALUES ($1, $2, $3${emailCols ? ', $4' : ''})`,
      emailCols ? [uuid, hashPassword(String(password)), encodeConfigBlob(configJson), emailNorm] : [uuid, hashPassword(String(password)), encodeConfigBlob(configJson)]
    );
  } catch (error) {
    state.lastError = `v2 mirror-at-birth failed (lazy upgrade will heal): ${String(error?.message || error).slice(0, 120)}`;
  }
  return { uuid, encryptedPassword: encryptText(String(password)) };
}

// ── Task 285 r13: SECURITY EMAIL (optional, reset-verification factor) ─────
// Pure normalization seam (unit-tested): trim + lowercase; null = not
// provided; false = provided but malformed. Email VALIDITY (RFC-lite) is
// checked here; UNIQUENESS is deliberately NOT required — the email is a
// per-account verification answer, never an identifier (uuid + email are
// both required to reset, and uuids are the account's real identity).
const SECURITY_EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
function normalizeSecurityEmail(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return null;                      // not provided (optional field)
  if (raw.length > 254 || !SECURITY_EMAIL_RE.test(raw)) return false; // malformed
  return raw;
}

// The stored security email for an account — v2 row first (the canonical
// layer), the compact copy as fallback (pre-migration rows). Returns the
// normalized (lowercase) string or null when the account has none.
async function getSecurityEmail(userUUID) {
  if (!isUuid(userUUID)) return null;
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  try {
    const v2 = await getQuery('SELECT security_email FROM user_configs WHERE user_uuid = $1', [userUUID]);
    if (v2 && v2.security_email) return String(v2.security_email).trim().toLowerCase() || null;
  } catch { /* fall through to the compact copy */ }
  try {
    const compact = await getQuery('SELECT security_email FROM users WHERE uuid = $1', [userUUID]);
    if (compact && compact.security_email) return String(compact.security_email).trim().toLowerCase() || null;
  } catch { /* treat as no email */ }
  return null;
}

// Task 285 r14 (user order: "add a small Security Email field to the account
// settings area"): write/clear the security email for an EXISTING account —
// the dedicated lightweight path (the config-update path requires a full
// config body and would publish the current draft; this endpoint touches ONLY
// the email columns). emailOrNull === null clears the field (the settings UI's
// "leave empty and save to remove" contract); a string is normalized first
// (false = malformed → the caller maps to 400). Both layers are updated where
// the row exists: user_configs is the canonical dashboard layer, users the
// compact credential mirror — getSecurityEmail reads v2-first with compact
// fallback, so keeping the two in sync prevents a stale compact value from
// resurrecting a cleared email.
async function setSecurityEmail(userUUID, emailOrNull) {
  if (!isUuid(userUUID)) throw new Error('invalid user uuid format');
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  let value = null;
  if (emailOrNull != null && String(emailOrNull).trim() !== '') {
    value = normalizeSecurityEmail(emailOrNull);
    if (value === false) throw new Error('invalid security email format');
  }
  const ts = sqlPool.nowStr();
  try { await runQuery('UPDATE user_configs SET security_email = $1, updated_at = $2 WHERE user_uuid = $3', [value, ts, userUUID]); } catch { /* compact-only account */ }
  try { await runQuery('UPDATE users SET security_email = $1 WHERE uuid = $2', [value, userUUID]); } catch { /* v2-only account */ }
  cacheDel(userUUID);
  credCacheDel(userUUID); // Task 621: the login response carries securityEmail
  return value;
}

// ── Task 516: the Stream Badge gist-token remember (server-side, HASHED) ────
// The owner's law: a user's GitHub token is remembered ON THE SERVER, as a HASH,
// never as plaintext, EXACTLY like the account password ("Do same like you store
// the passwords"), in extremely little storage (four nullable columns on the row the
// account already has) at password-store speed (hash/verify ~0.05ms + one indexed
// PK lookup — no bcrypt ladder, no new table). hashPassword()/verifyPasswordHash()
// are REUSED verbatim, so the token rides the same v2 salted+peppered 49-byte
// format and the same SECRET_KEY-pepper hardening.
// Task 558 (owner: "make sure to save that gist only in server database with hash password
// and safety and security without catching or saving local browser or device, make sure to
// use extremely less storage in database without affecting the gist token and usability,
// and sync with main uuid … when login uuid and password"): the remember now carries the
// token ITSELF as AES-256-GCM ciphertext (encryptText — the exact codec the account
// config blob and the compact install-URL credential already use; only this deployment's
// SECRET_KEY can read it back, and the DB alone is inert). The hash stays ONLY as the
// legacy signal for rows remembered before this task; new saves NULL it. A credential-
// verified status call decrypts and hands the token back over HTTPS, so a logged-in visit
// publishes WITHOUT re-pasting — usable, still zero browser bytes, still ~90 stored bytes
// (enc string + 4-char fingerprint + gist id + login). The token value NEVER reaches a
// log line or any other column than the ciphertext.
async function gistTokenSave(userUUID, password, token, gistId, login) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID) || !token) return null;
  const rowHash = await verifyPasswordGetHash(userUUID, password); // one indexed read
  if (!rowHash) return null;
  let enc = null;
  try { enc = encryptText(String(token)); } catch (e) { enc = null; } // no SECRET_KEY → hash-only legacy behaviour
  const digest = enc ? null : hashPassword(token); // 49B legacy digest only when encryption is unavailable
  const fp = String(token).slice(-4); // the GitHub-UI convention: display LAST 4 only
  // Task 561 (owner: "make all the configured settings, options and github tokens and gist url
  // and everything save it to database and sync after login"): the save-time remember (a Save
  // Configuration with a token typed, no publish yet) carries NO gist bookkeeping — that must
  // never WIPE the remembered gist id/login, or the next visit would fork a duplicate Gist.
  // A publish always sends the fresh id, so only a bookkeeping-less save COALESCES with the
  // row's current values (one extra indexed read on that path only).
  let keepId = gistId ? String(gistId).slice(0, 64) : null;
  let keepLogin = login ? String(login).slice(0, 64) : null;
  if (!keepId) {
    try {
      const prev = await getQuery('SELECT gist_gist_id, gist_login FROM user_configs WHERE user_uuid = $1', [userUUID]);
      if (prev) { keepId = prev.gist_gist_id || null; keepLogin = keepLogin || prev.gist_login || null; }
    } catch (e) { /* fresh row — nothing to keep */ }
  }
  await runQuery(
    'UPDATE user_configs SET gist_token_enc = $1, gist_token_hash = $2, gist_token_fp = $3, gist_gist_id = $4, gist_login = $5, updated_at = $6 WHERE user_uuid = $7',
    [enc, digest, fp, keepId, keepLogin, sqlPool.nowStr(), userUUID]
  );
  cacheDel(userUUID);
  credCacheDel(userUUID); // Task 621: row hygiene — every user_configs write invalidates
  return { remembered: true, fp };
}
// One indexed read verifies the account AND returns the remember state — the fast
// path the owner asked for ("works quickly and faster without latency"): no second
// query, no cache warming, nothing but the PK lookup the login itself performs.
async function gistTokenStatus(userUUID, password) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID)) return null;
  const row = await getQuery('SELECT password_hash, gist_token_hash, gist_token_enc, gist_token_fp, gist_gist_id, gist_login FROM user_configs WHERE user_uuid = $1', [userUUID]);
  if (!row) return null;
  if (!verifyPasswordHash(password, row.password_hash)) return null;
  // Task 558: a verified caller gets the remembered token back (decrypted in memory,
  // returned once over HTTPS — the same trust level as /api/config/load returning the
  // configuration). A pre-558 row (hash-only) or an undecryptable blob (SECRET_KEY
  // rotated) answers remembered WITHOUT the token — the client asks for one re-paste
  // and the next save re-encrypts. Nothing decrypts without the credential gate.
  let token = null;
  if (row.gist_token_enc) { try { token = decryptText(row.gist_token_enc); } catch (e) { token = null; } }
  return {
    remembered: row.gist_token_enc != null || row.gist_token_hash != null,
    fp: row.gist_token_fp || null,
    gistId: row.gist_gist_id || null,
    login: row.gist_login || null,
    token: token || null,
  };
}
async function gistTokenForget(userUUID, password) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID)) return null;
  const rowHash = await verifyPasswordGetHash(userUUID, password);
  if (!rowHash) return null;
  await runQuery(
    'UPDATE user_configs SET gist_token_enc = NULL, gist_token_hash = NULL, gist_token_fp = NULL, gist_gist_id = NULL, gist_login = NULL, updated_at = $1 WHERE user_uuid = $2',
    [sqlPool.nowStr(), userUUID]
  );
  cacheDel(userUUID);
  credCacheDel(userUUID); // Task 621: row hygiene — every user_configs write invalidates
  return { remembered: false };
}

// ── Task 555: the Stream Badge editor pack (badge_pack BLOB) ──
// The pack syncs with the DB like every other configuration setting (owner law:
// "make it sync with db like our other configuration settings and options … If user saves
// the settings and options, after login show the configured settings and options in stream
// badge as well"). Stored gzip-encoded in its OWN column — never inside config_data, whose
// 512KB compressed durable ceiling a full pack (~460KB gz) would blow. The pack is editor
// state, not a secret: gzip like the config blob, no encryption beyond the store itself.
function decodeBadgePack(blob) {
  if (blob == null) return null;
  try {
    const s = decodeConfigBlob(blob);
    return s && s.startsWith('{') ? s : null;
  } catch { return null; }
}
// Password-verified write (the same one-indexed-read verify the gist helpers use).
// Returns { saved: true } or null (bad credentials / store down / pack too large).
async function badgePackSave(userUUID, password, packJson) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!isUuid(userUUID) || typeof packJson !== 'string' || !packJson) return null;
  const rowHash = await verifyPasswordGetHash(userUUID, password); // one indexed read
  if (!rowHash) return null;
  const blob = encodeConfigBlob(packJson);
  if (blob.length > MAX_DURABLE_CONFIG_BYTES) return { tooLarge: true, bytes: blob.length };
  await runQuery(
    'UPDATE user_configs SET badge_pack = $1, updated_at = $2 WHERE user_uuid = $3',
    [blob, sqlPool.nowStr(), userUUID]
  );
  cacheDel(userUUID);
  credCacheDel(userUUID); // Task 621: the login response merges badgePack from this column
  return { saved: true };
}

// Verify a candidate email against the stored one — the USER-facing reset
// factor (user order: "users shall verify adding same email address no
// password required for email address, just to verify"). Comparison is
// timing-safe (sha256 + timingSafeEqual, the same hardened pattern as the
// reset-key compare). Results:
//   { ok: true }                       — email matches, reset may proceed
//   { ok: false, reason: 'no-email' }  — account has no security email on file
//   { ok: false, reason: 'mismatch' }  — WRONG email (the route maps this to
//     the user's exact error: "Email address not verified with your added
//     security email address.")
async function verifySecurityEmail(userUUID, candidateEmail) {
  const stored = await getSecurityEmail(userUUID);
  if (!stored) return { ok: false, reason: 'no-email' };
  const candidate = normalizeSecurityEmail(candidateEmail);
  if (!candidate) return { ok: false, reason: 'mismatch' }; // absent/malformed can never match
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(stored).digest();
  return crypto.timingSafeEqual(a, b) ? { ok: true } : { ok: false, reason: 'mismatch' };
}

// ── Task 285 r7: compact ⇄ v2 unification primitives ──────────────────────
// Pure decision helper (unit-tested seam): the CANONICAL config for an
// account that exists in both worlds. v2 wins whenever it parses — it is the
// only table the dashboard writes; the compact copy is a legacy/credential
// row whose bytes freeze at creation. Either side failing to parse falls
// through to the other; both broken → null (callers treat as no config).
function canonicalAccountConfig(v2Config, compactConfig) {
  const ok = (c) => !!c && typeof c === 'object' && !Array.isArray(c);
  if (ok(v2Config)) return { config: v2Config, source: 'v2' };
  if (ok(compactConfig)) return { config: compactConfig, source: 'compact' };
  return null;
}

async function getCompactRow(userUUID) {
  if (!isUuid(userUUID)) return null;
  // Task 398: security_email joins the SELECT (the rotate move carries the
  // compact layer's email too; absent on pre-migration stores → undefined).
  return getQuery('SELECT uuid, password_hash, config, salt, security_email, created_at FROM users WHERE uuid = $1', [userUUID]);
}

function decodeCompactConfig(row) {
  try { return JSON.parse(decryptText(row.config)); } catch { return null; }
}

// Write the just-verified compact credential into the v2 layer (idempotent:
// an existing v2 row is left untouched unless rehash is forced by the caller
// — the recent-proven-credential rule lives in verifyUserGetConfigAndHash).
// Credential modes: plaintext password → proper v2 hash; explicit hash →
// stored verbatim (rehydrate path has NO plaintext — it stores an
// UNVERIFIABLE random v2 hash so the v2 verify can never succeed by accident;
// the first real login rides the compact-fallback branch and rehashes). Never
// throws into the caller's request path.
async function mirrorCompactIntoV2(userUUID, password, config, { rehash = false, previousHash = null, hash = null } = {}) {
  try {
    const v2Hash = hash || (password != null ? hashPassword(String(password)) : hashPassword(crypto.randomBytes(16).toString('hex')));
    if (rehash && previousHash) {
      // Task 337: CAS — the rehash lands only when the row still carries the
      // hash the verify read. A concurrent reset between read and write keeps
      // its hash (skip → null → the caller falls back to the proven
      // credential's fresh hash; the next verify re-reads current state).
      const r = await runQuery(
        'UPDATE user_configs SET password_hash = ?, config_data = ?, updated_at = ? WHERE user_uuid = ? AND password_hash = ?',
        [v2Hash, encodeConfigBlob(JSON.stringify(config && typeof config === 'object' ? config : {})), sqlPool.nowStr(), userUUID, previousHash]
      );
      const affected = Number(r?.rowCount ?? r?.rowsAffected ?? r?.changes ?? 0);
      if (affected === 0) return null;
      credCacheDel(userUUID); // Task 621: the rehash write changes the credential the cache remembers
      return v2Hash;
    }
    await runQuery(
      'INSERT INTO user_configs (user_uuid, password_hash, config_data) VALUES ($1, $2, $3)',
      [userUUID, v2Hash, encodeConfigBlob(JSON.stringify(config && typeof config === 'object' ? config : {}))]
    );
    credCacheDel(userUUID); // Task 621: row hygiene — every user_configs write invalidates
    return v2Hash;
  } catch (error) {
    state.lastError = `compact→v2 upgrade failed: ${String(error?.message || error).slice(0, 120)}`;
    return null;
  }
}

// Auth cache: bcrypt(10) compare costs 60-100ms on the 0.1-CPU Render tier —
// every /stream request through /stremio/:uuid/:enc/* must not pay it (and
// bcryptjs compare is SYNCHRONOUS — it would stall the event loop mid-playback
// burst). After one successful verify the resolved account is cached
// in-memory (60s TTL, LRU 500) keyed by uuid+credential hash. Spec flow is
// intact: each fresh credential performs decrypt → lookup → bcrypt.compare;
// a deleted row therefore revokes within ≤60s (fresh tokens always hit the
// DB because the random IV makes every minted credential unique).
const AUTH_CACHE_MAX = 500;
const AUTH_CACHE_TTL_MS = 60 * 1000;
const authCache = new Map(); // cacheKey -> { userData, at }
function authCacheKey(uuid, encryptedPassword) {
  return crypto.createHash('sha256').update(`${uuid}\u0000${encryptedPassword}`).digest('hex');
}
function authCacheGet(key) {
  const e = authCache.get(key);
  if (!e) return null;
  if (Date.now() - e.at > AUTH_CACHE_TTL_MS) { authCache.delete(key); return null; }
  return e.userData;
}
function authCacheSet(key, userData) {
  if (authCache.has(key)) authCache.delete(key);
  authCache.set(key, { userData, at: Date.now() });
  if (authCache.size > AUTH_CACHE_MAX) authCache.delete(authCache.keys().next().value);
}

// Timing-equalization: an unknown uuid burns the SAME bcrypt compare as a
// wrong password, so response time leaks nothing about which failed.
// r21 boot-time fix: this hash used to be computed at MODULE LOAD — a
// synchronous bcrypt(10) (~60-100ms on a fast CPU, 1-2 SECONDS on Render's
// 0.1-CPU free tier) paid on EVERY cold boot before the server could listen,
// widening the exact wake window that 502s the user's login (img_5187).
// It is only ever needed on the first legacy-form auth attempt, so compute
// it LAZILY on first use instead.
let DUMMY_BCRYPT_HASH = null;
function dummyBcryptHash() {
  if (DUMMY_BCRYPT_HASH === null) {
    DUMMY_BCRYPT_HASH = bcrypt ? bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10) : '';
  }
  return DUMMY_BCRYPT_HASH;
}

// /stremio/:uuid/:encryptedPassword/* gate (Task 211 spec):
//   1. decrypt encryptedPassword with SECRET_KEY
//   2. look up the user by uuid
//   3. verify the decrypted password against password_hash with bcrypt
//   4. on success attach the DECRYPTED config as req.userData
//      ({ uuid, config, createdAt })
//   5. any credential failure → null (the route maps it to 403; database /
//      SECRET_KEY outages throw so the route can answer 503 instead)
async function authenticateUserAccount(uuid, encryptedPassword) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!bcrypt || !aesKey()) throw new Error('SECRET_KEY/bcrypt not configured');
  const cacheKey = authCacheKey(uuid, encryptedPassword);
  const cached = authCacheGet(cacheKey);
  if (cached) return cached;
  if (!isUuid(uuid)) return null; // malformed uuid — never reaches the DB
  let password = null;
  try {
    password = decryptText(encryptedPassword);
  } catch {
    return null; // tampered / foreign-key / malformed credential
  }
  if (!password) return null;
  const row = await getQuery('SELECT uuid, password_hash, config, created_at FROM users WHERE uuid = $1', [uuid]);
  let ok = false;
  try {
    ok = bcrypt.compareSync(password, row ? row.password_hash : dummyBcryptHash());
  } catch { ok = false; }
  if (!row || !ok) {
    // Task 457: DUAL-CREDENTIAL verify (the dashboard-class 403 fix, owner
    // order "First fix the 403 error"). The compact row is the Task-211
    // gate's credential, but dashboard-created accounts (every
    // /api/config/save birth) hold ONLY the v2 hash — saveUserConfig never
    // writes the compact table, so their freshly minted enc URLs 403'd
    // forever (measured on production: /api/user-born protect manifest 200
    // vs /api/config/save-born 403 Forbidden). Mirror
    // verifyUserGetConfigAndHash's dual discipline: verify against
    // user_configs.password_hash too; on success lazily re-mint the compact
    // row from the just-proven credential (recent-proven-credential-wins —
    // the same documented risk posture the compact-fallback login branch
    // carries: possession of the addon URL IS account access) so subsequent
    // enc hits ride the fast single-table path. The served config stays
    // CANONICAL-v2 (resolution below is unchanged). The legacy-hash case is
    // untouched: a legacy v2 hash that fails here keeps failing exactly as
    // before, and the dashboard login's upgrade path heals it as always.
    let v2 = null;
    try { v2 = await getQuery('SELECT password_hash, config_data FROM user_configs WHERE user_uuid = $1', [uuid]); } catch { v2 = null; }
    const v2Ok = !!(v2 && password && verifyPasswordHash(password, v2.password_hash));
    if (!v2Ok) return null;
    let canonical = {};
    try { canonical = JSON.parse(decodeConfigBlob(v2.config_data)); } catch { canonical = {}; }
    if (!canonical || typeof canonical !== 'object') canonical = {};
    try {
      const newHash = await bcrypt.hash(password, 10);
      await runQuery(
        'INSERT INTO users (uuid, password_hash, config, salt) VALUES ($1, $2, $3, $4) ON CONFLICT (uuid) DO UPDATE SET password_hash = $2, config = $3',
        [uuid, newHash, encryptText(JSON.stringify(canonical)), crypto.randomBytes(16).toString('hex')]
      );
    } catch { /* this request still serves on the v2 proof; the next enc hit re-verifies v2 until a mint lands */ }
  }
  // Task 285 r7: the compact credential is VALID — resolve the config from
  // the CANONICAL v2 row when one exists (the dashboard writes there; the
  // compact copy freezes at creation, so serving it would resurrect stale
  // bytes over every dashboard save — the exact split-brain report). When no
  // v2 row exists yet, serve the compact config and upgrade lazily
  // (fire-and-forget — the enc path must stay latency-flat).
  let config = {};
  let v2Row = null;
  try { v2Row = await getQuery('SELECT config_data FROM user_configs WHERE user_uuid = $1', [uuid]); } catch { v2Row = null; }
  const compactConfig = decodeCompactConfig(row);
  const v2Config = v2Row ? (() => { try { return JSON.parse(decodeConfigBlob(v2Row.config_data)); } catch { return null; } })() : null;
  const chosen = canonicalAccountConfig(v2Config, compactConfig);
  config = chosen ? chosen.config : {};
  if (!v2Row) {
    mirrorCompactIntoV2(uuid, password, config).catch(() => {});
  }
  const userData = { uuid: row.uuid, config, createdAt: row.created_at };
  authCacheSet(cacheKey, userData);
  return userData;
}

// ── Task 285 r12: SAFE CREDENTIAL RESET (the forgot-password flow) ─────────
// Replaces an account's password in BOTH credential stores without touching
// its settings: the compact row's bcrypt (the enc-URL gate's credential) and
// the v2 row's 49B hash (the dashboard login's credential). The account's
// canonical config bytes are preserved verbatim (v2 preferred, compact
// fallback) — this is a CREDENTIAL reset, not a settings reset.
// Authorization is the route's CREDENTIAL_RESET_KEY (deployment-owner secret
// set in the Render environment); this function is the store-level primitive.
// Consequence by design: every previously minted install URL (old PHX1
// credential) STOPS authenticating — a reset revokes leaked/stolen addon
// URLs. The route hands back a fresh encryptedPassword + install URL.
async function resetAccountPassword(userUUID, newPassword) {
  if (!(await initialize())) throw new Error(state.lastError || 'user store unavailable');
  if (!bcrypt) throw new Error('bcrypt dependency unavailable');
  if (!aesKey()) throw new Error('SECRET_KEY is not set');
  if (!isUuid(userUUID)) return null;
  const pw = String(newPassword);
  // Task 285 r13 (prod-battery finding): the DASHBOARD creation path
  // (/api/config/save) writes ONLY the v2 row — a compact users row exists
  // solely for /api/user-created accounts. Requiring the compact row 404'd
  // every dashboard-created account's reset (measured live). EITHER row
  // proves the account exists; only rows that exist get re-minted.
  const compact = await getCompactRow(userUUID);
  let v2Row = null;
  try {
    v2Row = await getQuery('SELECT config_data FROM user_configs WHERE user_uuid = $1', [userUUID]);
  } catch { v2Row = null; }
  if (!compact && !v2Row) return null; // unknown account — the route maps this to 404
  // Canonical config bytes: v2 row first (the dashboard writes there), the
  // compact copy as fallback. Both unreadable → {} (never fail the reset).
  let config = null;
  if (v2Row) {
    try { config = JSON.parse(decodeConfigBlob(v2Row.config_data)); } catch { config = null; }
  }
  if (!config || typeof config !== 'object') config = compact ? decodeCompactConfig(compact) : null;
  if (!config || typeof config !== 'object') config = {};
  const configJson = JSON.stringify(config);
  // r19 audit fix (F6): async bcrypt here too (the reset path is a rare
  // interactive call, but the sync form still stalls the loop).
  const bcryptHash = await bcrypt.hash(pw, 10); // enc-URL gate credential
  const v2Hash = hashPassword(pw);            // dashboard login credential (v2 peppered)
  // 1) compact row (ONLY when one exists) — new bcrypt + the SAME config
  //    re-encrypted under this deployment's own SECRET_KEY (salt untouched).
  if (compact) {
    await runQuery('UPDATE users SET password_hash = $1, config = $2 WHERE uuid = $3', [bcryptHash, encryptText(configJson), userUUID]);
  }
  // 2) v2 row — new 49B hash + the same config (upsert: always the canonical
  //    credential for dashboard logins; creates the row for compact-only
  //    accounts, updates the row for dashboard-created ones).
  //    r13 note: the ?-placeholder form with explicitly repeated params is
  //    the codebase's proven upsert shape (same table, saveUserConfig
  //    above) — translateSql expands repeated $-refs correctly, so both
  //    placeholder styles bind; the ?-style is kept for uniformity.
  //    r13 REAL FIX (measured on real SQLite + live prod): config_data must
  //    be the GZIP blob format (encodeConfigBlob) — it was encryptText (the
  //    COMPACT users.config format), which decodeConfigBlob cannot read: the
  //    reset answered 200 and the hash was byte-perfect, but the row's
  //    config became parse-dead, so verifyUserGetConfigAndHash fell through
  //    (no compact fallback on v2-only accounts) and the NEW password 401'd.
  //    The compact users.config write above KEEPS encryptText — that
  //    column's format. Same latent format bug fixed in createUserAccount's
  //    mirror-at-birth and mirrorCompactIntoV2 (both were masked by the
  //    compact fallback until dashboard-only accounts existed).
  await runQuery(
    `INSERT INTO user_configs (user_uuid, password_hash, config_data, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (user_uuid) DO UPDATE SET password_hash = ?, config_data = ?, updated_at = ?`,
    [userUUID, v2Hash, encodeConfigBlob(configJson), sqlPool.nowStr(), v2Hash, encodeConfigBlob(configJson), sqlPool.nowStr()]
  );
  // 3) cache hygiene — old credentials must die NOW, not at TTL: the auth
  //    cache keys on uuid+credential (no uuid column to scan), so a full
  //    clear it is; a rare owner-initiated reset pays one bcrypt compare per
  //    fresh stream request for the next 60s — the same cost as any cold
  //    credential. The config caches drop the account's rows entirely.
  authCache.clear();
  configCache.delete(userUUID);
  credCacheDel(userUUID); // Task 621: the OLD password must die from the login cache NOW, not at TTL
  negCache.delete(userUUID);
  inflight.delete(userUUID);
  return { uuid: userUUID, config, encryptedPassword: encryptText(pw) };
}

// ── Task 232: install hints ("which versions are installed in the app") ────
// Stremio/Nuvio have no install callback — the honest signal we DO get is
// resource traffic from the install URL itself (manifest fetches on install /
// app start / update checks, stream + subtitle calls during playback). Every
// hit is stamped in an in-memory map (instant, feeds the dashboard badge even
// before the DB round trip) and persisted to Turso through a 10-minute
// per-key throttle so a redeploy or instance switch never loses the signal.
// NEVER on the request's critical path: the DB write is detached and every
// failure swallowed — a hints outage can never break a manifest or stream.
const HINT_WRITE_THROTTLE_MS = 10 * 60 * 1000;
const HINT_MEM_MAX = 20000;             // soft cap — drop oldest (Map insertion order)
const installSeenMem = new Map();       // '<uuid>|<versionId>' -> lastSeen epoch ms
const installWriteAt = new Map();       // '<uuid>|<versionId>' -> last persisted at
const HINT_MAIN = '__main__';
function noteInstallHit(userUUID, versionId) {
  if (!isUuid(userUUID)) return;
  const vid = String(versionId || HINT_MAIN).slice(0, 48) || HINT_MAIN;
  const now = Date.now();
  const key = userUUID + '|' + vid;
  installSeenMem.set(key, now);
  if (installSeenMem.size > HINT_MEM_MAX) {
    const oldest = installSeenMem.keys().next().value;
    if (oldest !== undefined) { installSeenMem.delete(oldest); installWriteAt.delete(oldest); }
  }
  const last = installWriteAt.get(key) || 0;
  if (now - last < HINT_WRITE_THROTTLE_MS) return;
  installWriteAt.set(key, now);
  initialize()
    .then((ok) => (ok ? runQuery(
      `INSERT INTO install_hints (user_uuid, version_id, last_seen) VALUES ($1, $2, $3)
       ON CONFLICT (user_uuid, version_id) DO UPDATE SET last_seen = GREATEST(install_hints.last_seen, EXCLUDED.last_seen)`,
      [userUUID, vid, now]
    ) : null))
    .catch(() => {}); // hints are best-effort by design
}
async function getInstallHints(userUUID) {
  const out = {};
  if (!isUuid(userUUID)) return out;
  const prefix = userUUID + '|';
  for (const [key, ts] of installSeenMem) {
    if (key.startsWith(prefix)) out[key.slice(prefix.length)] = ts;
  }
  // Turso copy — survives redeploys; the freshest of memory vs DB wins per key.
  if (enabled() && (await initialize().catch(() => false))) {
    try {
      const result = await runQuery('SELECT version_id, last_seen FROM install_hints WHERE user_uuid = $1', [userUUID]);
      for (const row of result.rows || []) {
        const ts = Number(row.last_seen) || 0;
        if (!out[row.version_id] || ts > out[row.version_id]) out[row.version_id] = ts;
      }
    } catch { /* memory copy still answers */ }
  }
  return out;
}

// Task 241 (user: "activated is not showing for test when i added test
// manifest url and login and checked still aio is selected"): the ADD
// gesture — the app fetching a VERSION's own manifest.json — is the one
// signal that says WHICH version the user just installed/re-installed, and
// a plain login right after it must activate THAT version (the durable
// marker can still name an older activation like AIO). Memory-only: the
// add→login window is minutes on the same instance, the DB schema stays
// untouched, and a restart merely degrades to the marker restore.
const manifestSeenMem = new Map();       // '<uuid>|<versionId>' -> epoch ms
const MANIFEST_MEM_MAX = 5000;
function noteManifestHit(userUUID, versionId) {
  if (!isUuid(userUUID)) return;
  const vid = String(versionId || HINT_MAIN).slice(0, 48) || HINT_MAIN;
  const key = userUUID + '|' + vid;
  manifestSeenMem.set(key, Date.now());
  if (manifestSeenMem.size > MANIFEST_MEM_MAX) {
    const oldest = manifestSeenMem.keys().next().value;
    if (oldest !== undefined) manifestSeenMem.delete(oldest);
  }
}
function getManifestHints(userUUID) {
  const out = {};
  if (!isUuid(userUUID)) return out;
  const prefix = userUUID + '|';
  for (const [key, ts] of manifestSeenMem) {
    if (key.startsWith(prefix)) out[key.slice(prefix.length)] = ts;
  }
  return out;
}

// ── r26: ACTIVITY LEDGER (Recent changes sync + provider events) ────────────
// Two feeds in one capped table (see the CREATE TABLE note):
//   • per-account rows (uuid = account uuid) — the configure dashboard's
//     "Recent changes" card pushes its settings entries here; UNIQUE
//     (uuid,t,m) + INSERT OR IGNORE makes repeated pushes idempotent, so
//     every device can blindly push its whole local feed.
//   • global rows (uuid = '') — the ADDON's own events: provider health
//     shifts and per-source stream-count changes, emitted by the source
//     monitor (never per-user — fanning one event out to N accounts would
//     multiply rows for zero benefit; the merged feed reads both sides).
// Hard caps (40 per account / 80 global) are pruned on write: with ~150-byte
// rows the table's ceiling is a few KB per account no matter how chatty the
// dashboard or how flappy the providers. All writers are fire-and-forget
// safe: a ledger failure must never surface into any request path.
const ACTIVITY_PER_USER_CAP = 40;
const ACTIVITY_GLOBAL_CAP = 80;
function activityRowValid(e) {
  return e && typeof e === 'object'
    && typeof e.m === 'string' && e.m.trim().length > 0 && e.m.length <= 200
    && Number.isFinite(Number(e.t)) && Number(e.t) > 0;
}
async function activityAppend(userUUID, entries, kind = 'settings') {
  const list = Array.isArray(entries) ? entries.filter(activityRowValid).slice(0, 8) : [];
  if (!isUuid(userUUID) || !list.length) return 0;
  if (!(await initialize().catch(() => false))) return 0;
  let stored = 0;
  for (const e of list) {
    try {
      const r = await runQuery(
        `INSERT OR IGNORE INTO activity_events (uuid, kind, m, t) VALUES ($1, $2, $3, $4)`,
        [userUUID, String(kind || 'settings').slice(0, 16), String(e.m).trim(), Math.round(Number(e.t))],
      );
      const affected = Number(r?.rowsAffected ?? r?.changes ?? 0);
      if (affected > 0) stored++;
    } catch { /* one bad row never blocks the rest */ }
  }
  // prune this account beyond the cap (newest 40 survive)
  try {
    await runQuery(
      `DELETE FROM activity_events WHERE uuid = $1 AND id NOT IN (
         SELECT id FROM activity_events WHERE uuid = $1 ORDER BY t DESC, id DESC LIMIT $2)`,
      [userUUID, ACTIVITY_PER_USER_CAP],
    );
  } catch { /* prune is best-effort */ }
  return stored;
}
async function activityAppendGlobal(kind, m) {
  const msg = String(m || '').trim().slice(0, 200);
  if (!msg) return 0;
  if (!(await initialize().catch(() => false))) return 0;
  try {
    await runQuery(
      `INSERT OR IGNORE INTO activity_events (uuid, kind, m, t) VALUES ('', $1, $2, $3)`,
      [String(kind || 'health').slice(0, 16), msg, Date.now()],
    );
    await runQuery(
      `DELETE FROM activity_events WHERE uuid = '' AND id NOT IN (
         SELECT id FROM activity_events WHERE uuid = '' ORDER BY t DESC, id DESC LIMIT $1)`,
      [ACTIVITY_GLOBAL_CAP],
    );
    return 1;
  } catch { return 0; }
}
// The merged feed the dashboard renders: this account's entries + the addon's
// global provider events, newest first. `limit` mirrors the card's cap (8).
async function activityFeed(userUUID, limit = 8) {
  if (!isUuid(userUUID)) return [];
  if (!(await initialize().catch(() => false))) return [];
  try {
    const result = await runQuery(
      `SELECT kind, m, t FROM activity_events WHERE uuid = $1 OR uuid = ''
       ORDER BY t DESC, id DESC LIMIT $2`,
      [userUUID, Math.max(1, Math.min(40, Number(limit) || 8))],
    );
    return (result.rows || []).map((r) => ({ kind: r.kind, m: r.m, t: Number(r.t) }));
  } catch { return []; }
}

// ── Task 243: durable version-sid → owner-uuid map ─────────────────────────
// bridgeVersionsIntoStore stamps every version sid it writes with its owner
// uuid (memory-first, throttled SQL upsert, full eager load at boot). The
// s-form resolver uses it to rehydrate a version's real saved snapshot after
// a restart instead of failing open to the all-sources default.
const versionSidOwnerMem = new Map();     // sid -> uuid
const versionSidWriteAt = new Map();      // sid -> last persisted at
const VERSION_SID_MEM_MAX = 20000;
// Task 253 run-2 (confirmed medium: version-sid-provenance-memory-eviction-restamp):
// armed only by a SUCCESSFUL boot eager load — when false, a memory miss cannot
// distinguish "genuinely new sid" from "durable row unreadable", so claims are
// refused rather than silently accepted (the run-1 fail-open boot window).
let versionSidsEagerLoaded = false;
async function noteVersionSidOwner(sid, userUUID) {
  const key = String(sid || '').trim();
  if (!key || !isUuid(userUUID)) return;
  // Task 252 security-audit run-1 (confirmed medium): the owner map used to
  // be last-writer-wins — any account write embedding someone else's version
  // sid re-parented it, and post-restart rehydration then served the
  // attacker's snapshot into the victim's sid. Provenance rule: a sid claimed
  // by another account is NOT re-stampable from a config body; only the
  // existing owner or a first claim wins.
  const memOwner = versionSidOwnerMem.get(key);
  if (memOwner && memOwner !== userUUID) return;
  if (memOwner === userUUID) return; // no churn on hot paths
  // Task 253 run-2: memory miss → consult the DURABLE row before accepting a
  // claim. Bounded: the hot fresh-claim path (map armed and below capacity)
  // skips the query; only eviction-regime misses and un-armed (DB-down boot)
  // misses pay one SELECT. getVersionSidOwner re-arms the memory map on hit.
  if (enabled() && (versionSidsEagerLoaded ? versionSidOwnerMem.size >= VERSION_SID_MEM_MAX : true)) {
    const durable = await getVersionSidOwner(key).catch(() => null);
    if (durable && durable !== userUUID) return; // foreign re-stamp refused — durably
    if (!durable && !versionSidsEagerLoaded) {
      // boot load never armed the map and the row is unreadable: re-arm once,
      // and if the store is still unreachable the claim is UNKNOWABLE — refuse
      // (a later embed after recovery becomes the clean first claim instead).
      const armed = await loadVersionSidOwners().catch(() => 0);
      if (!armed) return;
      const retry = versionSidOwnerMem.get(key);
      if (retry && retry !== userUUID) return;
    }
  }
  versionSidOwnerMem.set(key, userUUID);
  if (versionSidOwnerMem.size > VERSION_SID_MEM_MAX) {
    const oldest = versionSidOwnerMem.keys().next().value;
    if (oldest !== undefined) {
      versionSidOwnerMem.delete(oldest);
      versionSidWriteAt.delete(oldest); // Task 621 audit (run-16 F3): the sibling write-stamp map dies with the entry — the r22-class leak
    }
  }
  const now = Date.now();
  const last = versionSidWriteAt.get(key) || 0;
  if (now - last < HINT_WRITE_THROTTLE_MS) return;
  versionSidWriteAt.set(key, now);
  initialize()
    .then((ok) => (ok ? runQuery(
      // Task 253 run-2: owner-conditional upsert — an owner once recorded is
      // never replaced. Same-owner writes refresh updated_at; a foreign claim's
      // conflict arm matches the WHERE and writes nothing (the memory map, now
      // durable-consult-backed, is the only path that could have accepted it).
      `INSERT INTO version_sids (sid, user_uuid, updated_at) VALUES ($1, $2, $3)
       ON CONFLICT (sid) DO UPDATE SET updated_at = EXCLUDED.updated_at
       WHERE version_sids.user_uuid = EXCLUDED.user_uuid`,
      [key.slice(0, 64), userUUID, now]
    ) : null))
    .catch(() => {}); // best-effort by design — memory copy still answers
}
async function getVersionSidOwner(sid) {
  const key = String(sid || '').trim();
  if (!key) return null;
  const mem = versionSidOwnerMem.get(key);
  if (mem) return mem;
  if (!enabled() || !(await initialize().catch(() => false))) return null;
  try {
    const row = await getQuery('SELECT user_uuid FROM version_sids WHERE sid = $1', [key.slice(0, 64)]);
    const uuid = row && row.user_uuid ? String(row.user_uuid) : null;
    if (uuid && isUuid(uuid)) { versionSidOwnerMem.set(key, uuid); return uuid; }
  } catch { /* memory miss stands */ }
  return null;
}

// Task 321 (security audit run-1, confirmed-high bridge-local-versions-foreign-
// sid-verified-store-write): SYNC owner-map read for the account-save bridge
// hot path — the memory mirror is eager-loaded at boot (loadVersionSidOwners)
// and maintained by every noteVersionSidOwner call, so a foreign owner observed
// here is authoritative enough to refuse the bridge write without an await.
// The async durable consult (getVersionSidOwner) remains the authoritative path
// for the guarded doors.
function isVersionSidForeignOwned(sid, userUUID) {
  const key = String(sid || '').trim();
  if (!key || !isUuid(userUUID)) return false;
  const owner = versionSidOwnerMem.get(key);
  return !!owner && owner !== userUUID;
}
// Boot-time eager load — the whole table is tiny (one row per version sid
// ever bridged); a restart re-arms the s-form rehydration with zero queries
// on the hot path.
async function loadVersionSidOwners() {
  if (!enabled() || !(await initialize().catch(() => false))) return 0;
  try {
    const result = await runQuery('SELECT sid, user_uuid FROM version_sids LIMIT 50000');
    for (const row of result.rows || []) {
      if (row.sid && row.user_uuid && isUuid(String(row.user_uuid))) {
        // Task 621 audit (run-16 F14): the eager boot load used to bypass the
        // noteVersionSidOwner cap — a 50k-row table armed a 50k-entry map.
        if (versionSidOwnerMem.size >= VERSION_SID_MEM_MAX) break;
        versionSidOwnerMem.set(String(row.sid), String(row.user_uuid));
      }
    }
    versionSidsEagerLoaded = true; // Task 253 run-2: claims may trust memory misses again
    return versionSidOwnerMem.size;
  } catch { versionSidsEagerLoaded = false; return 0; }
}

// ── r24 STORAGE FOOTPRINT (user order: "check why the database is consuming
// a lot of space while I'm the only one user … make it use extremely less
// storage") ─────────────────────────────────────────────────────────────────
// The NEEDS-VALIDATION console SQL (`SELECT page_count*page_size …`) surfaced
// as a one-glance API readout. page_count/page_size/freelist_count answer the
// "why is it big" question directly: freelist_count is the RECLAIMABLE part —
// SQLite never shrinks the file on DELETE until a vacuum reclaims those pages,
// so a churn-heavy table (stream_cache inserts/expiries) leaves the file at its
// high-water mark even when the live data is tiny. Rows are counted per table
// so the operator sees WHO owns the bytes.
const DB_TABLES = ['user_configs', 'trusted_uuids', 'users', 'uploads', 'upload_chunks', 'install_hints', 'version_sids', 'activity_events'];

async function dbStats() {
  if (!(await initialize())) return null;
  const out = { bytes: null, pageSize: null, pages: null, freePages: null, freeBytes: null, tables: {}, uploadsBytes: null, streamCacheRows: null };
  try {
    const page = await getQuery('SELECT page_count*page_size AS bytes, page_count AS pages, page_size AS psz, freelist_count AS freePages FROM pragma_page_count(), pragma_page_size(), pragma_freelist_count()');
    if (page) {
      out.bytes = Number(page.bytes) || 0;
      out.pages = Number(page.pages) || 0;
      out.pageSize = Number(page.psz) || 0;
      out.freePages = Number(page.freePages) || 0;
      out.freeBytes = out.freePages * out.pageSize;
    }
  } catch { /* pragma table-functions unavailable on this driver */ }
  for (const t of DB_TABLES) {
    try {
      const row = await getQuery(`SELECT COUNT(*)::int AS count FROM ${t}`);
      out.tables[t] = row ? Number(row.count) : null;
    } catch { out.tables[t] = null; }
  }
  try {
    const row = await getQuery('SELECT COUNT(*)::int AS count FROM stream_cache');
    out.streamCacheRows = row ? Number(row.count) : null;
  } catch { /* table may not exist yet */ }
  try {
    const u = await getQuery('SELECT COALESCE(SUM(bytes),0) AS total FROM uploads');
    out.uploadsBytes = Number(u?.total) || 0;
  } catch { /* ignore */ }
  return out;
}

// Reclaim free pages so the FILE (what the Turso plan bills) tracks the LIVE
// data instead of the historical high-water mark. Sequence:
//   1. `PRAGMA auto_vacuum = INCREMENTAL` — arms incremental mode. On a
//      non-empty DB created without it, the pragma is accepted but only takes
//      effect after the VACUUM in step 2 rebuilds the file (documented SQLite
//      behavior), so the pair is idempotent and safe to run every boot.
//   2. `VACUUM` — full rebuild. Cheap on a small DB; this is the one-time
//      reclamation. libSQL supports VACUUM.
//   3. `PRAGMA incremental_vacuum` — hands back free-list pages incrementally
//      (cheap, runs after retention sweeps rather than a daily full rebuild).
//   4. `PRAGMA wal_checkpoint(TRUNCATE)` — keeps the write-ahead log from
//      lingering at its largest size.
// EVERY step is best-effort: any error (driver without that pragma, network
// blip, read-only moment) is logged once and swallowed — storage hygiene can
// never break boot or a request.
let lastVacuumNote = '';
let platformVacuumDenied = false;
// run-8 security-audit fix (confirmed low lastvacuumnote-unredacted-two-sinks):
// driver error text captured here reached TWO unauthenticated sinks — the
// maintenance route's response note (index.js:5047, Origin-forging callers)
// and /debug/userstore's storageStatus rest-spread passthrough (index.js:3957)
// — while the repo's own r19-F15 doctrine redacts this exact class
// ("libsql connect errors with the DB endpoint host") at /debug/userstore
// lastError and /debug/streamcache stats.lastError. Scrub at the SOURCE so
// every present and future consumer inherits the redaction: strip URLs,
// host-like tokens and emails from the message before it is stored. The
// designed steady-state verdict ("SQL_PARSE_ERROR: SQL not allowed
// statement") contains none of those shapes and passes through unchanged,
// keeping the dashboard's honest Turso note intact.
function scrubInfraText(msg) {
  return String(msg || '')
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s'"`,;)\]}]+/gi, '<redacted-url>')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<redacted-email>')
    .replace(/\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|net|org|io|dev|app|io|sh|xyz|turso\.io)\b/gi, '<redacted-host>')
    .slice(0, 200);
}
async function storageMaintenance({ full = false } = {}) {
  if (!state.pool) {
    if (!(await initialize().catch(() => false))) return { ok: false, reason: 'store unavailable' };
  }
  const steps = [];
  try { await runQuery('PRAGMA auto_vacuum = INCREMENTAL'); steps.push('auto_vacuum=ok'); }
  catch (e) { steps.push('auto_vacuum=skip'); lastVacuumNote = scrubInfraText(e?.message || e).slice(0, 120); }
  // Adaptive rebuild: a full VACUUM at boot, AND in the 30-min sweeps WHENEVER
  // waste exceeds 10% of the file (measured prod case: 93MB free of 119MB).
  // incremental_vacuum is a NO-OP until a rebuild arms auto_vacuum, so the
  // adaptive VACUUM is what makes reclamation actually happen regardless of
  // arming state; it only runs when there is real waste to reclaim.
  const readPages = async () => {
    try {
      const row = await getQuery('SELECT page_count*page_size AS bytes, freelist_count*page_size AS free FROM pragma_page_count(), pragma_page_size(), pragma_freelist_count()');
      return row ? { bytes: Number(row.bytes) || 0, free: Number(row.free) || 0 } : null;
    } catch { return null; }
  };
  let pages = await readPages();
  const wasteRatio = pages && pages.bytes > 0 ? pages.free / pages.bytes : 0;
  const wantFull = full || wasteRatio > 0.10;
  // r24 PROD MEASUREMENT: Turso REJECTS VACUUM over the wire —
  // "SQL_PARSE_ERROR: SQL not allowed statement" (recorded in
  // lastVacuumNote, visible on /debug/userstore). Once that error is seen,
  // remember it: platform-denied vacuums never retry (the sweeps stay cheap
  // and the logs stay clean). Freed pages still get REUSED by new writes
  // (SQLite allocates from the freelist first), so the file stops growing at
  // its high-water mark; the actual one-time shrink is a Turso-console
  // VACUUM (or DB recreate) — the owner-facing amount is the freeBytes
  // already shown in /api/status's db block.
  if (platformVacuumDenied) {
    steps.push('vacuum=platform-denied');
  } else if (wantFull) {
    // r24: ONE warm retry — a first VACUUM over a large file can hit a
    // driver/server statement window; a retry on the warmed connection has
    // measured through locally. lastVacuumNote records WHY when both skip.
    for (let attempt = 0; attempt < 2; attempt++) {
      const t0 = Date.now();
      try { await runQuery('VACUUM'); steps.push(`vacuum=${Date.now() - t0}ms${attempt ? '(retry)' : ''}`); break; }
      catch (e) {
        lastVacuumNote = scrubInfraText(e?.message || e).slice(0, 200);
        if (/not allowed/i.test(lastVacuumNote)) platformVacuumDenied = true;
        if (attempt === 1) steps.push('vacuum=skip');
      }
    }
  } else {
    steps.push(`vacuum=deferred(waste ${(wasteRatio * 100).toFixed(1)}%)`);
  }
  // Effect-aware drain (works once auto_vacuum is armed): each incremental
  // pass must SHRINK page_count — stop the moment it stops shrinking, capped
  // at 40 passes of 4096 pages so a stuck pragma can never loop forever.
  try {
    let drained = 0;
    for (let i = 0; i < 40; i++) {
      const before = await readPages();
      if (!before || before.free <= 4096) break;
      await runQuery('PRAGMA incremental_vacuum(4096)');
      const after = await readPages();
      if (!after || after.bytes >= before.bytes) break;
      drained += before.bytes - after.bytes;
    }
    if (drained > 0) steps.push(`drained=${(drained / 1024 / 1024).toFixed(1)}MB`);
  } catch (e) { steps.push('drain=skip'); lastVacuumNote = scrubInfraText(e?.message || e).slice(0, 120); }
  try { await runQuery('PRAGMA wal_checkpoint(TRUNCATE)'); steps.push('wal=ok'); }
  catch (e) { steps.push('wal=skip'); lastVacuumNote = scrubInfraText(e?.message || e).slice(0, 120); }
  pages = await readPages();
  return { ok: true, steps: steps.join(' '), bytes: pages?.bytes ?? null, free: pages?.free ?? null };
}

// r24: READ-ONLY storage status for health/debug — never triggers a vacuum
// (a debug route must not become a vacuum lever).
async function storageStatus() {
  try {
    const row = await getQuery('SELECT page_count*page_size AS bytes, freelist_count*page_size AS free FROM pragma_page_count(), pragma_page_size(), pragma_freelist_count()');
    return { bytes: row ? Number(row.bytes) || 0 : null, free: row ? Number(row.free) || 0 : null, lastVacuumNote: lastVacuumNote || null };
  } catch { return { bytes: null, free: null, lastVacuumNote: lastVacuumNote || null }; }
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
    schema: 'v2',
  };
  const t0 = Date.now();
  try {
    const ping = await runQuery('SELECT 1');
    info.connected = !!ping;
    info.connectMs = Date.now() - t0;
    // Task 621: the connection-recycle watchdog's own stats (last query
    // latency, consecutive-slow count, recycles) — makes the degradation
    // class visible per pool instead of guessed from endpoint timing.
    info.poolStats = (typeof state.pool?.stats === 'function') ? state.pool.stats() : null;
    info.credCacheSize = credCache.size; // operational count only — never keys or entries
    const users = await getQuery('SELECT COUNT(*)::int AS count FROM user_configs');
    info.users = users ? users.count : null;
    const trusted = await getQuery('SELECT COUNT(*)::int AS count FROM trusted_uuids');
    info.trusted = trusted ? trusted.count : null;
    // Task 211: compact accounts table + key presence (never the value).
    const accounts = await getQuery('SELECT COUNT(*)::int AS count FROM users');
    info.accounts = accounts ? accounts.count : null;
    // Task 285 r7: split-brain visibility — how many compact rows already
    // have their canonical v2 mirror (the counts the r7 deploy's prod probe
    // reads; uuids/values never leave this endpoint).
    try {
      const shared = await getQuery(
        'SELECT COUNT(*)::int AS count FROM users u WHERE EXISTS (SELECT 1 FROM user_configs v WHERE v.user_uuid = u.uuid)'
      );
      info.accountsMirrored = shared ? shared.count : null;
    } catch { info.accountsMirrored = null; }
    info.secretKey = !!aesKey();
    info.lastError = null;
    // r24: storage-hygiene diagnostics — READ-ONLY (bytes/free + why a vacuum
    // was last skipped). Never triggers maintenance from a debug route.
    info.storageStatus = await storageStatus();
  } catch (error) {
    info.lastError = String(error?.message || error).slice(0, 200);
  }
  return info;
}

// ── Task 322: ONE-SHOT DATABASE FRESH START (env-gated) ────────────────────
// User order: "Reset database to fresh start. Make sure extremely less
// storage usages without getting latency, slow and any errors."
//
// Contract:
//   • ARMED only by DB_FRESH_START (Render env — owner-controlled, never a
//     route: an unauthenticated reset lever would be a critical vuln).
//   • ONE-SHOT: the wipe runs exactly once per DISTINCT env value — the
//     value is recorded in _fresh_start_markers and compared on every boot.
//     A flapping deploy (Render restarts, scale events) with the env still
//     set can never eat newly created accounts/configs; the owner re-arms
//     by changing the value (e.g. "1" → "2").
//   • WIPES every application table: uploads + upload_chunks (BLOBs — the
//     measured bulk), stream_cache, activity_events, install_hints,
//     version_sids, monitor_state, trusted_uuids, users, user_configs.
//     stream_cache/monitor_state belong to sibling stores' pools but the SAME
//     database — a DELETE from this pool reaches them. Tables themselves are
//     KEPT (schema intact — no re-create churn); a not-yet-created table just
//     reports "skip" per-table.
//   • Runs BEFORE any other boot work (call site: index.js boot chain, the
//     first awaited store call) so retention sweeps and the boot VACUUM
//     immediately see an empty DB and the boot rebuild reclaims the wiped
//     pages into the freelist in the same pass.
//   • Free-page reclamation stays with the existing storageMaintenance boot
//     step (Turso denies wire VACUUM — the FILE shrink remains a console
//     action; this wipe minimizes LIVE data and stops quota growth, which
//     is what the storage budgets below then hold in place).
// Returns a report {armed, alreadyDone, wiped:{table:count}} for the boot log.
const FRESH_START_TABLES = [
  'upload_chunks', 'uploads', 'activity_events', 'install_hints',
  'version_sids', 'trusted_uuids', 'users', 'user_configs',
  // sibling-store tables on the SAME database (see block comment)
  'stream_cache', 'monitor_state',
];
async function freshStartWipe() {
  const armed = String(process.env.DB_FRESH_START || '').trim();
  if (!armed || armed === '0' || armed === 'false') return { armed: false };
  if (!(await initialize())) return { armed: true, error: state.lastError || 'store unavailable' };
  // Marker table (tiny, self-managed). created via CREATE TABLE IF NOT EXISTS
  // so a fresh database carries it from the first boot.
  try { await runQuery(`CREATE TABLE IF NOT EXISTS _fresh_start_markers (
      k TEXT PRIMARY KEY,
      at TEXT NOT NULL DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now'))
    )`); } catch (e) { return { armed: true, error: String(e?.message || e).slice(0, 120) }; }
  const seen = await getQuery('SELECT at FROM _fresh_start_markers WHERE k = ?', [armed]);
  if (seen) return { armed: true, alreadyDone: true, at: String(seen.at) };
  const wiped = {};
  for (const t of FRESH_START_TABLES) {
    try {
      const r = await runQuery(`DELETE FROM ${t}`);
      wiped[t] = r?.rowCount ?? 0;
    } catch (e) {
      wiped[t] = `skip: ${String(e?.message || e).slice(0, 60)}`;
    }
  }
  try { await runQuery('DELETE FROM _fresh_start_markers'); } catch { /* keep only the current marker below */ }
  try { await runQuery('INSERT INTO _fresh_start_markers (k) VALUES (?)', [armed]); } catch { }
  // Task 621 audit (run-16 F4): the wipe deleted every durable row but left ALL
  // in-memory caches armed — a cached login kept authenticating against rows
  // that no longer exist for up to the cache TTLs, violating the store's own
  // "a stale credential never outlives a write" law. Full hygiene:
  configCache.clear();
  credCache.clear();
  negCache.clear();
  inflight.clear();
  authCache.clear();
  versionSidOwnerMem.clear();
  versionSidWriteAt.clear();
  return { armed: true, alreadyDone: false, wiped };
}

// ── Task 434: INACTIVITY PRUNE — auto-delete inactive user configurations ──
// Owner order: "Create a automatically delete inactive user configurations
// uuid credentials with their config versions and their all configurations
// files and everything from the database that is saved, but don't delete if
// users uuid is active but their config version is not active for more than
// 30 days, only delete config versions together with their main uuid if
// their main uuid is inactive for more than 30 days."
//
// SEMANTICS (exactly the owner's rule):
//   • Activity is measured at the ACCOUNT (uuid) level, never per version.
//     An account active within the horizon keeps EVERYTHING — including
//     config versions untouched far longer than the horizon.
//   • An account whose freshest durable activity anchor is OLDER than the
//     horizon is deleted together with its credentials (both account
//     tables), every config version it ever bridged (version_sids rows +
//     their sync-store snapshots + the account's own store entry) and every
//     per-account row (trusted_uuids, install_hints, activity_events) — the
//     same ritual as the Danger-Zone delete route, then the freed pages are
//     handed back with a full VACUUM (the "free up the spaces" clause).
//   • PRUNE_INTERVAL (SECONDS, default 86400 = 1 day) — how often the check
//     runs. PRUNE_INTERVAL=0 disables the loop entirely (the kill switch).
//     Values below 60 are floored to 60 so a typo can never make this a hot
//     loop against the store.
//   • PRUNE_MAX_DAYS (DAYS, default 30) — the inactivity horizon. Floored at
//     1; garbage falls back to the 30-day default (0 as "prune everything"
//     is refused by design).
//
// ACTIVITY ANCHORS (durable, per uuid — the FRESHEST of any wins):
//   install_hints.last_seen   — every manifest/streams fetch an install makes
//   user_configs.updated_at   — every configure-page save / login mirror
//   users.created_at          — account birth (a brand-new account can never
//                               be pruned before it could even go inactive)
//   version_sids.updated_at   — version bridge/activation writes
//   activity_events.t         — dashboard "Recent changes" pushes
//   trusted_uuids.trusted_at  — device-trust gestures
// A missing anchor NEVER reads as old: an account whose dates cannot be
// established is kept (delete only what can be PROVEN stale).

const PRUNE_LOG = '[Prune]';
const PRUNE_BATCH_CAP = 500;   // per-run ceiling — a bug can never nuke the whole table in one pass

function pruneIntervalSeconds() {
  const raw = String(process.env.PRUNE_INTERVAL ?? '').trim();
  if (raw === '') return 86400;                    // spec default: check every 1 day
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 86400;  // garbage → default (never silently disabled)
  if (n === 0) return 0;                           // the kill switch
  return Math.max(60, Math.round(n));              // floor: no hot loop
}

function pruneMaxDays() {
  const raw = String(process.env.PRUNE_MAX_DAYS ?? '').trim();
  if (raw === '') return 30;                       // spec default: 30 days
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 30;    // garbage / 0 → default
  return Math.max(1, Math.round(n));
}

// Timestamp cells arrive in two shapes: SQLite STRFTIME text
// ('YYYY-MM-DD HH:MM:SS', UTC, from the created_at/updated_at/trusted_at
// defaults and sqlPool.nowStr()) and integer epoch-ms (last_seen / t /
// version_sids.updated_at). Returns 0 for anything it cannot date — 0 never
// wins a MAX() and never reads as "stale".
const PRUNE_UTC_TEXT_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/;
function pruneEpochOf(cell) {
  if (cell == null) return 0;
  if (typeof cell === 'number' && Number.isFinite(cell)) return cell;
  if (typeof cell === 'bigint') return Number(cell);
  if (typeof cell !== 'string') return 0;
  const s = cell.trim();
  if (!s) return 0;
  if (/^\d{12,}$/.test(s)) { const n = Number(s); return Number.isFinite(n) ? n : 0; } // epoch-ms as text
  if (PRUNE_UTC_TEXT_RE.test(s)) {
    const t = Date.parse(s.replace(' ', 'T') + (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s) ? '' : 'Z'));
    if (Number.isFinite(t)) return t;
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : 0;
}

let pruneRunning = false;
async function pruneInactiveUsers({ now = Date.now() } = {}) {
  if (pruneRunning) return { skipped: 'already-running' };
  if (!enabled()) return { skipped: 'store-disabled' };
  if (!(await initialize().catch(() => false))) return { skipped: 'store-unavailable' };
  pruneRunning = true;
  const maxDays = pruneMaxDays();
  const cutoff = now - maxDays * 24 * 60 * 60 * 1000;
  const out = { candidates: 0, pruned: 0, kept: 0, victims: [] };
  try {
    // ONE pass per table (never per-uuid queries): the freshest anchor is
    // merged in JS. All six reads are best-effort — a missing table predates
    // a migration and simply contributes no anchors.
    const reads = await Promise.all([
      getQueryAll('SELECT user_uuid, updated_at FROM user_configs', []).catch(() => []),
      getQueryAll('SELECT uuid, created_at FROM users', []).catch(() => []),
      getQueryAll('SELECT user_uuid, MAX(last_seen) AS m FROM install_hints GROUP BY user_uuid', []).catch(() => []),
      getQueryAll('SELECT user_uuid, MAX(updated_at) AS m FROM version_sids GROUP BY user_uuid', []).catch(() => []),
      getQueryAll("SELECT uuid, MAX(t) AS m FROM activity_events WHERE uuid != '' GROUP BY uuid", []).catch(() => []),
      getQueryAll('SELECT user_uuid, MAX(trusted_at) AS m FROM trusted_uuids GROUP BY user_uuid', []).catch(() => []),
    ]);
    const anchors = new Map();
    const bump = (uuid, cell) => {
      const k = String(uuid || '');
      if (!k) return;
      const t = pruneEpochOf(cell);
      if (!t) return;                       // un-datable → contributes nothing
      const cur = anchors.get(k) || 0;
      if (t > cur) anchors.set(k, t);
    };
    for (const r of reads[0]) bump(r.user_uuid, r.updated_at);
    for (const r of reads[1]) bump(r.uuid, r.created_at);
    for (const r of reads[2]) bump(r.user_uuid, r.m);
    for (const r of reads[3]) bump(r.user_uuid, r.m);
    for (const r of reads[4]) bump(r.uuid, r.m);
    for (const r of reads[5]) bump(r.user_uuid, r.m);
    // Candidates: any uuid that EXISTS in either account table.
    const seen = new Set();
    const candidates = [];
    for (const r of reads[0]) { const u = String(r.user_uuid || ''); if (isUuid(u) && !seen.has(u)) { seen.add(u); candidates.push(u); } }
    for (const r of reads[1]) { const u = String(r.uuid || ''); if (isUuid(u) && !seen.has(u)) { seen.add(u); candidates.push(u); } }
    out.candidates = candidates.length;
    for (const uuid of candidates) {
      if (out.pruned >= PRUNE_BATCH_CAP) { out.batchCapped = true; break; }
      const last = anchors.get(uuid) || 0;
      // No anchor at all (or a fresh one): KEEP. Only deletable when the
      // freshest anchor is PROVEN older than the horizon.
      if (!last || last >= cutoff) { out.kept++; continue; }
      // ── victim: the EXACT Danger-Zone deletion ritual ──
      try {
        const sidsToPurge = [sidForUuid(uuid)];
        try {
          // Enumerate the embedded config versions BEFORE the rows die (the
          // route's step) — the durable owner map below still covers every
          // sid this account ever bridged if this read fails.
          const cfg = await getUserConfig(uuid);
          if (cfg && Array.isArray(cfg.local_versions)) {
            for (const v of cfg.local_versions) {
              const sid = require('./configSync.cjs').normaliseSid(v && v.id);
              if (sid && !sidsToPurge.includes(sid)) sidsToPurge.push(sid);
            }
          }
        } catch { /* owner-map enumeration still runs */ }
        try {
          for (const sid of await listVersionSidsForOwner(uuid)) {
            if (!sidsToPurge.includes(sid)) sidsToPurge.push(sid);
          }
        } catch { /* the embedded enumeration above still covers the final config */ }
        await deleteUserByUuid(uuid);
        for (const sid of sidsToPurge) require('./configSync.cjs').deleteConfig(sid);
        const daysIdle = Math.round((now - last) / 86400000);
        out.pruned++;
        out.victims.push({ uuid, daysIdle, sids: sidsToPurge.length });
        console.log(`${PRUNE_LOG} deleted inactive account ${uuid} (idle ${daysIdle}d > ${maxDays}d; ${sidsToPurge.length} sync-store sid(s) purged)`);
      } catch (e) {
        console.log(`${PRUNE_LOG} delete FAILED for ${uuid}: ${String(e && e.message || e).slice(0, 140)}`);
      }
    }
    // Orphan sweep: version_sids rows whose owner no longer exists in either
    // account table (left by an earlier partial run) and are older than the
    // horizon — their snapshots died with the account; the map rows are dead
    // weight. Never touches a live account's rows.
    try {
      const orph = await runQuery(
        `DELETE FROM version_sids WHERE updated_at < ?
         AND user_uuid NOT IN (SELECT user_uuid FROM user_configs)
         AND user_uuid NOT IN (SELECT uuid FROM users)`,
        [cutoff]);
      const n = Number(orph?.rowCount ?? orph?.changes ?? 0);
      if (n > 0) { out.orphanSids = n; console.log(`${PRUNE_LOG} orphaned version-sid rows removed: ${n}`); }
    } catch { /* best-effort */ }
    // Space reclaim (owner: "free up the spaces that it took automatically
    // after uuid credentials permanently deleted"): DELETE only moves pages
    // to the freelist — storageMaintenance's full VACUUM rebuild hands them
    // back to the file. Only runs on real deletions; a no-op pass must never
    // rebuild the file hourly.
    if (out.pruned > 0) {
      try { const r = await storageMaintenance({ full: true }); if (r && r.ok) out.vacuum = r.steps; } catch { /* hygiene never fatal */ }
    }
  } finally {
    pruneRunning = false;
  }
  return out;
}

// The scheduler: one boot pass (delayed past the fresh-start/retention/vacuum
// boot chain — fresh-start MUST precede every other store touch) and then
// every PRUNE_INTERVAL seconds. The interval timer is unref'd so the loop can
// never hold the process open. Idempotent: calling it twice arms nothing new.
let pruneLoopStarted = false;
function startPruneLoop({ log = console.log, bootDelayMs = 90 * 1000 } = {}) {
  if (pruneLoopStarted) return;
  pruneLoopStarted = true;
  const secs = pruneIntervalSeconds();
  const maxDays = pruneMaxDays();
  if (secs <= 0) { log(`${PRUNE_LOG} disabled (PRUNE_INTERVAL=0)`); return; }
  const run = () => pruneInactiveUsers().then((r) => {
    if (r && r.skipped) log(`${PRUNE_LOG} pass skipped: ${r.skipped}`);
    else if (r && (r.pruned > 0 || r.orphanSids > 0)) log(`${PRUNE_LOG} pass: ${r.pruned} account(s) deleted, ${r.kept} kept (of ${r.candidates})${r.orphanSids ? `, ${r.orphanSids} orphan sid row(s)` : ''}${r.vacuum ? `; vacuum: ${r.vacuum}` : ''}`);
  }).catch((e) => log(`${PRUNE_LOG} pass FAILED: ${String(e && e.message || e).slice(0, 140)}`));
  setTimeout(run, Math.max(0, bootDelayMs)).unref();
  setInterval(run, secs * 1000).unref();
  log(`${PRUNE_LOG} armed — checks every ${secs}s, inactivity horizon ${maxDays}d (PRUNE_INTERVAL / PRUNE_MAX_DAYS)`);
}

module.exports = {
  initialize, enabled, health,
  encodeConfigBlob, decodeConfigBlob, MAX_DURABLE_CONFIG_BYTES,
  hashPassword, verifyPasswordHash, isLegacyHash, generateUserUUID,
  verifyUserGetConfigAndHash, verifyUserAndGetConfig, rehashDowngradeAsync,
  // Task 621: the verified-login cache (repeat logins answer with zero store queries)
  credCacheGet, credCacheRemember, credCacheDel, getUserConfigUpdatedAt,
  saveUserConfig, getUserConfig, getUser, verifyPassword, verifyPasswordGetHash,
  trustUUID, isUUIDTrusted, untrustUUID, deleteUserByUuid,
  // Task 434: inactivity prune (PRUNE_INTERVAL / PRUNE_MAX_DAYS)
  pruneInactiveUsers, startPruneLoop, pruneIntervalSeconds, pruneMaxDays,
  // Task 404: addon auth mode (account protection)
  retireAddonProtection,
  sidForUuid, isUuid, rehydrateIntoSyncStore, listAccountUuids, warmPing,
  saveUpload, getUpload, cleanupOldUploads, uploadsDayBytes,
  // Task 232: install hints
  noteInstallHit, getInstallHints, HINT_MAIN,
  // Task 241: manifest-gesture hints (the ADD/re-install signal)
  noteManifestHit, getManifestHints,
  // Task 243: durable version-sid ownership (s-form rehydration)
  noteVersionSidOwner, getVersionSidOwner, isVersionSidForeignOwned, loadVersionSidOwners, listVersionSidsForOwner,
  // r26: activity ledger — Recent changes cross-device sync + the addon's
  // own provider events (stream-count shifts, health flips)
  activityAppend, activityAppendGlobal, activityFeed,
  // Task 211: compact accounts
  encryptText, decryptText, aesKey, createUserAccount, authenticateUserAccount,
  canonicalAccountConfig,
  // Task 285 r12: safe credential reset (forgot-password primitive)
  resetAccountPassword,
  // Task 285 r13: security email (optional signup field + reset factor)
  normalizeSecurityEmail, getSecurityEmail, verifySecurityEmail,
  // Task 285 r14: account-settings security-email write/clear
  setSecurityEmail,
  // Task 516: the Stream Badge gist-token remember (server-side salted hash, never plaintext)
  gistTokenSave, gistTokenStatus, gistTokenForget,
  decodeBadgePack, badgePackSave,
  // r24: storage footprint (one-glance DB size) + free-page reclamation
  dbStats, storageMaintenance, storageStatus, purgeProbeUploads,
  // Task 322: one-shot env-gated database reset (fresh start)
  freshStartWipe,
  REHYDRATE_BUDGET_MS,
};
