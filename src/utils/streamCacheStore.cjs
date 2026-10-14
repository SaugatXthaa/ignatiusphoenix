// src/utils/streamCacheStore.cjs
//
// Task 225 — PERSISTENT EXTRACTED-CARD CACHE (Neon Postgres tier).
//
// THE PROBLEM IT FIXES (user report, One Piece S1E1): "Only 2 or 3 sources
// returned streams from 74 sources." The resolver ships at the client budget
// (35s hard ship); sources that missed it complete in BACKGROUND into
// per-instance memory caches — which die with the instance (Render free tier
// spins down after ~15min idle, restarts on every deploy). The extraction
// stage (embed page → final stream URL) is the SLOW half of the pipeline:
// a cold round after restart re-scrapes AND re-extracts everything, so the
// ship again carried only the handful of instant-card sources. The user saw
// the same starved 4-6 cards on every fresh open.
//
// THE FIX: persist each source's EXTRACTED cards (the urlResults the
// resolver would push) in Neon, keyed by (content_key, source_id). At
// resolve start one batched SELECT hydrates them; hydrated sources are
// PRE-RESOLVED — they skip the scrape AND the extraction entirely and their
// cards ship in the first response. A first open after idle/restart/deploy
// behaves like the warm second round.
//
// WHY CARDS, NOT RAW SCRAPES: the raw tier only helps when the extraction
// cache is warm — which is exactly what dies with the instance. Persisting
// raw would re-run the slow extraction on every round; persisting cards
// skips it. (Cards carry validated, playable URLs — also the layer the
// extractor-level liveness work already hardened.)
//
// SAFETY RULES:
//  - FAIL-OPEN EVERYWHERE: any DB error → null / dropped write. The resolve
//    pipeline must never notice this module exists.
//  - BOUNDED: one SELECT per resolve start, one multi-row UPSERT per
//    debounce flush, 3-connection pool, 5s statement budget.
//  - FRESHNESS: rows carry ts + ttl_ms exactly as the memory path would
//    (the min(source.ttl, 15min) non-empty class; DB-side ts+ttl > now is
//    the belt, the resolver re-checks is the braces).
//  - EMPTY/FAILED RESULTS ARE NEVER PERSISTED (the empty ladder is
//    seconds-scale and must stay ephemeral).
//  - Env kill-switch: STREAM_CACHE_DB=0 disables everything (no pool).
//  - Shares DATABASE_URL with userStore but uses its OWN small pool so
//    account auth latency can never be coupled to cache traffic.
// Task 273: dual-mode via src/utils/sqlPool.cjs — Neon Postgres (pg, options
// preserved verbatim) or Turso libSQL. The libsql branch passes $n/BYTEA-era
// SQL through the adapter translator; only the now() in the upsert and the
// DDL types need explicit dialect branches (no now(), TEXT/BLOB types).

const zlib = require('zlib');
const sqlPool = require('./sqlPool.cjs'); // Task 273: dual-mode driver

const state = {
  pool: null,
  initPromise: null,
  schemaReady: false,
  lastError: null,
  writesQueued: 0,
  writesOk: 0,
  writesFailed: 0,
  lastWriteAt: 0,
  hydrates: 0,
  hydrateHits: 0,
};

function enabled() {
  if (String(process.env.STREAM_CACHE_DB || '') === '0') return false;
  return !!sqlPool.driverAvailable(sqlPool.dialectOf(String(process.env.DATABASE_URL || '')));
}

