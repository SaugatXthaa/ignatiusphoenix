// src/utils/sqlPool.cjs — Task 274: TURSO-ONLY SQL DRIVER
//
// History: Task 273 made this a dual-mode seam for the cutover. Task 274
// (user order: remove the legacy Postgres path completely, remove old
// values) strips the Postgres path entirely —
// postgres:// URLs are now REJECTED (store disabled), the pg dependency is
// gone, and both stores (userStore.cjs, streamCacheStore.cjs) speak libSQL
// through this seam only, keeping the query surface
// pool.query(sql, params) → { rows, rowCount }.
//
// DIALECT CONTRACT (measured, probe task273_turso_probe.mjs):
//   • libsql:// (libsql://|libsql+ws://) → @libsql/client wrapped in a
//     pool-like adapter:
//       - $n placeholders → ? with argument expansion/reordering (a reused
//         $2 yields two ?s and the argument twice; only sequential-or-reuse
//         forms exist in this codebase — no $-tokens ever appear inside SQL
//         string literals).
//       - Postgres-era casts/strips: `::int` removed (COUNT(*)::int).
//       - `GREATEST(` → `MAX(` (SQLite scalar 2-arg MAX, probe-verified).
//       - `now()` NEVER passes through: call-sites pass UTC 'YYYY-MM-DD
//         HH:MM:SS' parameters instead (sqlPool.nowStr()).
//       - BLOB cells come back as CROSS-REALM typed arrays — Buffer.isBuffer()
//         is FALSE for them (probe-measured) — so every returned cell is
//         normalized to a same-realm Buffer. Without this the v2 password
//         verifier would misclassify every hash as "legacy" and break logins.
//   • Anything else (postgres:// rejected outright, file:, https scaffold
//     values, absent) → disabled, same fail-soft as the pre-273
//     placeholder-URL rejection.
//
// AUTH TOKEN RESOLUTION: TURSO_AUTH_TOKEN || LIBSQL_AUTH_TOKEN || an
// `?authToken=` query parameter embedded in DATABASE_URL (parsed off before
// connect, so a single Render env var can carry url+token).
//
// Fail-soft discipline unchanged: a missing driver dependency or unknown URL
// disables the store (enabled() false) — endpoints degrade exactly as before.

// r13: file: URLs accepted TOO — a LOCAL SQLite file via the same @libsql
// client (file:/path/test.db). Prod keeps using libsql:// (token-required);
// file: exists so the FULL server+store stack can run real-SQL E2E batteries
// locally instead of stubbed seams (the r13 upsert bug class slipped through
// stubs twice — never again).
const DIALECT_LIBSQL_RE = /^(libsql(\+ws)?|file):\/\//i;

function dialectOf(url) {
  const u = String(url || '');
  if (DIALECT_LIBSQL_RE.test(u)) return 'libsql';
  return null;
}

function resolveAuthToken(rawUrl) {
  const env = process.env.TURSO_AUTH_TOKEN || process.env.LIBSQL_AUTH_TOKEN || '';
  if (String(env).trim()) return String(env).trim();
  try {
    const u = new URL(rawUrl);
    const t = u.searchParams.get('authToken');
    if (t) return t;
  } catch { /* not a parseable URL — no embedded token */ }
  return null;
}

// Strip the authToken query param so tokens never leak into endpointHost /
// health output (state.endpointHost is surfaced by /debug/userstore).
function stripAuthFromUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.searchParams.has('authToken')) {
      u.searchParams.delete('authToken');
      return { url: u.toString(), hadInlineToken: true };
    }
  } catch { /* keep original */ }
  return { url: rawUrl, hadInlineToken: false };
}

