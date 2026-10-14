// src/utils/neonMigrate.cjs — Task 273: ONE-SHOT Neon → Turso data migration.
//
// User order: "Upgrade the database from neon to turso … Confirm everything is
// working, saving uuids and password, and syncing perfectly like it worked in
// neon." Existing accounts/uploads live on Neon; the operator can only change
// Render env vars (no DATABASE_URL is ever committed or pasted in chat), so
// the migration runs INSIDE the service at boot:
//
//   Conditions (ALL required, else this is a no-op):
//     • DATABASE_URL      is libsql://  (post-cutover Turso)
//     • NEON_MIGRATE_URL  is postgres://(the old Neon pooled string, copied
//                          from the Render env into a new env var)
//   Then, once ever (marker row `_schema_migrations.neon_to_turso_273`):
//     • copy user_configs, trusted_uuids, users, uploads, install_hints,
//       version_sids  → INSERT OR IGNORE (PK-preserving, idempotent on retry)
//     • transform pg shapes: TIMESTAMPTZ Date → UTC 'YYYY-MM-DD HH:MM:SS'
//       text, BYTEA Buffer → BLOB, BIGINT string → Number
//     • stream_cache is deliberately NOT copied: every row expires within
//       12h (ts + ttl_ms) and the background pipeline repopulates it —
//       moving megabytes of already-stale cache buys nothing.
//
// SAFETY:
//   • Marker is written ONLY after every table copy succeeded; any failure
//     leaves it unset so the next boot retries (INSERT OR IGNORE keeps the
//     partial work idempotent — never duplicates, never resurrects PKs).
//   • Fire-and-forget at boot: this function NEVER throws and is NOT awaited
//     before listen — a slow migration (large uploads) cannot delay or fail
//     the deploy. A login racing the upload-copy window simply fails-soft
//     once and succeeds on retry.
//   • Deleted accounts stay deleted: the one-shot marker means a later boot
//     never re-copies (no resurrection of rows deleted after cutover).

const sqlPool = require('./sqlPool.cjs');

const MARKER_KEY = 'neon_to_turso_273';

function log(msg) { try { console.log(`[neonMigrate] ${msg}`); } catch { /* ignore */ } }

function sqliteTs(v) {
  if (v == null) return sqlPool.nowStr();
  return sqlPool.pgDateToSqliteStr(v);
}

