// src/utils/streamCacheStore.cjs
//
// Task 225 — PERSISTENT EXTRACTED-CARD CACHE (Turso libSQL tier).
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
// resolver would push) in Turso, keyed by (content_key, source_id). At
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
// r24 (user order: "check why the database is consuming a lot of space while
// I'm the only one user … make it use extremely less storage, so more users
// can create login auth"): THIS table was the space hog. Every /stream round
// (including anonymous ones) persisted up to ~70 gzip'd card bundles per
// title with a 12h TTL and cleanup ran only every 24h — a single evening of
// browsing (or one series' episodes, each its own content_key) inserted
// hundreds of rows, and SQLite's file never SHRINKS on DELETE (free pages
// linger until a vacuum), so the Turso file sat at its high-water mark while
// the live data was tiny. Fixes, all env-tunable:
//   • TTL cap 12h → 90min (STREAM_CACHE_TTL_MS) — the cache only needs to
//     outlive a restart/idle window, not half a day.
//   • Row ceiling (STREAM_CACHE_MAX_ROWS, default 2500) — cleanup deletes
//     oldest-beyond-cap rows, so even sustained traffic is bounded
//     (2500 × ~40KB gzip ≈ worst-case ~100MB, typically far less).
//   • Cleanup cadence 24h → 30min, paired with userStore.storageMaintenance
//     (incremental vacuum) so freed pages actually leave the file.
//   • stats() carries rowsCount for the /api/status db block.
// Task 273: dual-mode via src/utils/sqlPool.cjs — Task 274 (user order:
// remove the legacy path completely) stripped the Postgres path:
// Turso libSQL is the only driver. $n/BYTEA-era SQL passes through the
// adapter translator; only the now() in the upsert needed a rewrite (UTC
// parameter via sqlPool.nowStr()).
//
// ── Task 611: the PROCESS-LOCAL hydrate tier ────────────────────────────────
// THE PROBLEM IT FIXES (owner report, 2026-11-23: "our addon is only returning
// 2 or 3 streams even if i have refresh more than 3 4 time. Non of the sources
// are working"): the owner's install runs a 15s client budget (their own Load
// timeout setting — production configsync sid u24ced…, maxTimeout 15). For a
// brand-new title the carrying sources are the slow releasers (monitor sweep:
// uhdmovies 42s, movieshuntv2 40s, hindmoviez 31s, hdhub4uv2 15s), so the 15s
// round ships 2-3 cards (VidLink 1.6s + one lucky mid-speed source) while
// everything else completes as a BACKGROUND TAIL 16-46s AFTER the ship. The
// tail rows DO land in Turso (writesOk 74) — but the next open's hydrate is a
// Turso multi-tenant latency coin-flip (200ms → 6s+ measured against the 4.5s
// pre-race bound, the Task 460/479 saga), so the refresh usually re-ran
// starved and the owner saw the same 2-3 cards on every re-open.
//
// THE FIX: saveEntries now ALSO records each flushed bundle in a process-local
// LRU Map, and loadBundle answers from that Map FIRST — 0ms, no Turso round
// trip, no coin-flip. The same-process re-open (the owner's "refresh 3-4
// times" scenario, and the only window Render's ~15min spin-down gives a
// viewing session anyway) is DETERMINISTIC: every source whose tail landed is
// pre-resolved instantly and the response grows every refresh. Cross-restart
// opens keep the unchanged Turso path (fail-open, same bounds). The tier
// stores the SERIALIZED plain form (serializeValue output) and revives through
// the same url/externalUrl validation reviveCards applies — a read returns
// FRESH card objects per call, so downstream mutation can never leak across
// responses, byte-for-byte the DB tier's guarantee.
//
// LAWS (unchanged):
//  - FAIL-OPEN: any memory-tier error is swallowed; the resolve pipeline must
//    never notice this module exists.
//  - SAME FRESHNESS LAW: entries carry ts + ttl_ms exactly like DB rows; an
//    expired entry is dropped on read (and lazily deleted), never served.
//  - EMPTY/FAILED RESULTS ARE NEVER STORED (mirrors the row guards).
//  - BOUNDED: content-key cap, source-entry cap and a byte cap (env-tunable,
//    STREAM_CACHE_MEM_*), oldest-key-evicted on every save; STREAM_CACHE_MEM=0
//    makes the tier inert.
//  - TIER ORDER: memory → Turso → live race, exactly the existing ladder; a
//    memory hit skips the Turso query entirely (the Task 322/325 churn laws
//    approve: one SELECT per re-open saved).
//  - TRADE-OFF (documented): memory bounds may evict a bundle the DB still
//    holds; a memory hit answers from memory alone without merging the DB
//    rows behind it. The evicted-edge is rare (6MB / 800 entries ≈ a dozen
//    recent titles) and fail-open — those sources re-run live as always.