// ── SQL translation (libsql branch only) ────────────────────────────────────
function translateSql(sql, args) {
  let out = String(sql);
  const newArgs = [];
  if (/\$\d+/.test(out)) {
    out = out.replace(/\$(\d+)/g, (_, d) => {
      const v = args?.[Number(d) - 1];
      newArgs.push(v === undefined ? null : v);
      return '?';
    });
  } else {
    newArgs.push(...(args || []));
  }
  out = out.replace(/\s*::int\b/gi, '');          // COUNT(*)::int → COUNT(*)
  out = out.replace(/\bGREATEST\(/gi, 'MAX(');    // 2-arg scalar max (probe-verified)
  return { sql: out, args: newArgs };
}

// Cross-realm blob normalization (see module header). ArrayBuffer.isView works
// across realms (spec-internal-slot check); raw ArrayBuffers are detected by
// their byteLength number-ness without being views.
function normalizeCell(v) {
  if (v == null) return v;
  if (typeof v !== 'object') return v;
  if (Buffer.isBuffer(v)) return v;
  if (ArrayBuffer.isView(v)) return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  if (typeof v.byteLength === 'number') return Buffer.from(v); // raw cross-realm ArrayBuffer
  return v;
}

function normalizeRow(row) {
  const out = {};
  for (const k of Object.keys(row)) out[k] = normalizeCell(row[k]);
  return out;
}

// UTC 'YYYY-MM-DD HH:MM:SS' — byte-identical to what SQLite's
// CURRENT_TIMESTAMP default produces (probe-verified), so parameter-written
// timestamps and default-written timestamps compare cleanly in SQL.
function nowStr(date) {
  return (date instanceof Date ? date : new Date()).toISOString().slice(0, 19).replace('T', ' ');
}

// ── driver availability (single require point, synchronous for enabled()) ──
// Same degradation semantics as pre-273: a missing dependency disables the
// store instead of throwing.
let libsqlCreate = null;
try { ({ createClient: libsqlCreate } = require('@libsql/client')); } catch { /* libsql missing */ }

function driverAvailable(dialect) {
  return dialect === 'libsql' ? !!libsqlCreate : false;
}

// ── pool factory ────────────────────────────────────────────────────────
// opts: { max, connectionTimeoutMs, pgOptions } — accepted-and-ignored
// (single multiplexed libSQL connection; the knobs only ever tuned pg).
//
// ── Task 621: the connection-recycle watchdog (owner: "login gets stuck and
// hung for a long time") ─────────────────────────────────────────────────────
// MEASURED on live production (2026-11-25): the long-lived remote client
// DEGRADES under sustained traffic — /debug/userstore (a handful of count
// queries) answered 27.8s → 52.7s → 101.7s across one session while /health
// held 0.21s (the event loop is fine; the store socket is not), and POST
// /api/config/load walked 3.6s → 9.2s → 22.3s on identical requests. The
// client is created ONCE per process (the stores' initialize() single-flight),
// so once its socket rots every execute() queues behind the rot. This
// watchdog times every query and, when CONSECUTIVE_SLOW queries each breach
// SLOW_QUERY_MS inside the rate-cap window, rebuilds the underlying client
// once and swaps it atomically — the pool object call sites hold never changes
// identity, in-flight executes are untouched, and a fresh dial cannot fix a
// dead Turso (the recycle is capped at one per RECYCLE_MIN_INTERVAL_MS and
// every recycle logs its evidence line).
const SLOW_QUERY_MS = 5000;          // a single execute() at/above this = slow (historical Render RTT ≈ 0.5-2s)
const CONSECUTIVE_SLOW = 2;          // two slow queries back-to-back = the socket class, not one hiccup
const RECYCLE_MIN_INTERVAL_MS = 60000; // never recycles more often than this (a dead Turso cannot be fixed by redialling)
// Task 621 (audit run-16): per-query deadline. MEASURED class: a rotted socket
// leaves execute() HUNG (undici's ~300s default body timeout is the only bound)
// — a hung query never returns, so the slow-bookkeeping below never runs and
// the caller (a login) stays hung forever. The deadline rejects the CALLER at
// QUERY_DEADLINE_MS, counts as a slow verdict (feeding the recycle), and the
// underlying execute is fire-and-forget (its late result/error is absorbed —
// the store's withStoreRetry then maps 'timeout' to its one transparent retry).
const QUERY_DEADLINE_MS = 30000;
async function createStorePool(opts = {}) {
  const url = String(process.env.DATABASE_URL || '');
  const dialect = dialectOf(url);
  if (!dialect || !driverAvailable(dialect)) return { driver: null, pool: null };

  const { url: cleanUrl } = stripAuthFromUrl(url);
  const authToken = resolveAuthToken(url);
  // file: databases are local — no token. Remote libsql:// without a token
  // can only 401 — stay disabled (unchanged).
  if (!authToken && !/^file:\/\//i.test(cleanUrl)) return { driver: null, pool: null };
  const dialOpts = authToken ? { url: cleanUrl, authToken } : { url: cleanUrl };
  const isFileDb = /^file:/i.test(cleanUrl);
  let db = libsqlCreate(dialOpts);
  let lastQueryMs = null;
  let consecutiveSlow = 0;
  let recycling = false;
  let lastRecycleAt = 0;
  let recycleCount = 0;
  const pool = {
    driver: 'libsql',
    async query(sql, params = []) {
      const t = translateSql(sql, params);
      const t0 = Date.now();
      let res, timedOut = false;
      let rejectDeadline = () => {};
      const deadlineTimer = setTimeout(() => { timedOut = true; rejectDeadline(new Error(`libsql query deadline exceeded after ${QUERY_DEADLINE_MS}ms (socket rot class — the store re-dialled for future queries)`)); }, QUERY_DEADLINE_MS);
      if (typeof deadlineTimer.unref === 'function') deadlineTimer.unref(); // a pending deadline never holds the process open
      try {
        res = await Promise.race([
          db.execute({ sql: t.sql, args: t.args }),
          new Promise((_, rej) => { rejectDeadline = rej; }),
        ]);
      } catch (e) {
        clearTimeout(deadlineTimer);
        const dt = Date.now() - t0;
        // Audit F2: a HUNG-then-failed query must feed the watchdog too — the
        // old code only counted successful slow queries, so two 200s hangs that
        // then errored left the rotten client armed forever.
        lastQueryMs = dt;
        if (timedOut || dt >= SLOW_QUERY_MS) {
          consecutiveSlow += 1;
          if (!recycling && consecutiveSlow >= CONSECUTIVE_SLOW && Date.now() - lastRecycleAt > RECYCLE_MIN_INTERVAL_MS && !isFileDb) {
            recycling = true;
            try {
              db = libsqlCreate(dialOpts);
              recycleCount += 1;
              lastRecycleAt = Date.now();
              console.log(`[sql-pool] client recycled after ${consecutiveSlow} consecutive slow/failed queries (last ${dt}ms, ${String(t.sql).slice(0, 60)}) — fresh dial armed`);
              consecutiveSlow = 0;
            } finally {
              recycling = false;
            }
          }
        } else {
          consecutiveSlow = 0;
        }
        throw e;
      }
      clearTimeout(deadlineTimer);
      const dt = Date.now() - t0;
      lastQueryMs = dt;
      if (dt >= SLOW_QUERY_MS) {
        consecutiveSlow += 1;
        if (!recycling && consecutiveSlow >= CONSECUTIVE_SLOW && Date.now() - lastRecycleAt > RECYCLE_MIN_INTERVAL_MS && !isFileDb) {
          recycling = true;
          try {
            db = libsqlCreate(dialOpts);
            recycleCount += 1;
            lastRecycleAt = Date.now();
            console.log(`[sql-pool] client recycled after ${consecutiveSlow} consecutive slow queries (last ${dt}ms, ${String(t.sql).slice(0, 60)}) — fresh dial armed`);
            consecutiveSlow = 0;
          } finally {
            recycling = false;
          }
        }
      } else {
        consecutiveSlow = 0;
      }
      const rows = (res.rows || []).map(normalizeRow);
      // Parity contract: SELECT → rows returned; INSERT/UPDATE/DELETE →
      // rowsAffected (0-row SELECT and 0-affected DELETE both report 0).
      const rowCount = rows.length > 0 ? rows.length : (typeof res.rowsAffected === 'number' ? res.rowsAffected : 0);
      return { rows, rowCount, rowsAffected: res.rowsAffected ?? 0 };
    },
    // Task 621: read-only watchdog stats (surfaced by /debug/userstore) —
    // makes the degradation class VISIBLE on production instead of guessed.
    stats() {
      return {
        lastQueryMs,
        consecutiveSlow,
        recycleCount,
        lastRecycleAt: lastRecycleAt || null,
        slowQueryMs: SLOW_QUERY_MS,
      };
    },
    on() { /* event shim — fail-open stores subscribe nothing */ },
  };
  return { driver: 'libsql', pool };
}

module.exports = {
  dialectOf, driverAvailable, resolveAuthToken, stripAuthFromUrl, translateSql,
  normalizeCell, normalizeRow, nowStr, createStorePool,
};
