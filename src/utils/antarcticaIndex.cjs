// src/utils/antarcticaIndex.cjs — Task 504 note: this file now also carries
// the VENDOR SEED importer (seedFromVendorDb) — the owner-supplied upstream
// pd-index database subset ingested at boot into the same store.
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
const { urlRecordId, isJunkStreamName } = require('./antarcticaParse.cjs');
// Task 504: the vendor-seed importer reads the owner-supplied upstream pd-index
// database with the SAME driver the store itself rides (@libsql/client's local
// file: mode — the sqlPool r13 E2E precedent; no new dependency).
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
// Task 632: async gunzip — the callback API rides the libuv threadpool
// (zlib.promises was removed in modern Node; util.promisify is the stable door).
const { promisify } = require('util');
const gunzipP = promisify(zlib.gunzip);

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
  metaReady: false,
  lastError: null,
  captured: 0,
  capturedRows: 0,
  writesOk: 0,
  writesFailed: 0,
  queries: 0,
  queryHits: 0,
  lastWriteAt: 0,
  ingestCalls: 0,
  ingestedRows: 0,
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
            file_id      TEXT   NOT NULL,
            name         TEXT,
            size         INTEGER,
            quality      TEXT,
            langs        TEXT,
            content_id   TEXT   NOT NULL,
            type         TEXT   NOT NULL,
            season       INTEGER,
            episode      INTEGER,
            episode_end  INTEGER,
            url          TEXT,
            src          TEXT,
            ts           INTEGER NOT NULL,
            updated_at   TEXT NOT NULL DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now')),
            PRIMARY KEY (file_id)
          )`);
        // Task 491 migrations for pre-491 tables: direct-url records (fsdir /
        // R2 / library url rows) + episode ranges (arc packs like [3-5]).
        // Fail-open — the columns simply already exist on fresh tables.
        try { await state.pool.query('ALTER TABLE antarctica_pd_files ADD COLUMN episode_end INTEGER'); } catch { }
        try { await state.pool.query('ALTER TABLE antarctica_pd_files ADD COLUMN url TEXT'); } catch { }
        await state.pool.query(
          `CREATE INDEX IF NOT EXISTS idx_antarctica_pd_content
             ON antarctica_pd_files (content_id, type)`);
        // Task 632: boot-cost marker — the vendor-seed guard (seedFromVendorDb)
        // used to readFileSync a 5.3MB gz + gunzipSync a ~40MB SQLite + run
        // full-scan COUNT(*)s on the libsql local file EVERY boot, all ON the
        // event loop (measured in the 1.9.437 boot storm: 20 stalls ≥9.5s in
        // 5 min). The marker stores the seed tag + expected count; when the
        // live seeded-row count still matches, the whole vendor read/scan
        // path is skipped. Fail-open: a missing/unreadable marker falls
        // through to the legacy path byte-identically.
        try {
          await state.pool.query(`
            CREATE TABLE IF NOT EXISTS antarctica_meta (
              key TEXT PRIMARY KEY,
              val TEXT NOT NULL
            )`);
          state.metaReady = true;
        } catch { state.metaReady = false; }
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
        episode_end: null,
        url: null,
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
      values.push('(?,?,?,?,?,?,?,?,?,?,?,?,?)');
      params.push(fid, row.name, row.size, row.quality, row.langs, row.content_id,
        row.type, row.season, row.episode, row.episode_end || null, row.url || null, row.src, row.ts);
    }
    const ts = sqlPool.nowStr();
    await state.pool.query(
      `INSERT INTO antarctica_pd_files
         (file_id, name, size, quality, langs, content_id, type, season, episode, episode_end, url, src, ts)
       VALUES ${values.join(',')}
       ON CONFLICT (file_id) DO UPDATE
         SET name = COALESCE(excluded.name, antarctica_pd_files.name),
             size = COALESCE(excluded.size, antarctica_pd_files.size),
             quality = COALESCE(excluded.quality, antarctica_pd_files.quality),
             langs = COALESCE(excluded.langs, antarctica_pd_files.langs),
             content_id = excluded.content_id,
             type = COALESCE(excluded.type, antarctica_pd_files.type),
             season = COALESCE(excluded.season, antarctica_pd_files.season),
             episode = COALESCE(excluded.episode, antarctica_pd_files.episode),
             episode_end = COALESCE(excluded.episode_end, antarctica_pd_files.episode_end),
             url = COALESCE(excluded.url, antarctica_pd_files.url),
             src = excluded.src, ts = excluded.ts, updated_at = ?`,
      [...params, ts]
    );
    state.writesOk += batch.length;
    state.lastWriteAt = Date.now();
  } catch (e) {
    state.writesFailed += batch.length;
    state.lastError = String(e?.message || e).slice(0, 160);
  }
  // Task 504 (the seed's own correctness): flushWrites used to write the FIRST
  // 200 buffered rows and leave the rest to the NEXT ingest call's timer re-arm
  // — a >200-row staged burst (the vendor seed, a wide library crawl, a
  // harvest run) would sit unflushed until some later ingest happened, and be
  // lost on any deploy in between. Drain while rows remain (100ms cadence,
  // same 200-row batch law); buffers within one batch are unaffected — the
  // re-arm never fires for them, so existing shapes are byte-identical.
  if (writeBuffer.size && !flushTimer) {
    flushTimer = setTimeout(flushWrites, 100);
    if (flushTimer.unref) flushTimer.unref();
  }
}

/**
 * Query the index for one content id. Returns Array<row> (possibly empty).
 * Task 491: accepts extra content ids (an imdb/tmdb alias of the same title —
 * library rows are Cinemeta-bound to imdb ids while some rounds request the
 * tmdb form) and episode RANGES (arc packs like [3-5] serve any covered ep).
 * @param {string} rawId raw request id string
 * @param {string} type 'movie'|'series'
 * @param {number|undefined} season
 * @param {number|undefined} episode
 * @param {Object} [opts] { extraContentIds?: string[] }
 */
async function query(rawId, type, season, episode, opts = {}) {
  state.queries++;
  const kind = String(type) === 'series' ? 'series' : 'movie';
  const ids = [String(rawId || '').slice(0, 120)]
    .concat((Array.isArray(opts.extraContentIds) ? opts.extraContentIds : [])
      .map((s) => String(s || '').slice(0, 120)))
    .filter(Boolean)
    .filter((s, i, a) => a.indexOf(s) === i)
    .slice(0, 3);
  if (!ids.length) return [];
  const filterRows = (rows) => rows.filter((r) => {
    if (r.type && r.type !== kind) return false;
    if (kind === 'series' && r.season != null && Number.isFinite(Number(season))
      && Number(r.season) !== Number(season)) return false;
    if (kind === 'series' && r.episode != null && Number.isFinite(Number(episode))) {
      const start = Number(r.episode);
      const end = r.episode_end != null ? Number(r.episode_end) : start;
      if (Number(episode) < start || Number(episode) > end) return false;
    }
    return true;
  });
  // memory tier first (instant; also authoritative when SQL is off)
  const memRows = [];
  const seenMem = new Set();
  for (const cid of ids) {
    const bucket = memStore.get(cid);
    if (!bucket) continue;
    for (const row of bucket.values()) {
      if (seenMem.has(row.file_id)) continue;
      seenMem.add(row.file_id);
      memRows.push(row);
    }
  }
  const memFiltered = filterRows(memRows);
  if (memFiltered.length) { state.queryHits++; return memFiltered; }
  if (!enabled()) return [];
  try {
    await initialize();
    if (!state.pool || !state.schemaReady) return [];
    // static 2-slot IN — a lone id binds the same value twice
    const res = await Promise.race([
      state.pool.query(
        `SELECT file_id, name, size, quality, langs, season, episode, episode_end, url, src, ts
           FROM antarctica_pd_files
          WHERE content_id IN ($1, $2) AND type = $3 AND ts > $4`,
        [ids[0], ids[1] || ids[0], kind, Date.now() - ROW_TTL_MS]
      ),
      new Promise((_, rej) => setTimeout(() => rej(new Error('antarctica query bound')), 4000)),
    ]);
    const rows = [];
    const seen = new Set();
    for (const r of (res.rows || [])) {
      if (seen.has(r.file_id)) continue;
      seen.add(r.file_id);
      rows.push({
        file_id: r.file_id,
        name: r.name || null,
        size: r.size != null ? Number(r.size) : null,
        quality: r.quality || null,
        langs: r.langs || null,
        season: r.season != null ? Number(r.season) : null,
        episode: r.episode != null ? Number(r.episode) : null,
        episode_end: r.episode_end != null ? Number(r.episode_end) : null,
        url: r.url || null,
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

// ─── Task 491: explicit ingest (library lists / fsdir crawl / harvest fleet /
// remote-index & list request-time self-growth). The upstream package's
// upsertPdFiles design, ported to this store's laws: same safety rules as
// capture (fire-and-forget for the caller, debounced flush, junk-filtered,
// bounded), plus the upstream's url-record keying ('rs:' + md5) for rows that
// carry a direct https url instead of a pixeldrain file id.
function ingestRows(rows, srcId) {
  try {
    const list = (Array.isArray(rows) ? rows : [rows]).filter((r) => r && (r.fileId || r.url));
    if (!list.length) return 0;
    const now = Date.now();
    const staged = new Map(); // key → row (dedupe within the batch)
    let junk = 0;
    for (const r of list.slice(0, 500)) {
      const name = r.name || null;
      // junk button-labels never enter the index (upstream bug-fix #5)
      if (name && isJunkStreamName(name)) { junk++; continue; }
      const fileId = r.fileId ? String(r.fileId).slice(0, 40) : urlRecordId(r.url);
      if (!/^[A-Za-z0-9:]{4,40}$/.test(fileId)) continue;
      const isSeries = String(r.type || '').toLowerCase() === 'series';
      const langs = Array.isArray(r.languages)
        ? r.languages.join(',').slice(0, 120)
        : (r.languages ? String(r.languages).slice(0, 120) : null);
      staged.set(fileId, {
        file_id: fileId,
        name: name ? String(name).slice(0, 300) : null,
        size: Number(r.size) > 0 ? Number(r.size) : null,
        quality: r.quality || null,
        langs,
        content_id: String(r.contentId || r.imdbId || '').slice(0, 120),
        type: isSeries ? 'series' : 'movie',
        season: isSeries && Number.isFinite(Number(r.season)) ? Number(r.season) : null,
        episode: isSeries && Number.isFinite(Number(r.episode)) ? Number(r.episode) : null,
        // Task 502 mem/SQL parity fix: Number(null) is 0 and Number.isFinite(0)
        // is true — a row WITHOUT an explicit range end used to stage
        // episode_end=0 into the MEM tier, and the query filter then rejected
        // EVERY episode-filtered round for it (end=0 < any episode). The SQL
        // tier never saw it (flushWrites writes `episode_end || null`), so the
        // mem tier lied for the 3s flush window and forever on SQL-off
        // installs. Store null exactly like capture() does.
        episode_end: isSeries && r.episodeEnd != null && Number.isFinite(Number(r.episodeEnd)) ? Number(r.episodeEnd) : null,
        url: r.fileId ? null : String(r.url).slice(0, 600),
        src: String(srcId || r.source || '').slice(0, 40) || null,
        ts: now,
      });
    }
    // rows without a resolvable content binding can never be served by the
    // content_id query — dropping them keeps the index honest (upstream stores
    // them for title-LIKE queries; our query law is id-based)
    for (const [fid, row] of staged) {
      if (!row.content_id) { staged.delete(fid); junk++; }
    }
    if (!staged.size) return 0;
    state.ingestCalls++; state.ingestedRows += staged.size;
    // mem tier update (also the SQL-off path), same shape as capture()
    const byContent = new Map();
    for (const [fid, row] of staged) {
      if (!byContent.has(row.content_id)) byContent.set(row.content_id, []);
      byContent.get(row.content_id).push([fid, row]);
    }
    for (const [cid, pairs] of byContent) {
      let bucket = memStore.get(cid);
      if (!bucket) {
        if (memStore.size >= MEM_MAX_CONTENTS) {
          const firstKey = memStore.keys().next().value;
          memStore.delete(firstKey);
        }
        bucket = new Map();
        memStore.set(cid, bucket);
      }
      for (const [fid, row] of pairs) bucket.set(fid, row);
    }
    let memTotal = 0;
    for (const b of memStore.values()) memTotal += b.size;
    while (memTotal > MEM_MAX_ROWS) {
      const firstKey = memStore.keys().next().value;
      const b = memStore.get(firstKey);
      memTotal -= b ? b.size : 0;
      memStore.delete(firstKey);
    }
    // SQL tier: same debounced batched flush as capture()
    for (const [fid, row] of staged) writeBuffer.set(fid, { contentId: row.content_id, row });
    if (!flushTimer) {
      flushTimer = setTimeout(flushWrites, 3000);
      if (flushTimer.unref) flushTimer.unref();
    }
    return staged.size;
  } catch { return 0; /* fail-open — ingest must never throw */ }
}

// Task 502: the live-search self-configuration source — distinct shared-dir
// ids mined from the row source tags (lib-dir:{id} from the library ingest,
// live-dir:{id} from previous live searches). SQL tier first (cross-boot),
// mem tier fallback (SQL-off installs + boot-cold pools). Bounded, fail-open,
// never throws — the live lane treats [] as "no dirs configured".
async function listDirSources(limit = 12) {
  const cap = Math.max(1, Math.min(24, Number(limit) || 12));
  const srcToDir = (src) => {
    const m = /^(?:lib-dir|live-dir):([A-Za-z0-9]{4,})$/.exec(String(src || ''));
    return m ? m[1] : null;
  };
  const out = [];
  const push = (d) => { if (d && !out.includes(d) && out.length < cap) out.push(d); };
  try {
    if (enabled() && (await initialize().catch(() => false)) && state.pool) {
      const r = await state.pool.query(
        `SELECT DISTINCT src FROM antarctica_pd_files WHERE src LIKE 'lib-dir:%' OR src LIKE 'live-dir:%' LIMIT ${cap * 4}`);
      for (const row of (r.rows || [])) push(srcToDir(row.src));
    }
  } catch { /* fall through to mem tier */ }
  try {
    for (const bucket of memStore.values()) {
      for (const row of bucket.values()) push(srcToDir(row.src));
      if (out.length >= cap) break;
    }
  } catch { /* mem scan is best-effort */ }
  return out;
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

// ─── Task 504: VENDOR SEED (the owner-supplied upstream pd-index database) ───
// The owner forgot this file when the antarctica packages were integrated
// (Task 489/491/492/502): the upstream addon's own SQLite pd-index
// (src/vendor/antarctica/pd-index.db.gz, 42,177 pd_files rows). It is the
// missing wide-supply feed the Task-503 diagnosis measured as the reason
// antarctica delivers "too less" — the source is index-driven and production's
// index only held the One Pace seed + 8 library rows + slow capture growth.
//
// WHAT IS IMPORTED (measured first, scripts/task504_profile_db.cjs — verify
// before acting, the no-duplicates + playback-honesty laws apply to imports
// exactly like they applied to the upstream code lanes):
//   • Class A — bare pixeldrain file ids (the index's core direct-play lane;
//     live-verified 206 + video/mp4 + ftyp magic): 1,442 rows, ALL imdb-bound.
//   • Class B — the upstream's DIRECT r2.dev mirror rows (needs_resolution=0,
//     live-verified 206 + video/mkv + EBML magic): 334 rows, imdb-bound.
// WHAT IS DELIBERATELY NOT IMPORTED (counted, not guessed):
//   • 30,146 needs_resolution=1 + 9,945 needs_resolution=2 rows — the upstream
//     pd-indexers/FSL resolver records (hubcloud/gdflix/nexdrive landing urls).
//     The Task-491/492 no-port verdict stands: they need a resolver this addon
//     deliberately does not run, and shipping them as "direct" cards would be
//     playback-dishonest (their hosts are also already covered by existing
//     sources — the no-duplicates law).
//   • 44 workers.dev direct rows — probed 403 "Access Denied" (dead hosts).
//   • every row without an imdb binding (14,272 — unbindable by our id-based
//     query law), without type (138), and series rows without an honest
//     season/episode binding (6 One Pace + 34 others).
// ONE PIECE TRANSLATION: the vendor's One Pace rows bind ABSOLUTE episode
// numbers with season=null; our query compares the REQUEST's TMDB season/
// episode. They are translated with the catalog's VERIFIED seasonOffsets (the
// same table absoluteEpisodeOf rides — abs(S,E) = offs[S] + E; S1 offset 0).
// Cross-season ranges clamp to the start season's episode count (the seed lane
// already serves arcs per-episode; the row adds the per-quality variants
// inside its start season). Rows beyond the offset table are dropped.
//
// MECHANICS: idempotent (rows already present under src='seed-db' skip the
// import via a 0.9× count guard), bounded (chunked ingestRows — junk filter,
// id validation, debounced flush all ride the existing laws), fail-open
// (any error → import aborted, zero request-path impact), fire-and-forget
// from boot, kill switch ANTARCTICA_SEED_DB=0. The temp db file is unlinked.
const SEED_DB_PATH = path.join(__dirname, '..', 'vendor', 'antarctica', 'pd-index.db.gz');
const SEED_SRC_TAG = 'seed-db';
// Task 632: marker row keys for the boot-cost skip (see the schema note).
const SEED_MARKER_KEY = 'vendor-seed-marker';

// inverse of the seed lane's absoluteEpisodeOf (same offsets table, read from
// the catalog verbatim): absolute → { season, episode }. Honesty law: the
// located season must have a KNOWN episode bound — S1 is bounded by the first
// ≥2 offset, any later season by the next one's offset; an absolute episode
// beyond the table's last offset (whose season has no next offset) is
// UNBOUNDED → null (the row is dropped, never mistranslated).
function seedLocateSeasonEpisode(offsets, abs) {
  if (!Number.isFinite(abs) || abs < 1) return null;
  const keys = Object.keys(offsets || {}).map(Number)
    .filter((s) => s >= 2 && Number.isFinite(Number(offsets[String(s)])))
    .sort((a, b) => a - b);
  if (!keys.length) return null;
  let season = 1;
  for (const s of keys) { if (Number(offsets[String(s)]) < abs) season = s; else break; }
  if (season === keys[keys.length - 1]) return null; // beyond the table — unboundable
  const episode = abs - (Number(offsets[String(season)]) || 0);
  if (episode < 1) return null;
  return { season, episode };
}

function seedTranslateOnePace(offsets, absStart, absEnd) {
  const start = seedLocateSeasonEpisode(offsets, Number(absStart));
  if (!start) return null;
  let end = seedLocateSeasonEpisode(offsets, Number(absEnd != null ? absEnd : absStart)) || start;
  if (end.season !== start.season) {
    const keys = Object.keys(offsets || {}).map(Number).filter((s) => s >= 2 && Number(offsets[String(s)]) >= Number(offsets[String(start.season)]) && s > start.season).sort((a, b) => a - b);
    const count = keys.length ? Number(offsets[String(keys[0])]) - Number(offsets[String(start.season)]) : end.episode;
    end = { season: start.season, episode: Math.max(start.episode, count) };
  }
  return { season: start.season, episode: start.episode, episodeEnd: Math.max(start.episode, end.episode) };
}

async function seedFromVendorDb() {
  try {
    if (String(process.env.ANTARCTICA_SEED_DB || '') === '0') return 0;
    // Task 632 — MARKER FAST PATH (the boot-storm fix). The legacy guard
    // needed the vendor DB just to COMPUTE `expected`: readFileSync(5.3MB gz)
    // + gunzipSync(→~40MB SQLite) + a full-scan COUNT(*) on the local file,
    // all on the event loop, EVERY boot — measured as part of the 1.9.437
    // boot storm (20 loop stalls ≥9.5s in the first 5 minutes; the seed runs
    // at boot via index.js). The marker (antarctica_meta, same store) records
    // the seed tag + expected count after a real import; when the live
    // seeded-row count still covers the 0.9× slack, the whole vendor read/
    // decompress/scan path is SKIPPED for that boot (two tiny SQL queries
    // instead). Any miss (no marker, store down, rows decayed below slack,
    // marker malformed) falls through to the legacy path unchanged — the
    // re-seed and TTL-refresh semantics are preserved exactly.
    if (enabled()) {
      const inited = await initialize().catch(() => false);
      if (inited && state.pool && state.schemaReady && state.metaReady) {
        try {
          const markerRow = await state.pool.query(
            `SELECT val FROM antarctica_meta WHERE key = $1`, [SEED_MARKER_KEY]);
          const marker = JSON.parse(String(markerRow.rows?.[0]?.val || '{}'));
          const mExpected = Number(marker?.expected);
          if (marker?.tag === SEED_SRC_TAG && Number.isFinite(mExpected) && mExpected > 0) {
            const have = Number((await state.pool.query(
              `SELECT COUNT(*) AS n FROM antarctica_pd_files WHERE src = $1`,
              [SEED_SRC_TAG]).catch(() => ({ rows: [{}] }))).rows?.[0]?.n || 0);
            if (have >= Math.floor(mExpected * 0.9)) {
              state.seedMarkerSkips = (state.seedMarkerSkips || 0) + 1;
              return 0;
            }
            // rows decayed below slack → fall through to the legacy re-seed
          }
        } catch { /* marker unreadable → legacy path (fail-open) */ }
      }
    }
    if (!fs.existsSync(SEED_DB_PATH)) return 0;
    // Task 632: the cold-path IO is now ASYNC — readFile + gunzip on the
    // libuv threadpool + writeFile off the loop (the sync trio blocked the
    // event loop for the whole decompress even on a first-import boot).
    // Same bytes, same temp file, same semantics.
    const gz = await fs.promises.readFile(SEED_DB_PATH);
    const tmp = path.join(os.tmpdir(), `antarctica-seed-${process.pid}-${Date.now()}.db`);
    const decompressed = await gunzipP(gz);
    await fs.promises.writeFile(tmp, decompressed);
    let imported = 0;
    try {
      const { createClient } = require('@libsql/client');
      const vendor = createClient({ url: `file:${tmp}` });
      // the two direct-playable, content-bound classes (see the header block)
      const WHERE = `imdb_id IS NOT NULL AND imdb_id != '' AND type IN ('movie','series')`;
      const expected = Number(((await vendor.execute(`SELECT COUNT(*) n FROM pd_files WHERE (file_id NOT LIKE 'rs:%' OR (file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=0 AND url LIKE '%.r2.dev/%')) AND ${WHERE}`)).rows[0]?.n) || 0);
      if (!expected) return 0;
      // idempotence guard: rows alive under the seed tag ⇒ already imported
      // (TTL re-seeds naturally after 30d; capture re-stamps of a few rows
      // stay inside the 10% slack)
      if (enabled() && (await initialize().catch(() => false)) && state.pool) {
        const have = Number((await state.pool.query(`SELECT COUNT(*) AS n FROM antarctica_pd_files WHERE src = $1`, [SEED_SRC_TAG]).catch(() => ({ rows: [{}] }))).rows?.[0]?.n || 0);
        if (have >= Math.floor(expected * 0.9)) {
          try { vendor.close(); } catch { }
          return 0;
        }
      }
      const res = await vendor.execute(`SELECT file_id, url, imdb_id, type, season, episode, episode_end, title, name, size, quality, languages
          FROM pd_files
         WHERE (file_id NOT LIKE 'rs:%' OR (file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=0 AND url LIKE '%.r2.dev/%')) AND ${WHERE}`);
      let offsets = null;
      try { offsets = require('../vendor/antarctica/onepace-catalog.json')?.tmdb?.seasonOffsets || null; } catch { offsets = null; }
      const rows = [];
      let droppedUnbindable = 0;
      for (const r of (res.rows || [])) {
        const isSeries = String(r.type) === 'series';
        let season = r.season != null && Number.isFinite(Number(r.season)) ? Number(r.season) : null;
        let episode = r.episode != null && Number.isFinite(Number(r.episode)) ? Number(r.episode) : null;
        let episodeEnd = r.episode_end != null && Number.isFinite(Number(r.episode_end)) ? Number(r.episode_end) : null;
        if (isSeries && season == null && episode != null && String(r.imdb_id) === 'tt0388629' && offsets) {
          // One Pace absolute-episode space → TMDB (season, episode[, end])
          const se = seedTranslateOnePace(offsets, episode, episodeEnd);
          if (!se) { droppedUnbindable++; continue; }
          season = se.season; episode = se.episode; episodeEnd = se.episodeEnd;
        } else if (isSeries && (season == null || episode == null)) {
          // no honest season/episode binding (absolute-space rows of OTHER
          // titles or episode-less rows) — would serve wrong-season/wrong-
          // episode content on some request; dropped, counted
          droppedUnbindable++;
          continue;
        }
        rows.push({
          fileId: String(r.file_id || '').startsWith('rs:') ? undefined : String(r.file_id || ''),
          url: String(r.file_id || '').startsWith('rs:') ? String(r.url || '') : undefined,
          contentId: String(r.imdb_id),
          type: r.type,
          season, episode, episodeEnd,
          name: r.name || null,
          size: r.size != null ? Number(r.size) : null,
          quality: r.quality || null,
          languages: r.languages || null,
        });
      }
      // chunked through the EXISTING ingest laws (junk filter + id validation
      // + debounced drain inside ingestRows); srcId stamps every row
      // 'seed-db' uniformly so the guard and telemetry can see the class
      let staged = 0;
      for (let i = 0; i < rows.length; i += 100) staged += ingestRows(rows.slice(i, i + 100), SEED_SRC_TAG);
      imported = staged;
      console.log(`[antarctica-seed] vendor pd-index: staged ${staged}/${rows.length} direct-playable rows (of ${expected} candidates; dropped unbindable-series ${droppedUnbindable}, junk ${rows.length - staged - droppedUnbindable < 0 ? 0 : rows.length - staged - droppedUnbindable}; resolver-backed/unbound/untyped classes not imported — Task-491/492 verdicts)`);
      // Task 632: record the marker so every SUBSEQUENT boot skips the whole
      // vendor read/decompress/scan (fail-open: a marker write failure just
      // means the legacy guard runs next boot). Row-stamp re-stamps by later
      // captures stay inside the same 0.9× slack the legacy guard used.
      if (staged > 0 && state.schemaReady && state.metaReady && state.pool) {
        try {
          await state.pool.query(
            `INSERT INTO antarctica_meta (key, val) VALUES ($1, $2)
             ON CONFLICT(key) DO UPDATE SET val = $2`,
            [SEED_MARKER_KEY, JSON.stringify({ tag: SEED_SRC_TAG, expected, staged, at: new Date().toISOString() })]);
        } catch { /* fail-open */ }
      }
      try { vendor.close(); } catch { }
    } finally {
      try { await fs.promises.unlink(tmp); } catch { }
    }
    return imported;
  } catch (e) {
    state.lastError = `seed: ${String(e?.message || e).slice(0, 120)}`;
    return 0; // fail-open — the seed must never affect boot or serving
  }
}

function stats() {
  return {
    enabled: enabled(),
    schemaReady: state.schemaReady,
    lastError: state.lastError,
    captured: state.captured,
    capturedRows: state.capturedRows,
    ingested: state.ingestCalls,
    ingestedRows: state.ingestedRows,
    writesOk: state.writesOk,
    writesFailed: state.writesFailed,
    queries: state.queries,
    queryHits: state.queryHits,
    memContents: memStore.size,
    maxRows: MAX_ROWS,
    ttlMs: ROW_TTL_MS,
  };
}

module.exports = { capture, query, ingestRows, cleanupExpired, warm, stats, listDirSources, seedFromVendorDb, seedLocateSeasonEpisode, seedTranslateOnePace, PD_FILE_URL_RE, qualityOf, nameOf };
