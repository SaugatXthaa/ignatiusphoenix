// src/utils/subRosterStore.cjs
//
// Task 649 — THE DURABLE SUBTITLE ROSTER TIER (Turso libSQL).
//
// THE PROBLEM IT FIXES (owner report, 2026-12-01: "fix the subtitles are not
// showing any single from our addon. Non of the keyless provider, api key
// provider and ai translation provider, dual subtitles, learn mode, any other
// are working in production"): the picker answer only ever lived in the
// PROCESS-LOCAL searchCache (subtitleProviders.js). Render's free tier spins
// the instance down after ~15min idle and the owner's every manual test starts
// a FRESH BOOT (uptime 0.00h measured on the failing rounds) — memory cache
// empty, the engine re-fans from zero under the boot sweep's CPU contention,
// and the answer lands at 8-14s+ (Task-635 measured 14.0-14.3s at the 8500ms
// ship deadline) — past every player's subtitle-query window, so the picker
// showed ZERO PhoeniX rows while PenguPlay/vidy (fast simple endpoints)
// answered inside it. The stream cards carried 48 real tracks (200-verified
// dual WebVTT measured) — the inventory was always there; the WINDOW was not.
//
// THE FIX: persist each RICH engine result (≥8 tracks, non-wave, Task-286
// richOk law) in Turso keyed by the engine's own content fingerprint (fp —
// it already namespaces title/type/s/e/langs/keys/host/namespace, Task-286).
// On a memory-cache miss with NO in-flight round (the fresh-boot picker open),
// one bounded SELECT answers the STALE roster INSTANTLY (≤1.5s race) while a
// background full re-fan upgrades the set through the normal wave → rich
// ladder (the caller is never awaited; the max-age=75 refetch + drain laws
// upgrade labels exactly as before). Subtitle FILES are content-stable and
// refs are self-describing — materialization resolves keys by syncId from the
// vault/store/env rungs at fetch time — so a hours-old roster still plays.
//
// LAWS (mirrors streamCacheStore.cjs exactly):
//  - FAIL-OPEN EVERYWHERE: any DB error → null / dropped write. The engine
//    must never notice this module exists.
//  - BOUNDED: one SELECT per lookup (≤1.5s race), one fire-and-forget UPSERT
//    per rich completion, 5s statement budget, row ceiling with oldest-first
//    cleanup, 30min cleanup cadence.
//  - EMPTY/FAILED RESULTS ARE NEVER PERSISTED (rosters <8 tracks stay
//    ephemeral — the Task-624 storm-empty law).
//  - HARD AGE: rows older than SUB_ROSTER_MAX_AGE_MS (default 72h) are
//    dropped on read and deleted by cleanup — a week-old roster must never
//    masquerade as fresh inventory.
//  - Env kill-switch: SUB_ROSTER_DB=0 disables everything (no pool).
//  - Shares DATABASE_URL with userStore/streamCacheStore but uses its OWN
//    small pool so cache traffic can never couple to account auth latency.

const zlib = require('zlib');
const { promisify } = require('util');
const gzipP = promisify(zlib.gzip);
const gunzipP = promisify(zlib.gunzip);
const sqlPool = require('./sqlPool.cjs');

const TABLE = 'subtitle_rosters';
const LOOKUP_BUDGET_MS = Math.max(0, parseInt(process.env.SUB_ROSTER_LOOKUP_MS, 10) || 1500);
const STMT_BUDGET_MS = 5000;
const HARD_AGE_MS = Math.max(60 * 1000, parseInt(process.env.SUB_ROSTER_MAX_AGE_MS, 10) || 72 * 60 * 60 * 1000);
const MAX_ROWS = Math.max(100, parseInt(process.env.SUB_ROSTER_MAX_ROWS, 10) || 1200);
const CLEANUP_EVERY_MS = 30 * 60 * 1000;

const state = {
  pool: null,
  initPromise: null,
  schemaReady: false,
  lastError: null,
  lookups: 0,
  hits: 0,
  staleServes: 0,
  writesQueued: 0,
  writesOk: 0,
  writesFailed: 0,
  lastWriteAt: 0,
  cleanups: 0,
  lastCleanupAt: 0,
};

const enabled = () => {
  if (String(process.env.SUB_ROSTER_DB || '') === '0') return false;
  return Boolean(process.env.DATABASE_URL);
};

function initPool() {
  if (state.initPromise) return state.initPromise;
  state.initPromise = (async () => {
    try {
      // Task 649: the REAL sqlPool API (the streamCacheStore shape) —
      // createStorePool resolves { pool }; the first draft's guessed
      // sqlPool.createPool was a live-caught ReferenceError class
      // ("sqlPool.createPool is not a function", writesFailed=3 on the
      // first deployed boot — caught by /debug/subroster within minutes).
      const { pool } = await sqlPool.createStorePool({ max: 3, connectionTimeoutMs: 5000 });
      if (!pool) throw new Error('sql driver unavailable');
      state.pool = pool;
      if (typeof pool.on === 'function') pool.on('error', () => { /* swallow — fail-open store */ });
      try {
        await state.pool.query(
          `CREATE TABLE IF NOT EXISTS ${TABLE} (
             fp TEXT PRIMARY KEY,
             ts INTEGER NOT NULL,
             ttl_ms INTEGER NOT NULL DEFAULT 0,
             blob BLOB
           )`,
          [],
          { timeoutMs: STMT_BUDGET_MS },
        );
        state.schemaReady = true;
      } catch (e) {
        // Pre-existing table or a read-only/limited credential: reads/writes
        // still attempt (fail-open); the error is surfaced via stats().
        state.lastError = String(e?.message || e).slice(0, 200);
        state.schemaReady = true; // do not retry CREATE on every lookup
      }
    } catch (e) {
      state.lastError = String(e?.message || e).slice(0, 200);
      state.pool = null;
      // transient-driver failure: let a later call retry the init (the
      // resolved-with-null promise would otherwise pin the tier dead until
      // restart — fail-open must not mean fail-forever).
      state.initPromise = null;
    }
  })();
  return state.initPromise;
}