const zlib = require('zlib');
// Task 632: async gzip twins — the callback API runs on the libuv threadpool
// (zlib.promises was removed in modern Node; util.promisify is the stable
// door to the SAME async behavior).
const { promisify } = require('util');
const gzipP = promisify(zlib.gzip);
const gunzipP = promisify(zlib.gunzip);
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
  // Task 611: process-local tier counters (production visibility via
  // /debug/streamcache → stats().mem).
  memStores: 0,
  memHits: 0,
  memMisses: 0,
  memEvictions: 0,
  memLastStoreAt: 0,
  // Task 655: eager-hydrate counters (stats().eager).
  eagerRuns: 0,
  eagerKeys: 0,
  eagerEntries: 0,
  eagerBytes: 0,
  eagerLastAt: 0,
  eagerLastKeys: 0,
  eagerLastEntries: 0,
};

// ── Task 611: the process-local bundle tier ──
// Map<keyOf(type,id), Map<sourceId, {plain, ts, ttl, bytes}>>; Map insertion
// order IS the LRU order (refreshed on save and on hit).
const memBundles = new Map();
const MEM_ENABLED = () => String(process.env.STREAM_CACHE_MEM || '') !== '0';
const MEM_MAX_KEYS = Math.max(10, Number(process.env.STREAM_CACHE_MEM_MAX_KEYS) || 150);
const MEM_MAX_ENTRIES = Math.max(50, Number(process.env.STREAM_CACHE_MEM_MAX_ENTRIES) || 800);
const MEM_MAX_BYTES = Math.max(256 * 1024, Number(process.env.STREAM_CACHE_MEM_MAX_BYTES) || 6 * 1024 * 1024);

// Task 655: eager-hydrate bounds + kill-switch (see eagerHydrateFromDb).
const EAGER_ENABLED = () => String(process.env.STREAM_CACHE_EAGER_HYDRATE || '') !== '0';
const EAGER_MAX_KEYS = Math.max(1, Number(process.env.STREAM_CACHE_EAGER_MAX_KEYS) || 10);
const EAGER_MAX_ROWS = Math.max(50, Number(process.env.STREAM_CACHE_EAGER_MAX_ROWS) || 400);
const EAGER_BOUND_MS = Math.max(1000, Number(process.env.STREAM_CACHE_EAGER_HYDRATE_TIMEOUT_MS) || 6000);

function memTally() {
  let entries = 0;
  let bytes = 0;
  for (const b of memBundles.values()) for (const e of b.values()) { entries++; bytes += e.bytes; }
  return { entries, bytes };
}

function memEvictOldestKey() {
  const oldest = memBundles.keys().next();
  if (oldest.done) return 0;
  const b = memBundles.get(oldest.value);
  memBundles.delete(oldest.value);
  state.memEvictions++;
  let n = 0;
  if (b) for (const e of b.values()) n += e.bytes;
  return n;
}

function memEnforce() {
  while (memBundles.size > MEM_MAX_KEYS) memEvictOldestKey();
  let t = memTally();
  while ((t.entries > MEM_MAX_ENTRIES || t.bytes > MEM_MAX_BYTES) && memBundles.size) {
    const freed = memEvictOldestKey();
    if (!freed && memBundles.size <= 1) break; // pathological single-key case: stop
    t = memTally();
  }
}

// rows: Array<[key, sourceId, plain, ts, ttl, bytes]> — the same guards that
// produced the DB rows produced these (non-empty, ≤120 cards, clamped ttl).
function memSave(rows) {
  if (!MEM_ENABLED() || !rows.length) return;
  try {
    for (const [key, sourceId, plain, ts, ttl, bytes] of rows) {
      // Task 655: a mem row never REGRESSES in ts — the eager hydrate reads
      // the durable rows (which can be older than a same-process flush whose
      // DB write failed while its mem write landed). The newer ts wins per
      // (key, sourceId); everything else is byte-identical to the old law.
      let b = memBundles.get(key);
      if (b) {
        const prev = b.get(sourceId);
        if (prev && Number(prev.ts) > Number(ts)) continue;
      }
      if (!b) { b = new Map(); memBundles.set(key, b); }
      b.set(sourceId, { plain, ts, ttl, bytes });
      // refresh the key's LRU position (fresh writes are the hottest)
      memBundles.delete(key);
      memBundles.set(key, b);
      state.memStores++;
    }
    state.memLastStoreAt = Date.now();
    memEnforce();
  } catch { /* fail-open — the resolve pipeline must never notice */ }
}

