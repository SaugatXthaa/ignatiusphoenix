// src/utils/sqlPool.cjs — Task 274: TURSO-ONLY SQL DRIVER (Neon removed)
//
// History: Task 273 made this a dual-mode seam (Neon Postgres | Turso libSQL)
// for the cutover. Task 274 (user order: "No need for neon remove it
// completely. Remove old values.") strips the Postgres path entirely —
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
//   • Anything else (postgres:// — Neon removed, file:, https scaffold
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
async function createStorePool(opts = {}) {
  const url = String(process.env.DATABASE_URL || '');
  const dialect = dialectOf(url);
  if (!dialect || !driverAvailable(dialect)) return { driver: null, pool: null };

  const { url: cleanUrl } = stripAuthFromUrl(url);
  const authToken = resolveAuthToken(url);
  // file: databases are local — no token. Remote libsql:// without a token
  // can only 401 — stay disabled (unchanged).
  if (!authToken && !/^file:\/\//i.test(cleanUrl)) return { driver: null, pool: null };
  const db = libsqlCreate(authToken ? { url: cleanUrl, authToken } : { url: cleanUrl });
  const pool = {
    driver: 'libsql',
    async query(sql, params = []) {
      const t = translateSql(sql, params);
      const res = await db.execute({ sql: t.sql, args: t.args });
      const rows = (res.rows || []).map(normalizeRow);
      // Parity contract: SELECT → rows returned; INSERT/UPDATE/DELETE →
      // rowsAffected (0-row SELECT and 0-affected DELETE both report 0).
      const rowCount = rows.length > 0 ? rows.length : (typeof res.rowsAffected === 'number' ? res.rowsAffected : 0);
      return { rows, rowCount, rowsAffected: res.rowsAffected ?? 0 };
    },
    on() { /* event shim — fail-open stores subscribe nothing */ },
  };
  return { driver: 'libsql', pool };
}

module.exports = {
  dialectOf, driverAvailable, resolveAuthToken, stripAuthFromUrl, translateSql,
  normalizeCell, normalizeRow, nowStr, createStorePool,
};
