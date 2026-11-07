// src/utils/antarcticaIndex.cjs
//
// Task 489 — ANTARCTICA SELF-GROWN INDEX (the Sootio "pd-index" design,
// ported to this repo's laws). The Antarctica source (src/source/Antarctica.js)
// serves DIRECT pixeldrain file streams. Its content comes from four lanes:
//   1. the vendored One Pace seed catalog (src/vendor/antarctica/onepace-catalog.json,
//      192/192 lists verified live against the pixeldrain API at bundle time),
//   2. env-configured remote JSON indexes / pixeldrain lists,
//   3. the Cloudflare R2 mirror lane,
//   4. THIS store — a self-grown index of pixeldrain direct-file URLs observed
//      in this addon's OWN resolved cards.
//
// WHY LANE 4 EXISTS: the upstream package grows its SQLite index by ingesting
// every pixeldrain link its scrapers resolve (scripts/pd-index-ingest.mjs
// `search` mode). Our addon resolves pixeldrain finals continuously — the
// HubCloud/HubExtractor lanes (4khdhub family, Task 92's PDL class), CineWave,
// DirectStream — so the same growth is available for free by OBSERVING the
// ship boundary, with zero changes to any scraper: when a source's extracted
// cards contain a pixeldrain api/file URL, its file id + filename hints +
// resolved (type, id, season, episode) are recorded here. Antarctica then
// serves those files as instant direct-file cards even on rounds where the
// origin source is slow/dead — the exact value the Sootio index provides.
//
// SAFETY RULES (mirroring streamCacheStore.cjs):
//  - FAIL-OPEN EVERYWHERE: any error → dropped write / empty read. Nothing in
//    the resolve pipeline may notice this module exists.
//  - FIRE-AND-FORGET + DEBOUNCED: capture() buffers, one multi-row UPSERT per
//    3s flush — the same shape as the Task-225 write-through, never on the
//    request path.
//  - BOUNDED: row ceiling (ANTARCTICA_INDEX_MAX_ROWS, default 2000 small rows)
//    enforced by cleanupExpired (called from the shared 30-min sweep), plus an
//    in-memory fallback map with an entry cap when SQL is unavailable.
//  - NEVER A CARD SOURCE OF TRUTH: a captured row only seeds a card; the
//    ship-boundary gates (public-URL assert, streamGate pixeldrain zip/decoy
//    probes) apply to Antarctica cards exactly like every other source's.
//  - Env kill-switch: ANTARCTICA_INDEX_DB=0 disables the SQL tier (the
//    in-memory tier keeps working for the process lifetime).

const sqlPool = require('./sqlPool.cjs');

const MAX_ROWS = Math.max(100, Number(process.env.ANTARCTICA_INDEX_MAX_ROWS) || 2000);
// memory fallback caps (same doctrine as every module-level Map in this repo)
const MEM_MAX_CONTENTS = 400;
const MEM_MAX_ROWS = 2000;
// how long a captured row stays servable (pixeldrain files are stable but the
// index is advisory — a year-old row is worthless). Env-tunable.
const ROW_TTL_MS = Math.max(24 * 3600_000, Number(process.env.ANTARCTICA_INDEX_TTL_MS) || 30 * 24 * 3600_000);

const state = {
  pool: null,
  initPromise: null,
  schemaReady: false,
  lastError: null,
  captured: 0,
  capturedRows: 0,
  writesOk: 0,
  writesFailed: 0,
  queries: 0,
  queryHits: 0,
  lastWriteAt: 0,
};

// in-memory fallback: Map<contentId, Map<fileId, row>>
const memStore = new Map();

function enabled() {
  if (String(process.env.ANTARCTICA_INDEX_DB || '') === '0') return false;
  return !!sqlPool.driverAvailable(sqlPool.dialectOf(String(process.env.DATABASE_URL || '')));
}