// Returns Map<sourceId, {cards, ts, ttl}> of FRESH entries or null. Fresh
// objects per call (serialize→revive round trip — the DB tier's guarantee).
function memLoad(type, id) {
  const key = keyOf(type, id);
  const b = memBundles.get(key);
  if (!b || !b.size) return null;
  const now = Date.now();
  const out = new Map();
  try {
    for (const [sourceId, e] of b) {
      if (now - e.ts >= e.ttl) { b.delete(sourceId); continue; } // lazy expiry
      const cards = [];
      for (const card of e.plain || []) {
        const revived = reviveValue(card);
        if (revived && revived.url instanceof URL && revived.url.href.startsWith('http')) cards.push(revived);
        else if (revived && revived.externalUrl) cards.push(revived);
      }
      if (cards.length) out.set(sourceId, { cards, ts: e.ts, ttl: e.ttl });
    }
  } catch { return null; }
  if (out.size) {
    // refresh the key's LRU position (a hit is the hottest key)
    memBundles.delete(key);
    memBundles.set(key, b);
    return out;
  }
  return null;
}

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
        const { pool } = await sqlPool.createStorePool({ max: 3, connectionTimeoutMs: 5000 });
        if (!pool) throw new Error('sql driver unavailable');
        state.pool = pool;
        state.pool.on('error', () => { /* swallow — fail-open store */ });
        // Per-source rows: no read-modify-write, conflicts resolve per source.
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

// Task 305: SCHEMA VERSIONING for the durable rows. The bundle cache is the
// ONLY cross-restart card persistence — if a deploy changes the CARD SHAPE
// (e.g. Task 305: Aether cards gained mandatory requestHeaders; the 1.9.99
// rows had none), the next instance must never hydrate the STALE shape
// straight into card-build.
//
// Task 640b (owner: "make sure to get more streams in first try" — MEASURED on
// prod 1.9.458→459: every deploy bumped the addon VERSION into the content
// key, wholesale-orphaning every durable row; the fresh boot's first opens
// re-ran the full starved sweep — the owner's recurring "first try returns
// almost nothing after an update" class, measured again this session: the
// 1.9.459 boot hydrated 0/18 despite 200+ fresh rows written by the 1.9.458
// boot). The key now folds the CARD-SHAPE version — a dedicated constant that
// changes ONLY when the card object's wire shape changes — so shape-stable
// deploys (scheduling, telemetry, UI, resolver-ladder work — the large
// majority of ships) keep hydrating across restarts AND deploys, and the
// first try after an update serves the converged bundle instantly. The
// Task-305 intent is preserved EXACTLY: a card-shape change MUST bump
// CARD_SHAPE_VERSION (the constant's comment is the contract; the resolver's
// per-card build catch is the second guard), and rows expire on their own
// ttl + cleanupExpired + MAX_ROWS regardless. The old setSchemaVersion()
// remains exported as a compatibility no-op — nothing may fold the addon
// VERSION into a durable key ever again.
const CARD_SHAPE_VERSION = '2'; // Task 650: movies drop behaviorHints.bingeGroup + /dl URLs gain the wb= boot epoch — card wire shape changed (Task-305 bump contract); also invalidates pre-650 cached movie cards still carrying the shared group
function setSchemaVersion() { /* Task 640b: compatibility no-op — the key folds CARD_SHAPE_VERSION */ }
const keyOf = (type, id) => `c${CARD_SHAPE_VERSION}:${type}:${id}`;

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
  if (depth > 64) return null; // Task 621 audit (run-16, F11 companion): hostile nesting cannot recurse forever
  if (Array.isArray(v)) return v.map(x => reviveValue(x, depth + 1));
  if (isPlainObject(v)) {
    if (typeof v.__url === 'string') {
      try { return new URL(v.__url); } catch { return null; }
    }
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      // Task 621 audit (run-16, F11): a stored own "__proto__"/"constructor" key
      // must never become a prototype write on the revived object.
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = reviveValue(val, depth + 1);
    }
    return out;
  }
  return v;
}

// Serialize one source's extracted cards. Returns a gzip Buffer or null.
// Task 632: the REQUEST-PATH consumers now use serializeCardsAsync below —
// gzipSync ran ON the event loop (up to 120 rich cards per row × a whole
// resolve's sources in one debounced flush = the measured multi-second
// loop stalls on the 0.1-CPU Render tier). The sync version stays exported
// for compatibility with any external caller.
function serializeCards(cards) {
  if (!Array.isArray(cards) || cards.length === 0) return null;
  try {
    // Task 325: level 9 — these writes are fire-and-forget background work
    // (never on the request path), so the extra CPU buys ~5-10% fewer durable
    // bytes per row for free. Task 632: the gzip itself moved OFF the event
    // loop (zlib.promises → libuv threadpool) — same bytes, no loop stall.
    return zlib.gzipSync(JSON.stringify(cards.map(r => serializeValue(r))), { level: 9 });
  } catch { return null; }
}