function initialize() {
  if (!state.initPromise) {
    state.initPromise = (async () => {
      if (!enabled()) {
        state.lastError = !process.env.DATABASE_URL ? 'DATABASE_URL not set'
          : 'sql driver unavailable or STREAM_CACHE_DB=0';
        return false;
      }
      try {
        const { pool } = await sqlPool.createStorePool({
          max: 3,
          connectionTimeoutMs: 5000,
          pgOptions: { statement_timeout: 5000, idleTimeoutMillis: 30000 },
        });
        if (!pool) throw new Error('sql driver unavailable');
        state.pool = pool;
        state.pool.on('error', () => { /* swallow — fail-open store */ });
        // Per-source rows: no read-modify-write, conflicts resolve per source.
        if (sqlPool.dialectOf(String(process.env.DATABASE_URL || '')) === 'libsql') {
          await state.pool.query(`
            CREATE TABLE IF NOT EXISTS stream_cache (
              content_key TEXT   NOT NULL,
              source_id   TEXT   NOT NULL,
              data        BLOB   NOT NULL,
              ts          INTEGER NOT NULL,
              ttl_ms      INTEGER NOT NULL,
              updated_at  TEXT NOT NULL DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now')),
              PRIMARY KEY (content_key, source_id)
            )`);
        } else {
          await state.pool.query(`
          CREATE TABLE IF NOT EXISTS stream_cache (
            content_key TEXT   NOT NULL,
            source_id   TEXT   NOT NULL,
            data        BYTEA  NOT NULL,
            ts          BIGINT NOT NULL,
            ttl_ms      BIGINT NOT NULL,
            updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (content_key, source_id)
          )`);
        }
        state.schemaReady = true;
        return true;
      } catch (e) {
        state.lastError = String(e?.message || e).slice(0, 160);
        state.initPromise = null; // allow a later retry
        return false;
      }
    })();
  }
  return state.initPromise;
}

const keyOf = (type, id) => `${type}:${id}`;

// ─── generic card serialization ───
// urlResult objects carry URL instances (and must keep EVERY other field:
// format, meta, requestHeaders, isExternal, ttl, size, filename…). A generic
// URL→wire replacement is future-proof against new card fields.
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function serializeValue(v, depth = 0) {
  if (v instanceof URL) return { __url: v.href };
  if (v === null || v === undefined) return v === undefined ? null : v;
  if (depth > 6) return null; // pathological nesting guard
  if (Array.isArray(v)) return v.map(x => serializeValue(x, depth + 1));
  if (isPlainObject(v)) {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = serializeValue(val, depth + 1);
    return out;
  }
  return v; // string/number/boolean
}

function reviveValue(v, depth = 0) {
  if (Array.isArray(v)) return v.map(x => reviveValue(x, depth + 1));
  if (isPlainObject(v)) {
    if (typeof v.__url === 'string') {
      try { return new URL(v.__url); } catch { return null; }
    }
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = reviveValue(val, depth + 1);
    return out;
  }
  return v;
}

// Serialize one source's extracted cards. Returns a gzip Buffer or null.
function serializeCards(cards) {
  if (!Array.isArray(cards) || cards.length === 0) return null;
  try {
    return zlib.gzipSync(JSON.stringify(cards.map(r => serializeValue(r))), { level: 6 });
  } catch { return null; }
}

// Revive stored cards. Returns [] when nothing usable survived.
function reviveCards(buf) {
  try {
    const raw = JSON.parse(zlib.gunzipSync(Buffer.from(buf)).toString('utf8'));
    const out = [];
    for (const card of raw) {
      const revived = reviveValue(card);
      if (revived && revived.url instanceof URL && revived.url.href.startsWith('http')) {
        out.push(revived);
      } else if (revived && revived.externalUrl) {
        out.push(revived); // external-link cards carry externalUrl, not url
      }
    }
    return out;
  } catch { return []; }
}

// Batched read: every still-fresh card bundle for this title, one query.
// Returns Map<sourceId, {cards, ts, ttl}> or null (fail-open).
async function loadBundle(type, id, timeoutMs = 2500) {
  if (!enabled()) return null;
  state.hydrates++;
  try {
    await initialize();
    if (!state.pool || !state.schemaReady) return null;
    const res = await Promise.race([
      state.pool.query(
        `SELECT source_id, data, ts, ttl_ms FROM stream_cache
          WHERE content_key = $1 AND ts + ttl_ms > $2`,
        [keyOf(type, id), Date.now()]
      ),
      new Promise((_, rej) => setTimeout(() => rej(new Error('loadBundle bound')), timeoutMs)),
    ]);
    const out = new Map();
    for (const row of res.rows) {
      const cards = reviveCards(row.data);
      if (cards.length) {
        out.set(row.source_id, { cards, ts: Number(row.ts), ttl: Number(row.ttl_ms) });
      }
    }
    if (out.size) state.hydrateHits++;
    return out;
  } catch (e) {
    state.lastError = String(e?.message || e).slice(0, 160);
    return null;
  }
}