function initialize() {
  if (!state.initPromise) {
    state.initPromise = (async () => {
      if (!enabled()) {
        state.lastError = !process.env.DATABASE_URL ? 'DATABASE_URL not set'
          : 'sql driver unavailable or ANTARCTICA_INDEX_DB=0';
        return false;
      }
      try {
        const { pool } = await sqlPool.createStorePool({ max: 2, connectionTimeoutMs: 5000 });
        if (!pool) throw new Error('sql driver unavailable');
        state.pool = pool;
        state.pool.on('error', () => { /* swallow — fail-open store */ });
        await state.pool.query(`
          CREATE TABLE IF NOT EXISTS antarctica_pd_files (
            file_id    TEXT   NOT NULL,
            name       TEXT,
            size       INTEGER,
            quality    TEXT,
            langs      TEXT,
            content_id TEXT   NOT NULL,
            type       TEXT   NOT NULL,
            season     INTEGER,
            episode    INTEGER,
            src        TEXT,
            ts         INTEGER NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now')),
            PRIMARY KEY (file_id)
          )`);
        await state.pool.query(
          `CREATE INDEX IF NOT EXISTS idx_antarctica_pd_content
             ON antarctica_pd_files (content_id, type)`);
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

// ─── capture parsing ───
// A captured URL must be a pixeldrain DIRECT-FILE url (the api/file form).
// /u/ page urls are never captured (the extractors already convert those
// before shipping; a stray page-url card carries no playable file id).
const PD_FILE_URL_RE = /^https?:\/\/(?:pixeldrain\.(?:com|dev)|cdn\.pixeldrain\.eu\.cc)\/api\/file\/([A-Za-z0-9]{4,16})(?:[/?#]|$)/i;

function qualityOf(height, name) {
  const h = Number(height);
  if (h >= 2100) return '2160p';
  if (h >= 1400) return '1440p';
  if (h >= 1000) return '1080p';
  if (h >= 700) return '720p';
  if (h >= 460) return '480p';
  if (h) return `${h}p`;
  const n = String(name || '').toLowerCase();
  if (n.includes('2160p') || n.includes('4k') || n.includes('uhd')) return '2160p';
  if (n.includes('1080p')) return '1080p';
  if (n.includes('720p')) return '720p';
  if (n.includes('480p')) return '480p';
  return null;
}

// Extract a displayable release name from a card's meta (the same channels
// enrichMeta parses): releaseName first, then the rich title tail.
function nameOf(card) {
  const m = card?.meta || {};
  if (typeof m.releaseName === 'string' && m.releaseName.trim()) return m.releaseName.trim().slice(0, 300);
  const t = String(m.title || '');
  // buildStreamResults richTitle = "title — streamTitle — filename"; the
  // last segment is usually the closest thing to a filename.
  const parts = t.split(' — ');
  if (parts.length > 1) {
    const tail = parts[parts.length - 1].trim();
    if (tail && tail.length <= 300 && !/^https?:\/\//i.test(tail)) return tail;
  }
  return null;
}

function langsOf(card) {
  const at = card?.meta?.audioTracks;
  if (Array.isArray(at) && at.length) {
    return at.map((a) => (typeof a === 'string' ? a : (a?.lang || a?.language || ''))).filter(Boolean).join(',').slice(0, 120);
  }
  return null;
}

/**
 * Observe one source's extracted cards at the ship boundary (fire-and-forget).
 * @param {string} type 'movie'|'series'
 * @param {string} rawId  the raw request id string (e.g. 'tt0371746', 'tmdb:37854')
 * @param {number|undefined} season
 * @param {number|undefined} episode
 * @param {Array} cards  extracted card objects ({url, format, meta})
 * @param {string} srcId capturing source id (telemetry only)
 */
function capture(type, rawId, season, episode, cards, srcId) {
  try {
    if (!type || !rawId || !Array.isArray(cards) || !cards.length) return;
    const contentId = String(rawId).slice(0, 120);
    const now = Date.now();
    const rows = new Map(); // fileId → row (dedupe within the batch)
    for (const card of cards) {
      let href = null;
      try { href = card?.url instanceof URL ? card.url.href : String(card?.url || ''); } catch { continue; }
      const m = PD_FILE_URL_RE.exec(href || '');
      if (!m) continue;
      const fileId = m[1];
      const name = nameOf(card);
      const size = Number(card?.meta?.bytes) || null;
      const row = {
        file_id: fileId,
        name: name || null,
        size: Number.isFinite(size) ? size : null,
        quality: qualityOf(card?.meta?.height, name),
        langs: langsOf(card),
        content_id: contentId,
        type: String(type) === 'series' ? 'series' : 'movie',
        season: Number.isFinite(Number(season)) && type === 'series' ? Number(season) : null,
        episode: Number.isFinite(Number(episode)) && type === 'series' ? Number(episode) : null,
        src: String(srcId || '').slice(0, 40) || null,
        ts: now,
      };
      rows.set(fileId, row);
    }
    if (!rows.size) return;
    state.captured++; state.capturedRows += rows.size;
    // in-memory tier always updates (also the SQL-off path)
    let bucket = memStore.get(contentId);
    if (!bucket) {
      if (memStore.size >= MEM_MAX_CONTENTS) {
        // drop the oldest content bucket
        const firstKey = memStore.keys().next().value;
        memStore.delete(firstKey);
      }
      bucket = new Map();
      memStore.set(contentId, bucket);
    }
    for (const [fid, row] of rows) bucket.set(fid, row);
    let memTotal = 0;
    for (const b of memStore.values()) memTotal += b.size;
    while (memTotal > MEM_MAX_ROWS) {
      const firstKey = memStore.keys().next().value;
      const b = memStore.get(firstKey);
      memTotal -= b ? b.size : 0;
      memStore.delete(firstKey);
    }
    // SQL tier: debounced batched flush
    for (const [fid, row] of rows) writeBuffer.set(fid, { contentId, row });
    if (!flushTimer) {
      flushTimer = setTimeout(flushWrites, 3000);
      if (flushTimer.unref) flushTimer.unref();
    }
  } catch { /* fail-open — capture must never throw */ }
}

const writeBuffer = new Map(); // fileId → {contentId, row}
let flushTimer = null;

async function flushWrites() {
  flushTimer = null;
  if (!writeBuffer.size) return;
  const batch = [...writeBuffer.entries()].slice(0, 200);
  for (const [fid] of batch) writeBuffer.delete(fid);
  try {
    await initialize();
    if (!state.pool || !state.schemaReady) return;
    const values = [];
    const params = [];
    for (const [fid, { row }] of batch) {
      values.push('(?,?,?,?,?,?,?,?,?,?,?)');
      params.push(fid, row.name, row.size, row.quality, row.langs, row.content_id,
        row.type, row.season, row.episode, row.src, row.ts);
    }
    const ts = sqlPool.nowStr();
    await state.pool.query(
      `INSERT INTO antarctica_pd_files
         (file_id, name, size, quality, langs, content_id, type, season, episode, src, ts)
       VALUES ${values.join(',')}
       ON CONFLICT (file_id) DO UPDATE
         SET name = excluded.name, size = excluded.size, quality = excluded.quality,
             langs = excluded.langs, content_id = excluded.content_id,
             type = excluded.type, season = excluded.season, episode = excluded.episode,
             src = excluded.src, ts = excluded.ts, updated_at = ?`,
      [...params, ts]
    );
    state.writesOk += batch.length;
    state.lastWriteAt = Date.now();
  } catch (e) {
    state.writesFailed += batch.length;
    state.lastError = String(e?.message || e).slice(0, 160);
  }
}

/**
 * Query the index for one content id. Returns Array<row> (possibly empty).
 * @param {string} rawId raw request id string
 * @param {string} type 'movie'|'series'
 * @param {number|undefined} season
 * @param {number|undefined} episode
 */
async function query(rawId, type, season, episode) {
  state.queries++;
  const contentId = String(rawId || '').slice(0, 120);
  const kind = String(type) === 'series' ? 'series' : 'movie';
  const filterRows = (rows) => rows.filter((r) => {
    if (r.type && r.type !== kind) return false;
    if (kind === 'series' && r.season != null && Number.isFinite(Number(season))
      && Number(r.season) !== Number(season)) return false;
    if (kind === 'series' && r.episode != null && Number.isFinite(Number(episode))
      && Number(r.episode) !== Number(episode)) return false;
    return true;
  });
  // memory tier first (instant; also authoritative when SQL is off)
  const bucket = memStore.get(contentId);
  const memRows = bucket ? filterRows([...bucket.values()]) : [];
  if (memRows.length) { state.queryHits++; return memRows; }
  if (!enabled()) return [];
  try {
    await initialize();
    if (!state.pool || !state.schemaReady) return [];
    const res = await Promise.race([
      state.pool.query(
        `SELECT file_id, name, size, quality, langs, season, episode, src, ts
           FROM antarctica_pd_files
          WHERE content_id = $1 AND type = $2 AND ts > $3`,
        [contentId, kind, Date.now() - ROW_TTL_MS]
      ),
      new Promise((_, rej) => setTimeout(() => rej(new Error('antarctica query bound')), 4000)),
    ]);
    const rows = [];
    for (const r of (res.rows || [])) {
      rows.push({
        file_id: r.file_id,
        name: r.name || null,
        size: r.size != null ? Number(r.size) : null,
        quality: r.quality || null,
        langs: r.langs || null,
        season: r.season != null ? Number(r.season) : null,
        episode: r.episode != null ? Number(r.episode) : null,
        src: r.src || null,
        ts: Number(r.ts) || 0,
      });
    }
    const filtered = filterRows(rows);
    if (filtered.length) state.queryHits++;
    return filtered;
  } catch (e) {
    state.lastError = String(e?.message || e).slice(0, 160);
    return [];
  }
}

// Shared-sweep maintenance: TTL purge + row ceiling. Called from index.js
// alongside streamCacheStore.cleanupExpired (best-effort, never throws).
async function cleanupExpired() {
  if (!enabled()) return 0;
  if (!(await initialize().catch(() => false))) return 0;
  let purged = 0;
  try {
    const r = await state.pool.query('DELETE FROM antarctica_pd_files WHERE ts < $1', [Date.now() - ROW_TTL_MS]);
    purged += r.rowCount || 0;
  } catch { /* best-effort */ }
  try {
    const r2 = await state.pool.query(
      `DELETE FROM antarctica_pd_files WHERE rowid NOT IN (
         SELECT rowid FROM antarctica_pd_files ORDER BY ts DESC LIMIT ${MAX_ROWS} )`);
    purged += r2.rowCount || 0;
  } catch { /* ceiling enforcement is best-effort */ }
  return purged;
}

function warm() {
  if (!enabled()) return Promise.resolve(false);
  return initialize().then(async (ok) => {
    if (!ok || !state.pool) return false;
    try { await state.pool.query('SELECT 1'); return true; } catch { return false; }
  });
}

function stats() {
  return {
    enabled: enabled(),
    schemaReady: state.schemaReady,
    lastError: state.lastError,
    captured: state.captured,
    capturedRows: state.capturedRows,
    writesOk: state.writesOk,
    writesFailed: state.writesFailed,
    queries: state.queries,
    queryHits: state.queryHits,
    memContents: memStore.size,
    maxRows: MAX_ROWS,
    ttlMs: ROW_TTL_MS,
  };
}

module.exports = { capture, query, cleanupExpired, warm, stats, PD_FILE_URL_RE, qualityOf, nameOf };