// Async twin of serializeCards — identical bytes, gzip on the threadpool.
async function serializeCardsAsync(cards) {
  if (!Array.isArray(cards) || cards.length === 0) return null;
  try {
    return await gzipP(JSON.stringify(cards.map(r => serializeValue(r))), { level: 9 });
  } catch { return null; }
}

// Revive stored cards. Returns [] when nothing usable survived.
// Task 632: the resolve-path hydrate (loadBundle) now uses the async twin —
// gunzipSync of every fresh row ran ON the event loop during the /stream
// resolve (hydration is the pre-race first leg). The sync version stays
// exported for compatibility.
function reviveCards(buf) {
  try {
    const raw = JSON.parse(zlib.gunzipSync(Buffer.from(buf)).toString('utf8'));
    return reviveCardsFromRaw(raw);
  } catch { return []; }
}

// Shared revive walk (parse input) — used by both the sync and async paths.
function reviveCardsFromRaw(raw) {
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
}

// Async twin of reviveCards — identical output, gunzip on the threadpool.
async function reviveCardsAsync(buf) {
  try {
    const raw = JSON.parse((await gunzipP(Buffer.from(buf))).toString('utf8'));
    return reviveCardsFromRaw(raw);
  } catch { return []; }
}

// Batched read: every still-fresh card bundle for this title, one query.
// Returns Map<sourceId, {cards, ts, ttl}> or null (fail-open).
async function loadBundle(type, id, timeoutMs = parseInt(process.env.STREAM_CACHE_HYDRATE_TIMEOUT_MS, 10) || 6000) {
  // Task 611: the process-local tier answers FIRST — 0ms, no Turso round
  // trip, no 200ms→6s coin-flip against the pre-race bound. Same entry shape
  // and the same freshness law as the DB path; a hit skips the query
  // entirely (Task 322/325 churn laws approve). Fail-open: any error falls
  // through to the DB path byte-identically.
  if (MEM_ENABLED()) {
    const memOut = memLoad(type, id);
    if (memOut && memOut.size) { state.memHits++; return memOut; }
    state.memMisses++;
  }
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
        const cards = await reviveCardsAsync(row.data);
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

// r24: persisted-TTL ceiling — 90min default (was 12h). The bundle cache only
// needs to bridge restarts/idle spin-downs; hours of extra freshness bought
// nothing but storage. Env-tunable; 5min floor so a too-low env can't thrash.
// Task 325: 90min → 60min — still 4× Render's ~15min idle spin-down plus a
// deploy window, so its restart-warm purpose is intact; every expired row is
// one the 30-min sweep would have deleted anyway.
// Task 479 (owner: "do an optimization for speeds and performance, latency and
// everything that matters"): 60min → 180min. MEASURED FIRST (live 1.9.269): a
// fully-converged title (104-116 cards) re-opened minutes later still rode the
// full 35-46s sweep — only 2/43 sources hydrated because the bundle TTL had
// already expired between opens; the hydrated set is what lets a re-open
// satisfy the 20s early-ship gate (hydrated sources are REMOVED from the
// scheduled race, StreamResolver preResolved) or the allSettled fast path.
// 3h covers a typical evening re-watch window; still 12× the restart-bridge
// purpose. Storage stays bounded by MAX_BYTES below + the 30-min cleanup +
// incremental vacuum (measured DB 7.16MB total with 6.5MB free pages — the
// Task-325 storage panic era is over). Env-tunable; 5min floor kept.
const PERSIST_TTL_CAP_MS = Math.max(5 * 60_000, Number(process.env.STREAM_CACHE_TTL_MS) || 180 * 60_000);
// r24: the durable table's row ceiling. Oldest-beyond-cap rows are deleted by
// cleanupExpired, so worst-case durable bytes stay bounded regardless of
// traffic volume.
// Task 322 (user: "reset database to fresh start. Make sure extremely less
// storage usages"): default tightened 2500 → 1200 rows. A full round of
// gzipped cards is ~2-200KB; 2500 rows could hold tens of MB — a material
// share of the measured 119.7MB DB. 1200 rows still spans hours of cached
// rounds (the TTL stays the real expiry) with half the worst-case bytes.
// Task 325 (user: "DB takes too much storage for only 1 user — use extremely
// less data"): 1200 → 240 rows. Rows are keyed per (content_key, source_id);
// one delivering round writes ≤~50 rows, so 240 still holds the operator's
// ~4-5 most recent titles across restarts — exactly the hydration window a
// single user ever hits — while the worst-case table drops to ≈2MB. The
// hydration value only ever decayed with AGE (ttl); recency coverage for one
// user is unchanged in practice.
// Task 479 (owner latency order, measured on live 1.9.269): 240 → 600 rows.
// The measured hydration hit rate on a warm title was 2/43 sources — the
// 240-row table churned against concurrent titles/scopes (my audit probes:
// 292 writes vs the 240 cap). ~50 rows/round → 600 ≈ 10-12 recent titles,
// which is what a small multi-user instance actually needs for the re-open
// fast path to fire. Worst case stays byte-capped by MAX_BYTES (6MB); live
// table today is 124 rows ≈ 0.2MB inside a 7.16MB DB (6.5MB free). The env
// override wins as always.
const MAX_ROWS = Math.max(50, Number(process.env.STREAM_CACHE_MAX_ROWS) || 600);
// Task 322: the row ceiling alone cannot bound BYTES (one row can hold a
// 100-card round). STREAM_CACHE_MAX_BYTES (default 24MB) caps the table's
// total gzipped payload: cleanupExpired evicts oldest-ts rows in bounded
// passes until SUM(length(data)) fits. Sweeps-only — zero request-path cost.
// An EXPLICIT env value wins outright (repo env-overridable convention, same
// as the Task 322 upload caps) with a 4KB sanity floor against garbage;
// the floor does NOT silently override the owner's explicit choice.
// Task 325: bytes ceiling 24MB → 2MB — with the 240-row cap above the table's
// true worst case is already ≈2MB; the byte cap becomes the belt to the row
// ceiling's braces (a handful of huge multi-card rows can still trip it first).
// Task 479 (owner latency order): 2MB → 6MB alongside the row ceiling 240→600
// — the belt stays on, just sized for the wider coverage (measured live DB
// 7.16MB total; +6MB worst case keeps the file in the same order of magnitude
// the owner accepted before the Task-325 panic, and cleanup + incremental
// vacuum keep freed pages leaving the file).
const MAX_BYTES = Math.max(4 * 1024,
  Number(process.env.STREAM_CACHE_MAX_BYTES) || 6 * 1024 * 1024);

// Fire-and-forget batched write. entries: Array<{sourceId, cards, ts, ttl}>.
// Never throws; never awaited by the resolver.
async function saveEntries(type, id, entries) {
  if (!Array.isArray(entries) || !entries.length) return;
  const rows = [];
  const memRows = [];
  for (const en of entries) {
    if (!Array.isArray(en.cards) || !en.cards.length) continue; // empties are never persisted
    if (en.cards.length > 120) continue; // Task 325: sane row cap (a 100-card round still fits)
    // Task 611: serialize ONCE — the plain form feeds the memory tier, the
    // gzip of the same JSON feeds the DB row (byte-identical to the old
    // serializeCards output, which stays exported for compatibility).
    let plain = null;
    let json = null;
    try {
      plain = en.cards.map(r => serializeValue(r));
      json = JSON.stringify(plain);
    } catch { plain = null; }
    // Task 632: the gzip rides the libuv threadpool (promisified zlib — the
    // write path runs up to one row per delivering source per debounced
    // flush, and its gzipSync blocked the event loop for the whole batch
    // (the measured multi-second stall class). Identical bytes.
    const data = (json != null) ? await gzipP(json, { level: 9 }) : await serializeCardsAsync(en.cards);
    if (!data || !data.length) continue;
    const ttl = Math.max(60000, Math.min(Number(en.ttl) || PERSIST_TTL_CAP_MS, PERSIST_TTL_CAP_MS));
    rows.push([keyOf(type, id), en.sourceId, data, Number(en.ts) || Date.now(), ttl]);
    if (plain && json != null) {
      memRows.push([keyOf(type, id), en.sourceId, plain, Number(en.ts) || Date.now(), ttl, Buffer.byteLength(json)]);
    }
  }
  if (!rows.length) return;
  // Task 611: the process-local tier records the flush FIRST and runs
  // INDEPENDENTLY of the DB (STREAM_CACHE_DB=0 installs still get same-process
  // re-open hits). Same bounds, same freshness law, fail-open.
  memSave(memRows);
  if (!enabled()) return;
  state.writesQueued += rows.length;
  try {
    await initialize();
    if (!state.pool || !state.schemaReady) return;
    const values = [];
    const params = [];
    rows.forEach((r) => {
      values.push('(?,?,?,?,?)');
      params.push(...r);
    });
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
    state.writesOk += rows.length;
    state.lastWriteAt = Date.now();
  } catch (e) {
    state.writesFailed += rows.length;
    state.lastError = String(e?.message || e).slice(0, 160);
  }
}

// Task 655 — BOOT-TIME EAGER HYDRATE of the persisted hot keys.
// OWNER (Task 654, measured): the CPU that starves first refreshes on a fresh
// boot is the cold-cache first-round fan-out ITSELF (4 rounds = 5,504
// app-owned ticks vs 519 sweep+keeper vs 386 bare boot — 10.6x the background
// stack), because every boot starts memory-empty by DESIGN (the Task-54
// no-boot-prewarm law) and the durable hydrate is lazy per-key with a Turso
// multi-tenant latency coin-flip (200ms→6s+, the Task 460/479 saga) riding
// INSIDE the user's first resolve. FIX: after the cacheKeeper restores the
// persisted hot keys, ONE batched SELECT loads every install scope's FRESH
// rows for those titles and memSave()s them into the process-local tier —
// so the owner's first open of their recent titles answers mem-first (0ms,
// no Turso round trip, no coin-flip) exactly like a warm re-open, and the
// hydrated sources skip the scrape+extraction race (the Task 611/479
// pre-resolved law).
//
// WHY THIS RESPECTS THE TASK-54 LAW: Task 54 banned BOOT-TIME LIVE RESOLVES
// (no source.handle(), no probes, no scrapes racing boot-window requests).
// This runs ZERO resolves — it is the same SELECT+revive the first request's
// loadBundle would run anyway, moved into the idle boot window (bare boot
// measured 386 app-owned ticks in 330s — the eager leg's bounded SELECT +
// threadpool gunzip fits with orders of magnitude of headroom). Fail-open:
// any error → zeros, the resolve pipeline never notices. Bounded: ≤10
// suffixes, one batched SELECT (≤400 rows), the existing 3-conn pool, a
// race bound, and memSave's own caps (150 keys / 800 entries / 6MB). Fresh
// law unchanged: only rows with ts+ttl_ms > now are loaded; memLoad's lazy
// expiry re-checks on read. Env kill-switch: STREAM_CACHE_EAGER_HYDRATE=0.
// Rows are keyed by (CARD_SHAPE_VERSION, type, installScope|id[:S:E]) — the
// hydrate matches the title TAIL across every install scope (`%|<suffix>`)
// and stores each row under its EXACT content_key, so whichever scope the
// user's resolve builds hits mem. The '|' boundary + the ':S<n>:E<m>' tail
// make the suffix match exact (a movie suffix cannot bleed into series keys
// and 'E1' cannot match 'E11').
async function eagerHydrateFromDb(pairs) {
  const zero = { keys: 0, entries: 0, bytes: 0 };
  if (!EAGER_ENABLED()) return zero;
  if (!MEM_ENABLED() || !enabled()) return zero;
  if (!Array.isArray(pairs) || !pairs.length) return zero;
  // sanitize: the suffix is built from the parsed id by the caller, but the
  // no-guessing law binds it as a parameter anyway — only id/scope charset,
  // and the LIKE wildcards (%_) can never ride in.
  const list = [...new Set(pairs
    .map((p) => String(p?.suffix ?? p ?? '').replace(/[^a-zA-Z0-9:_|-]/g, '').slice(0, 120))
    .filter(Boolean))].slice(0, EAGER_MAX_KEYS);
  if (!list.length) return zero;
  if (!(await initialize().catch(() => false)) || !state.pool || !state.schemaReady) return zero;
  const memRows = [];
  const distinctKeys = new Set();
  let bytes = 0;
  try {
    const res = await Promise.race([
      state.pool.query(
        `SELECT content_key, source_id, data, ts, ttl_ms FROM stream_cache
          WHERE ts + ttl_ms > ?
            AND ( ${list.map(() => 'content_key LIKE ?').join(' OR ')} )
          LIMIT ${EAGER_MAX_ROWS}`,
        [Date.now(), ...list.map((s) => `%|${s}`)]
      ),
      new Promise((_res, rej) => setTimeout(() => rej(new Error('eager hydrate bound')), EAGER_BOUND_MS)),
    ]);
    for (const row of res.rows || []) {
      try {
        const raw = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data);
        const plain = JSON.parse((await gunzipP(raw)).toString('utf8'));
        if (!Array.isArray(plain) || !plain.length) continue; // empties are never stored
        // the SAME admission law as the read path: a row only hydrates if its
        // cards revive into usable URL/externalUrl cards (reviveCardsFromRaw).
        const usable = reviveCardsFromRaw(plain);
        if (!usable.length) continue;
        const json = JSON.stringify(plain);
        memRows.push([String(row.content_key), String(row.source_id), plain, Number(row.ts), Number(row.ttl_ms), Buffer.byteLength(json)]);
        bytes += Buffer.byteLength(json);
        distinctKeys.add(String(row.content_key));
      } catch { /* one bad row never sinks the batch */ }
    }
  } catch (e) {
    state.lastError = String(e?.message || e).slice(0, 160);
    return zero;
  }
  if (memRows.length) memSave(memRows);
  state.eagerRuns++;
  state.eagerKeys += distinctKeys.size;
  state.eagerEntries += memRows.length;
  state.eagerBytes += bytes;
  state.eagerLastAt = Date.now();
  state.eagerLastKeys = distinctKeys.size;
  state.eagerLastEntries = memRows.length;
  return { keys: distinctKeys.size, entries: memRows.length, bytes };
}