// Rich roster → durable row. Fire-and-forget (the engine never awaits it).
async function putRoster(fp, tracks) {
  try {
    if (!enabled() || !Array.isArray(tracks) || tracks.length < 8) return;
    if (!fp || typeof fp !== 'string') return;
    state.writesQueued++;
    await initPool();
    if (!state.pool) { state.writesFailed++; return; }
    const blob = await gzipP(Buffer.from(JSON.stringify({ tracks }), 'utf8'));
    await state.pool.query(
      `INSERT INTO ${TABLE} (fp, ts, ttl_ms, blob) VALUES (?, ?, ?, ?)
       ON CONFLICT(fp) DO UPDATE SET ts = excluded.ts, ttl_ms = excluded.ttl_ms, blob = excluded.blob`,
      [fp, Date.now(), HARD_AGE_MS, blob],
      { timeoutMs: STMT_BUDGET_MS },
    );
    state.writesOk++;
    state.lastWriteAt = Date.now();
    maybeCleanup();
  } catch (e) {
    state.writesFailed++;
    state.lastError = String(e?.message || e).slice(0, 200);
  }
}

// Stale roster → instant serve. Resolves {tracks, ageMs} | null.
// Hard failures resolve null fast (fail-open); the CALLER additionally races
// a LOOKUP_BUDGET_MS bound so a Turso latency spike can never delay the
// picker answer (Task-611 coin-flip class: 200ms → 6s+ measured).
async function getRoster(fp) {
  try {
    if (!enabled() || !fp || typeof fp !== 'string') return null;
    state.lookups++;
    await initPool();
    if (!state.pool || !state.schemaReady) return null;
    const res = await state.pool.query(
      `SELECT ts, blob FROM ${TABLE} WHERE fp = ? LIMIT 1`,
      [fp],
      { timeoutMs: STMT_BUDGET_MS },
    );
    const row = res?.rows?.[0];
    if (!row || !row.blob) return null;
    const ageMs = Math.max(0, Date.now() - Number(row.ts || 0));
    if (ageMs > HARD_AGE_MS) return null; // dropped on read; cleanup deletes
    const plain = JSON.parse((await gunzipP(Buffer.from(row.blob))).toString('utf8'));
    if (!Array.isArray(plain?.tracks) || plain.tracks.length < 8) return null;
    state.hits++;
    if (ageMs > 60 * 1000) state.staleServes++;
    return { tracks: plain.tracks, ageMs };
  } catch (e) {
    state.lastError = String(e?.message || e).slice(0, 200);
    return null;
  }
}

async function cleanup() {
  try {
    if (!enabled()) return;
    await initPool();
    if (!state.pool) return;
    await state.pool.query(
      `DELETE FROM ${TABLE} WHERE ts + ttl_ms < ?`,
      [Date.now()],
      { timeoutMs: STMT_BUDGET_MS },
    );
    await state.pool.query(
      `DELETE FROM ${TABLE} WHERE fp IN (
         SELECT fp FROM ${TABLE} ORDER BY ts DESC LIMIT -1 OFFSET ?
       )`,
      [MAX_ROWS],
      { timeoutMs: STMT_BUDGET_MS },
    );
    state.cleanups++;
    state.lastCleanupAt = Date.now();
  } catch (e) {
    state.lastError = String(e?.message || e).slice(0, 200);
  }
}

let cleanupTimer = null;
function maybeCleanup() {
  if (cleanupTimer) return;
  cleanupTimer = setInterval(() => { cleanup().catch(() => {}); }, CLEANUP_EVERY_MS);
  if (cleanupTimer.unref) cleanupTimer.unref();
}

function stats() {
  return {
    enabled: enabled(),
    schemaReady: state.schemaReady,
    lookups: state.lookups,
    hits: state.hits,
    staleServes: state.staleServes,
    writesQueued: state.writesQueued,
    writesOk: state.writesOk,
    writesFailed: state.writesFailed,
    lastWriteAt: state.lastWriteAt,
    cleanups: state.cleanups,
    lastCleanupAt: state.lastCleanupAt,
    lastError: state.lastError,
    config: { hardAgeMs: HARD_AGE_MS, maxRows: MAX_ROWS, lookupBudgetMs: LOOKUP_BUDGET_MS },
  };
}

module.exports = { putRoster, getRoster, cleanup, stats, LOOKUP_BUDGET_MS };