async function migrateFromNeonIfConfigured() {
  const out = { ran: false, skipped: null, summary: null };
  try {
    const targetUrl = String(process.env.DATABASE_URL || '');
    const sourceUrl = String(process.env.NEON_MIGRATE_URL || '');
    if (sqlPool.dialectOf(targetUrl) !== 'libsql') { out.skipped = 'DATABASE_URL is not libsql'; return out; }
    if (!/^postgres(ql)?:\/\//i.test(sourceUrl)) { out.skipped = 'NEON_MIGRATE_URL not set / not postgres'; return out; }

    let pgPoolClass = null;
    try { ({ Pool: pgPoolClass } = require('pg')); } catch { out.skipped = 'pg unavailable'; return out; }

    // Target pool (libsql) — independent of userStore's, with the same
    // token resolution (TURSO_AUTH_TOKEN / ?authToken=).
    const { pool } = await sqlPool.createStorePool({ max: 2 });
    if (!pool) { out.skipped = 'libsql pool unavailable (token?)'; return out; }

    // Marker check — one-shot semantics.
    await pool.query('CREATE TABLE IF NOT EXISTS _schema_migrations (key TEXT PRIMARY KEY, done_at TEXT NOT NULL)');
    const marker = await pool.query('SELECT key FROM _schema_migrations WHERE key = ?', [MARKER_KEY]);
    if (marker.rows.length) { out.skipped = 'already migrated'; return out; }

    // Source pool (Neon). Pooled hostname expected; same TLS posture the
    // app itself used on Neon. Bounded: one connection, statement timeout.
    const src = new pgPoolClass({
      connectionString: sourceUrl,
      max: 1,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 15000,
      statement_timeout: 30000,
      idleTimeoutMillis: 10000,
    });

    const t0 = Date.now();
    const summary = {};
    let allOk = true;

    try {
      // Ensure the v2 target schema exists even if userStore boot raced us.
      const ddl = [
        `CREATE TABLE IF NOT EXISTS user_configs (
          user_uuid TEXT PRIMARY KEY, password_hash BLOB NOT NULL, config_data BLOB NOT NULL,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS trusted_uuids (
          user_uuid TEXT PRIMARY KEY, trusted_at TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS users (
          uuid TEXT PRIMARY KEY, password_hash TEXT NOT NULL, config TEXT NOT NULL,
          salt TEXT NOT NULL, created_at TEXT)`,
        `CREATE TABLE IF NOT EXISTS uploads (
          name TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes INTEGER NOT NULL,
          data BLOB NOT NULL, created_at TEXT)`,
        `CREATE TABLE IF NOT EXISTS install_hints (
          user_uuid TEXT NOT NULL, version_id TEXT NOT NULL, last_seen INTEGER NOT NULL,
          PRIMARY KEY (user_uuid, version_id))`,
        `CREATE TABLE IF NOT EXISTS version_sids (
          sid TEXT PRIMARY KEY, user_uuid TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
      ];
      for (const q of ddl) await pool.query(q);

      const num = (v) => (typeof v === 'bigint' ? Number(v) : (Number.isFinite(Number(v)) ? Number(v) : 0));

      // 1. user_configs
      {
        const r = await src.query('SELECT user_uuid, password_hash, config_data, created_at, updated_at FROM user_configs');
        let ok = 0;
        for (const row of r.rows) {
          try {
            await pool.query(
              `INSERT INTO user_configs (user_uuid, password_hash, config_data, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_uuid) DO NOTHING`,
              [String(row.user_uuid), row.password_hash, row.config_data, sqliteTs(row.created_at), sqliteTs(row.updated_at)]);
            ok++;
          } catch (e) { allOk = false; log(`user_configs row skipped: ${String(e?.message || e).slice(0, 120)}`); }
        }
        summary.user_configs = `${ok}/${r.rows.length}`;
      }

      // 2. trusted_uuids
      {
        const r = await src.query('SELECT user_uuid, trusted_at FROM trusted_uuids');
        let ok = 0;
        for (const row of r.rows) {
          try {
            await pool.query(
              'INSERT INTO trusted_uuids (user_uuid, trusted_at) VALUES (?, ?) ON CONFLICT (user_uuid) DO NOTHING',
              [String(row.user_uuid), sqliteTs(row.trusted_at)]);
            ok++;
          } catch (e) { allOk = false; log(`trusted_uuids row skipped: ${String(e?.message || e).slice(0, 120)}`); }
        }
        summary.trusted_uuids = `${ok}/${r.rows.length}`;
      }

      // 3. users (Task 211 compact accounts)
      {
        const r = await src.query('SELECT uuid, password_hash, config, salt, created_at FROM users');
        let ok = 0;
        for (const row of r.rows) {
          try {
            await pool.query(
              `INSERT INTO users (uuid, password_hash, config, salt, created_at)
               VALUES (?, ?, ?, ?, ?) ON CONFLICT (uuid) DO NOTHING`,
              [String(row.uuid), String(row.password_hash), String(row.config), String(row.salt), sqliteTs(row.created_at)]);
            ok++;
          } catch (e) { allOk = false; log(`users row skipped: ${String(e?.message || e).slice(0, 120)}`); }
        }
        summary.users = `${ok}/${r.rows.length}`;
      }

      // 4. uploads (largest blobs — sequential, progress-logged)
      {
        const r = await src.query('SELECT name, mime, bytes, data, created_at FROM uploads');
        let ok = 0;
        for (const row of r.rows) {
          try {
            await pool.query(
              `INSERT INTO uploads (name, mime, bytes, data, created_at)
               VALUES (?, ?, ?, ?, ?) ON CONFLICT (name) DO NOTHING`,
              [String(row.name), String(row.mime), num(row.bytes), row.data, sqliteTs(row.created_at)]);
            ok++;
            if (ok % 25 === 0) log(`uploads: ${ok}/${r.rows.length} copied…`);
          } catch (e) { allOk = false; log(`uploads row ${row.name} skipped: ${String(e?.message || e).slice(0, 120)}`); }
        }
        summary.uploads = `${ok}/${r.rows.length}`;
      }

      // 5. install_hints
      {
        const r = await src.query('SELECT user_uuid, version_id, last_seen FROM install_hints');
        let ok = 0;
        for (const row of r.rows) {
          try {
            await pool.query(
              `INSERT INTO install_hints (user_uuid, version_id, last_seen) VALUES (?, ?, ?)
               ON CONFLICT (user_uuid, version_id) DO NOTHING`,
              [String(row.user_uuid), String(row.version_id), num(row.last_seen)]);
            ok++;
          } catch (e) { allOk = false; log(`install_hints row skipped: ${String(e?.message || e).slice(0, 120)}`); }
        }
        summary.install_hints = `${ok}/${r.rows.length}`;
      }

      // 6. version_sids
      {
        const r = await src.query('SELECT sid, user_uuid, updated_at FROM version_sids');
        let ok = 0;
        for (const row of r.rows) {
          try {
            await pool.query(
              `INSERT INTO version_sids (sid, user_uuid, updated_at) VALUES (?, ?, ?)
               ON CONFLICT (sid) DO NOTHING`,
              [String(row.sid), String(row.user_uuid), num(row.updated_at)]);
            ok++;
          } catch (e) { allOk = false; log(`version_sids row skipped: ${String(e?.message || e).slice(0, 120)}`); }
        }
        summary.version_sids = `${ok}/${r.rows.length}`;
      }
    } finally {
      try { await src.end(); } catch { /* ignore */ }
    }

    if (!allOk) {
      out.ran = true;
      out.summary = `INCOMPLETE (no marker set — next boot retries): ${JSON.stringify(summary)}`;
      return out;
    }

    await pool.query('INSERT INTO _schema_migrations (key, done_at) VALUES (?, ?) ON CONFLICT (key) DO NOTHING',
      [MARKER_KEY, sqlPool.nowStr()]);
    out.ran = true;
    out.summary = `done in ${Date.now() - t0}ms — ${JSON.stringify(summary)} (marker set)`;
    return out;
  } catch (e) {
    out.skipped = `error: ${String(e?.message || e).slice(0, 160)} (no marker — next boot retries)`;
    return out;
  }
}

module.exports = { migrateFromNeonIfConfigured, MARKER_KEY };