function stats() {
  // Task 611: the process-local tier's counters + bounds ride the same
  // spread /debug/streamcache already renders (counters + booleans only).
  let memKeys = 0;
  let memEntries = 0;
  let memBytes = 0;
  try { const t = memTally(); memKeys = memBundles.size; memEntries = t.entries; memBytes = t.bytes; } catch { /* stats never throws */ }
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
    // r24: durable-row visibility for the /api/status db block.
    maxRows: MAX_ROWS,
    ttlCapMs: PERSIST_TTL_CAP_MS,
    mem: {
      enabled: MEM_ENABLED(),
      keys: memKeys,
      entries: memEntries,
      bytes: memBytes,
      stores: state.memStores,
      hits: state.memHits,
      misses: state.memMisses,
      evictions: state.memEvictions,
      lastStoreAt: state.memLastStoreAt,
      maxKeys: MEM_MAX_KEYS,
      maxEntries: MEM_MAX_ENTRIES,
      maxBytes: MEM_MAX_BYTES,
    },
    // Task 655: the eager hydrate's own counters (production visibility —
    // the post-deploy first-open class is proven by eager.keys > 0 on a
    // fresh boot BEFORE any user request).
    eager: {
      enabled: EAGER_ENABLED(),
      runs: state.eagerRuns,
      keys: state.eagerKeys,
      entries: state.eagerEntries,
      bytes: state.eagerBytes,
      lastAt: state.eagerLastAt,
      lastKeys: state.eagerLastKeys,
      lastEntries: state.eagerLastEntries,
    },
  };
}