// Fire-and-forget batched write. entries: Array<{sourceId, cards, ts, ttl}>.
// Never throws; never awaited by the resolver.
async function saveEntries(type, id, entries) {
  if (!enabled() || !Array.isArray(entries) || !entries.length) return;
  const rows = [];
  for (const en of entries) {
    if (!Array.isArray(en.cards) || !en.cards.length) continue; // empties are never persisted
    if (en.cards.length > 400) continue; // sane row cap
    const data = serializeCards(en.cards);
    if (!data || !data.length) continue;
    const ttl = Math.max(60000, Math.min(Number(en.ttl) || 43200000, 43200000));
    rows.push([keyOf(type, id), en.sourceId, data, Number(en.ts) || Date.now(), ttl]);
  }
  if (!rows.length) return;
  state.writesQueued += rows.length;
  try {
    await initialize();
    if (!state.pool || !state.schemaReady) return;
    const values = [];
    const params = [];
    const libsql = sqlPool.dialectOf(String(process.env.DATABASE_URL || '')) === 'libsql';
    rows.forEach((r, i) => {
      const b = i * 5;
      if (libsql) {
        values.push('(?,?,?,?,?)');
        params.push(...r);
      } else {
        values.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5})`);
        params.push(...r);
      }
    });
    if (libsql) {
      // libSQL: no now() — updated_at as a UTC parameter.
      const ts = sqlPool.nowStr();
      await state.pool.query(
        `INSERT INTO stream_cache (content_key, source_id, data, ts, ttl_ms)
         VALUES ${values.join(',')}
         ON CONFLICT (content_key, source_id) DO UPDATE
           SET data = excluded.data, ts = excluded.ts,
               ttl_ms = excluded.ttl_ms, updated_at = ?`,
        [...params, ts]
      );
    } else {
      await state.pool.query(
        `INSERT INTO stream_cache (content_key, source_id, data, ts, ttl_ms)
         VALUES ${values.join(',')}
         ON CONFLICT (content_key, source_id) DO UPDATE
           SET data = EXCLUDED.data, ts = EXCLUDED.ts,
               ttl_ms = EXCLUDED.ttl_ms, updated_at = now()`,
        params
      );
    }
    state.writesOk += rows.length;
    state.lastWriteAt = Date.now();
  } catch (e) {
    state.writesFailed += rows.length;
    state.lastError = String(e?.message || e).slice(0, 160);
  }
}

function stats() {
  return {
    enabled: enabled(),
    schemaReady: state.schemaReady,
    lastError: state.lastError,
    writesQueued: state.writesQueued,
    writesOk: state.writesOk,
    writesFailed: state.writesFailed,
    hydrates: state.hydrates,
    hydrateHits: state.hydrateHits,
    lastWriteAt: state.lastWriteAt,
  };
}

// Task 225: pay the Neon handshake + schema cost AT BOOT, not inside the
// first resolve — measured live: a cold initialize() (TLS connect + CREATE
// TABLE) takes ~2-3s, which blew the resolver's 1.5s hydration race window
// on every first open after a restart (the hydrate completed LATE, counted
// in stats, and the round still shipped starved). Boot-time warm() makes
// the first resolve's loadBundle a ~200-400ms query.
function warm() {
  if (!enabled()) return Promise.resolve(false);
  return initialize();
}

// Task 253 run-2 (confirmed medium: stream-cache-no-retention-neon-growth):
// the table previously had INSERT/SELECT only — expired rows (ts + ttl_ms in
// the past) stayed forever and unauthenticated /stream traffic grew operator
// storage without bound. Mirrors userStore.cleanupOldUploads: called at boot
// and on a 24h interval from src/index.js. Best-effort: failures are swallowed
// (the read path already filters expired rows, so a skipped purge is harmless).
async function cleanupExpired() {
  if (!enabled()) return 0;
  if (!(await initialize().catch(() => false))) return 0;
  try {
    const r = await state.pool.query('DELETE FROM stream_cache WHERE ts + ttl_ms < $1', [Date.now()]);
    return r.rowCount || 0;
  } catch { return 0; }
}

module.exports = { enabled, loadBundle, saveEntries, stats, serializeCards, reviveCards, warm, cleanupExpired };