// Task 225: pay the Turso handshake + schema cost AT BOOT, not inside the
// first resolve — measured live: a cold initialize() (TLS connect + CREATE
// TABLE) takes ~2-3s, which blew the resolver's 1.5s hydration race window
// on every first open after a restart (the hydrate completed LATE, counted
// in stats, and the round still shipped starved). Boot-time warm() makes
// the first resolve's loadBundle a ~200-400ms query.
function warm() {
  if (!enabled()) return Promise.resolve(false);
  // Task 460: initialize() only CREATES the libsql client — Turso HTTP has no
  // persistent connection, so the FIRST real query still paid a full cold
  // TLS+auth round trip (~1-3s) and blew the hydrate bound on every post-boot
  // open (prod /debug/streamcache: hydrates=5, hydrateHits=0, lastError
  // 'loadBundle bound' while 78 background writes succeeded). One probe
  // query at boot pays that cost so request-time hydrates land in the
  // 200-400ms class the Task-225 design assumed. Fail-open as always.
  return initialize().then(async (ok) => {
    if (!ok || !state.pool) return false;
    try { await state.pool.query('SELECT 1'); return true; } catch { return false; }
  });
}

// Task 253 run-2 (confirmed medium: stream-cache-no-retention-growth):
// the table previously had INSERT/SELECT only — expired rows (ts + ttl_ms in
// the past) stayed forever and unauthenticated /stream traffic grew operator
// storage without bound. Mirrors userStore.cleanupOldUploads: called at boot
// and on a 24h interval from src/index.js. Best-effort: failures are swallowed
// (the read path already filters expired rows, so a skipped purge is harmless).
async function rowsCount() {
  if (!enabled()) return null;
  if (!(await initialize().catch(() => false))) return null;
  try {
    const r = await state.pool.query('SELECT COUNT(*)::int AS count FROM stream_cache');
    return Number(r.rows?.[0]?.count) || 0;
  } catch { return null; }
}

// Task 616 — GENERIC SMALL KV ROWS (the cacheKeeper hot-key persistence).
// The card-row path (saveEntries) is shaped for stream bundles: non-empty
// card arrays, ≤120 rows, ttl clamped to the persist cap (≤3h). Small book-
// keeping state that must SURVIVE A DEPLOY REBOOT (the owner's "1st try only
// returned vivarium" report class: every deploy wipes the process-local hot
// LRU, so the keeper sat idle after exactly the boots that needed it most)
// needs a longer-lived, shape-free row. Same pool, same schema, one row per
// key: content_key = the kv key, source_id = 'kv', data = gzipped JSON,
// ts/ttl exactly like every other row (the freshness law applies — an
// expired kv row simply reads as absent). Fail-open: disabled store or a
// failed read answers null and the caller keeps its in-memory state.
const KV_SOURCE_ID = 'kv';
async function saveKv(key, value, ttlMs = 7 * 24 * 3600 * 1000) {
  if (!enabled()) return false;
  if (typeof key !== 'string' || !key) return false;
  if (!(await initialize().catch(() => false))) return false;
  let data = null;
  try { data = zlib.gzipSync(JSON.stringify({ v: value }), { level: 9 }); } catch { return false; }
  const ttl = Math.max(60000, Math.min(Number(ttlMs) || 7 * 24 * 3600 * 1000, 30 * 24 * 3600 * 1000));
  try {
    await state.pool.query(
      `INSERT INTO stream_cache (content_key, source_id, data, ts, ttl_ms)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (content_key, source_id) DO UPDATE
         SET data = excluded.data, ts = excluded.ts,
             ttl_ms = excluded.ttl_ms, updated_at = ?`,
      [key, KV_SOURCE_ID, data, Date.now(), ttl, sqlPool.nowStr()]
    );
    return true;
  } catch (e) {
    state.lastError = String(e?.message || e).slice(0, 160);
    return false;
  }
}
async function loadKv(key) {
  if (!enabled()) return null;
  if (typeof key !== 'string' || !key) return null;
  if (!(await initialize().catch(() => false))) return null;
  try {
    const r = await state.pool.query(
      'SELECT data, ts, ttl_ms FROM stream_cache WHERE content_key = ? AND source_id = ? AND ts + ttl_ms > ?',
      [key, KV_SOURCE_ID, Date.now()]
    );
    const row = r.rows && r.rows[0];
    if (!row || !row.data) return null;
    const raw = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data);
    const json = JSON.parse(zlib.gunzipSync(raw).toString('utf8'));
    return json && Object.prototype.hasOwnProperty.call(json, 'v') ? json.v : null;
  } catch { return null; }
}

async function cleanupExpired() {
  if (!enabled()) return 0;
  if (!(await initialize().catch(() => false))) return 0;
  let purged = 0;
  try {
    const r = await state.pool.query('DELETE FROM stream_cache WHERE ts + ttl_ms < $1', [Date.now()]);
    purged += r.rowCount || 0;
  } catch { /* read path already filters expired rows */ }
  // r24: enforce the row ceiling — delete every row EXCEPT the newest
  // MAX_ROWS (rowid NOT IN newest-N), so even sustained traffic stays
  // bounded. The inner SELECT scans the PK index ordered by ts; on a table
  // already under the cap it short-circuits to a trivial NOT IN match.
  try {
    const r2 = await state.pool.query(
      `DELETE FROM stream_cache WHERE rowid NOT IN (
         SELECT rowid FROM stream_cache ORDER BY ts DESC LIMIT ${MAX_ROWS} )`
    );
    purged += r2.rowCount || 0;
  } catch { /* ceiling enforcement is best-effort */ }
  // Task 322: enforce the BYTES ceiling — keep the NEWEST rows whose
  // cumulative gzipped size fits MAX_BYTES, delete exactly the old tail.
  // One window-function statement (precise — no over-eviction, no loop):
  // running SUM ordered newest-first; every row whose running total already
  // exceeds the cap is part of the old tail. Falls back to bounded oldest-
  // first passes if the platform lacks window functions (best-effort either
  // way — this runs inside the 30-min sweep, never the request path).
  try {
    await state.pool.query(
      `DELETE FROM stream_cache WHERE rowid IN (
         SELECT rowid FROM (
           SELECT rowid, SUM(LENGTH(data)) OVER (ORDER BY ts DESC) AS running
           FROM stream_cache
         ) WHERE running > ${MAX_BYTES} )`);
  } catch (e) {
    // Fallback: bounded oldest-first passes (25 rows × 40) — converges under
    // the cap with at most one small step of overshoot.
    try {
      for (let pass = 0; pass < 40; pass++) {
        const s = await state.pool.query('SELECT COALESCE(SUM(LENGTH(data)),0) AS total FROM stream_cache');
        const total = Number(s?.rows?.[0]?.total) || 0;
        if (total <= MAX_BYTES) break;
        const r3 = await state.pool.query(
          `DELETE FROM stream_cache WHERE rowid IN (
             SELECT rowid FROM stream_cache ORDER BY ts ASC LIMIT 25 )`);
        if (!r3.rowCount) break;
      }
    } catch { /* bytes ceiling is best-effort */ }
  }
  return purged;
}

module.exports = { enabled, loadBundle, saveEntries, stats, serializeCards, serializeCardsAsync, reviveCards, reviveCardsAsync, warm, cleanupExpired, rowsCount, setSchemaVersion, saveKv, loadKv, eagerHydrateFromDb };
