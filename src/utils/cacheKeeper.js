// src/utils/cacheKeeper.js
//
// Task 74 — IDLE CACHE KEEPER: makes "UptimeRobot keeps the instance awake"
// actually mean "users always open warm streams".
//
// THE PROBLEM (user report, Sep 2026): the user keeps the Render free service
// awake 24/7 with UptimeRobot pinging `/`, yet still sees cold-lottery first
// opens (few streams until refresh 2-5). Measured mechanism: UptimeRobot only
// keeps the PROCESS alive — the per-source stream caches (Source.handle,
// 15min TTL for non-empty results) expire regardless, and a `/` ping never
// warms them. Every open >15 min after the previous one is a full-cold round,
// and on the 0.1-CPU free tier cold rounds are a completion lottery at the
// 40s budget (Task 73). Spinning the instance down and up again has the same
// effect — the keep-alive removes the BOOT penalty but not the CACHE penalty.
//
// THE FIX: while the instance is IDLE, re-resolve the most recently requested
// titles through the EXACT resolver path (Source.handle → sourceResultCache),
// so the caches a real user request consults never go stale. After one warm
// pass, re-opening the title at ANY later time gets the converged warm-round
// card set on round 1.
//
// HARD SAFETY RULES (this module must never degrade a user request):
//   1. USER TITLES ONLY — it warms titles a real request actually opened
//      (LRU, max 5). No fixed catalog, no speculative scraping.
//   2. IDLE-GATED — a pass starts only after CACHE_KEEPER_IDLE_MS (3 min
//      default) with zero user /stream activity.
//   3. YIELDING — before every individual source start inside a pass, the
//      idle check re-runs: the moment a user request lands, no NEW keeper
//      sources start (in-flight ones finish; Source.handle's inflight-dedupe
//      shares work with the user's own resolve instead of duplicating it).
//   4. SAME PATH ONLY — it calls source.handle(), the same entry the resolver
//      uses: same single-flight, same caches, same failure contract
//      (Task 70: errors are never cached). No extractor/card/subs work —
//      that stage is per-request anyway; the expensive scrapes are what get
//      cached.
//   5. MEMORY-GATED — passes are skipped while RSS > 440MB (512MB free tier).
//   6. EXACT SCHEDULING PARITY — source selection/order comes from the
//      resolver's own exported orderSourcesForRequest() (same wave priority,
//      same movie anime-skip), so warmed caches == what a warm round uses.
//   7. Off-switch: CACHE_KEEPER=off disables everything (tick loop never
//      starts). The Task 54 "no boot-time prewarm" decision stands: nothing
//      here runs at boot or races boot-window requests — the first tick is
//      CACHE_KEEPER_IDLE_MS after the last user activity, never before.
//
// Telemetry: /health exposes cacheKeeper stats so the production effect is
// verifiable from outside (passes, warmed counts, yields, skips).
import { orderSourcesForRequest } from './StreamResolver.js';
// Task 616: the hot-key persistence rides the stream cache store's own DB
// pool (generic small kv rows — see streamCacheStore.saveKv). Import is lazy
// inside the persist/restore functions so CACHE_KEEPER=off installs never
// touch the store module.

const IDLE_MS = Math.max(30_000, parseInt(process.env.CACHE_KEEPER_IDLE_MS, 10) || 180_000);
const TICK_MS = Math.max(15_000, parseInt(process.env.CACHE_KEEPER_TICK_MS, 10) || 60_000);
const CONCURRENCY = Math.max(1, parseInt(process.env.CACHE_KEEPER_CONCURRENCY, 10) || 3);
const SOURCE_TIMEOUT_MS = Math.max(5_000, parseInt(process.env.CACHE_KEEPER_SOURCE_TIMEOUT_MS, 10) || 20_000);
const MAX_KEYS = 5;
const MEMORY_CEILING_MB = Math.max(300, parseInt(process.env.CACHE_KEEPER_MEMORY_CEILING_MB, 10) || 440);
// A pass stops starting new sources when the user came back this recently.
const YIELD_WINDOW_MS = 30_000;

const state = {
  started: false,
  enabled: process.env.CACHE_KEEPER !== 'off',
  hotKeys: new Map(), // key → { type, rawId, lastAt, lastWarmedAt, warmCount }
  lastUserActivityAt: 0,
  running: false,
  restored: 0,
  stats: {
    passes: 0, lastPassAt: 0, lastPassMs: 0, lastPassKey: '',
    lastPassWarmed: 0, lastPassResults: 0, lastPassYielded: false,
    lastPassErrors: 0, skippedBusy: 0, skippedActive: 0, skippedMemory: 0,
    startedAt: 0, lastPersistAt: 0, persistedCount: 0,
  },
};

// ── Task 616 HOT-KEY PERSISTENCE — the deploy-reboot cold-window fix.
// MEASURED problem class (the owner's Obsession report, 1.9.416 deploy):
// the hot-key LRU is process-local, so EVERY Render deploy wipes it and the
// keeper's tick found `hotKeys.size === 0` for the whole post-deploy window
// (production /health showed hotKeys:[] + passes:0 for 48 min after the
// boot that mattered most). The user's first open after a deploy therefore
// paid the full cold-lottery round exactly as if the keeper never existed.
// FIX: the LRU mirrors into a small kv row (7-day ttl, debounced 5s after
// each user request) and startCacheKeeper restores it — a post-deploy boot
// re-warms the owner's recently-opened titles on the first idle window and
// their next open is a warm converged round. Fail-open: store off / row
// absent / restore error = the pre-Task-616 memory-only behavior, byte-for-
// byte. Never blocks a user request (persistence is a detached timer).
const HOTKEYS_KV_KEY = '__keeper:hotkeys:v1';
const HOTKEYS_KV_TTL_MS = 7 * 24 * 3600 * 1000;
let persistTimer = null;

function schedulePersist() {
  if (persistTimer) return; // debounce: one write per 5s burst of requests
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistHotKeys().catch(() => {});
  }, 5000);
  if (persistTimer.unref) persistTimer.unref();
}

async function persistHotKeys() {
  if (!state.enabled || state.hotKeys.size === 0) return;
  try {
    const store = await import('./streamCacheStore.cjs');
    const list = [];
    for (const [key, v] of state.hotKeys) {
      list.push({ key, type: v.type, rawId: v.rawId, lastAt: v.lastAt, lastWarmedAt: v.lastWarmedAt || 0, warmCount: v.warmCount || 0 });
    }
    const ok = await store.saveKv(HOTKEYS_KV_KEY, list, HOTKEYS_KV_TTL_MS);
    if (ok) { state.stats.lastPersistAt = Date.now(); state.stats.persistedCount = list.length; }
  } catch { /* fail-open: memory-only keeper */ }
}

// Task 655: after the restore lands, the EAGER HYDRATE fires (detached,
// fail-open) — parseId (the same TmdbId/ImdbId parse the boot passes to the
// keeper) turns each restored rawId into the resolver's EXACT content-key
// tail (`${parsed.id}${parsed.season ? `:S${season}:E${episode||1}` : ''}`),
// and the store's eagerHydrateFromDb loads every install scope's FRESH rows
// for those titles into the process-local tier. Task 54 stands: no live
// resolves, no probes — only the SELECT+revive the first request would run
// anyway, moved out of the user's first round into the idle boot window
// (Task 654 measured: bare boot 386 ticks, the eager leg is bounded).
async function restoreHotKeys(logger, parseId) {
  if (!state.enabled) return;
  try {
    const store = await import('./streamCacheStore.cjs');
    const list = await store.loadKv(HOTKEYS_KV_KEY);
    if (!Array.isArray(list) || !list.length) return;
    let restored = 0;
    const eagerPairs = [];
    for (const e of list.slice(0, MAX_KEYS)) {
      if (!e || typeof e !== 'object' || !e.key || !e.type || e.rawId == null) continue;
      const liveNow = state.hotKeys.has(e.key);
      if (!liveNow) {
        state.hotKeys.set(e.key, {
          type: String(e.type),
          rawId: String(e.rawId),
          lastAt: Number(e.lastAt) || Date.now(),
          lastWarmedAt: Number(e.lastWarmedAt) || 0,
          warmCount: Number(e.warmCount) || 0,
        });
        restored++;
      }
      // Task 655: a key that a THIS-BOOT request already re-minted skips the
      // hot-key restore but STILL hydrates — its mem rows are the live flush
      // (fresher ts) and memSave's per-source set cannot regress it: the
      // eager rows carry their original (older) ts and the live flush landed
      // BEFORE the eager SELECT read the same rows back. Hydrate EVERY
      // restorable key.
      if (parseId) {
        try {
          const parsed = parseId(String(e.type), String(e.rawId));
          if (parsed && parsed.id != null) {
            eagerPairs.push({
              type: String(e.type),
              suffix: `${parsed.id}${parsed.season ? `:S${parsed.season}:E${parsed.episode || 1}` : ''}`,
            });
          }
        } catch { /* unparseable rawId — skip its eager leg, keep the restore */ }
      }
    }
    state.restored = restored;
    if (restored > 0) logger.log(`[cache-keeper] restored ${restored} hot key(s) from the persisted store — the post-deploy idle window re-warms them`);
    // Task 655: the eager leg — detached, bounded, fail-open; the honest
    // counts land in the store's stats().eager (via /debug/streamcache) and
    // in this one log line.
    if (eagerPairs.length) {
      store.eagerHydrateFromDb(eagerPairs)
        .then((r) => {
          if (r.entries > 0) logger.log(`[cache-keeper] eager hydrate: ${r.keys} key(s) / ${r.entries} bundle(s) / ${(r.bytes / 1024).toFixed(0)}KB from the durable store — the post-deploy first open answers mem-first, no Turso coin-flip`);
        })
        .catch(() => {});
    }
  } catch { /* fail-open: memory-only keeper */ }
}

export function recordUserRequest(type, rawId) {
  if (!state.enabled) return;
  state.lastUserActivityAt = Date.now();
  const key = `${type}:${rawId}`;
  const prev = state.hotKeys.get(key);
  if (prev) {
    prev.lastAt = Date.now();
    state.hotKeys.delete(key);
    state.hotKeys.set(key, prev); // LRU refresh
  } else {
    state.hotKeys.set(key, { type, rawId, lastAt: Date.now(), lastWarmedAt: 0, warmCount: 0 });
    schedulePersist(); // Task 616: mirror the new hot key into the persisted store
    if (state.hotKeys.size > MAX_KEYS) {
      // evict least-recently-requested
      let oldestKey = null, oldestAt = Infinity;
      for (const [k, v] of state.hotKeys) {
        if (v.lastAt < oldestAt) { oldestAt = v.lastAt; oldestKey = k; }
      }
      if (oldestKey) state.hotKeys.delete(oldestKey);
    }
  }
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`keeper: ${label} timeout ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function rssMb() {
  try { return process.memoryUsage().rss / 1048576; } catch { return 0; }
}

async function runPass(entry, { sources, parseId, logger, hostUrl }) {
  const t0 = Date.now();
  let parsedId = null;
  try {
    parsedId = parseId(entry.type, entry.rawId);
  } catch { parsedId = null; }
  if (!parsedId) return;

  const ctx = {
    hostUrl: new URL(hostUrl),
    id: 'cache-keeper',
    ip: '127.0.0.1',
    config: { multi: 'on', en: 'on' },
  };
  const scheduled = orderSourcesForRequestSafe(sources, entry.type);

  let warmed = 0, results = 0, errors = 0, yielded = false;
  let idx = 0;
  const worker = async () => {
    while (true) {
      const my = idx++;
      if (my >= scheduled.length) return;
      if (Date.now() - state.lastUserActivityAt < YIELD_WINDOW_MS) {
        yielded = true;
        return; // stop starting new keeper sources — the user is back
      }
      const source = scheduled[my];
      try {
        const r = await withTimeout(source.handle(ctx, entry.type, parsedId), SOURCE_TIMEOUT_MS, source.id);
        warmed++;
        results += Array.isArray(r) ? r.length : 0;
      } catch {
        errors++; // Task 70 contract: errors are uncached — nothing poisoned
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, scheduled.length) }, worker));

  entry.lastWarmedAt = Date.now();
  entry.warmCount++;
  const s = state.stats;
  s.passes++; s.lastPassAt = Date.now(); s.lastPassMs = Date.now() - t0;
  s.lastPassKey = `${entry.type}:${entry.rawId}`;
  s.lastPassWarmed = warmed; s.lastPassResults = results;
  s.lastPassYielded = yielded; s.lastPassErrors = errors;
  logger.log(`[cache-keeper] pass ${entry.type} ${entry.rawId}: ${warmed} sources warmed, ${results} cached results, ${errors} errors, ${s.lastPassMs}ms${yielded ? ' (yielded to user)' : ''}`);
}

// Same scheduling source of truth as the resolver (exact wave order + movie
// anime-skip). StreamResolver does not import this module — no cycle.
function orderSourcesForRequestSafe(sources, type) {
  try { return orderSourcesForRequest(sources, type); }
  catch { return sources.slice(); }
}

export function startCacheKeeper({ sources = [], parseId, logger, hostUrl }) {
  if (!state.enabled) {
    logger.log('[cache-keeper] disabled (CACHE_KEEPER=off)');
    return;
  }
  if (state.started) return;
  if (typeof parseId !== 'function') {
    logger.log('[cache-keeper] not started: parseId callback missing');
    return;
  }
  state.started = true;
  state.stats.startedAt = Date.now();
  // Task 616: restore the persisted hot keys BEFORE the tick loop arms — the
  // first idle window after a deploy re-warms the owner's recently-opened
  // titles instead of sitting on an empty LRU (the measured post-deploy
  // cold-window class). Restore is async but never blocks: the tick no-ops
  // on an empty map until it lands.
  restoreHotKeys(logger, parseId).catch(() => {});
  logger.log(`[cache-keeper] armed: idle>${IDLE_MS / 1000}s, tick ${TICK_MS / 1000}s, concurrency ${CONCURRENCY}, per-source cap ${SOURCE_TIMEOUT_MS / 1000}s, rss ceiling ${MEMORY_CEILING_MB}MB`);
  const timer = setInterval(() => {
    const s = state.stats;
    if (state.running) { s.skippedBusy++; return; }
    if (state.hotKeys.size === 0) return;
    if (Date.now() - state.lastUserActivityAt < IDLE_MS) { s.skippedActive++; return; }
    if (rssMb() > MEMORY_CEILING_MB) { s.skippedMemory++; return; }
    // Oldest-warmed first; never-warmed (0) wins so a fresh hot key gets its
    // first pass immediately. Ties break toward the most recently requested.
    let entry = null;
    for (const v of state.hotKeys.values()) {
      if (!entry || (v.lastWarmedAt || 0) < (entry.lastWarmedAt || 0) ||
          ((v.lastWarmedAt || 0) === (entry.lastWarmedAt || 0) && v.lastAt > entry.lastAt)) {
        entry = v;
      }
    }
    if (!entry) return;
    state.running = true;
    runPass(entry, { sources, parseId, logger, hostUrl })
      .catch(() => {})
      .finally(() => { state.running = false; });
  }, TICK_MS);
  if (timer.unref) timer.unref(); // never keep the process alive for the keeper
}

// Task 337 (run-10, confirmed low health-cachekeeper-hotkeys): /health is a
// PUBLIC endpoint, and getCacheKeeperInfo() serialized the hot keys as
// `type:rawId` — rawId is the TITLE id (imdb/tmdb), i.e. which titles real
// users opened (viewing-activity disclosure) — plus stats.lastPassKey in the
// same shape. The run-5 redaction doctrine covered every other /health and
// /status surface but skipped this module. Fix: digest the per-title
// identifiers with a BOOT-RANDOM peppered sha256 (first 12 hex) — stable
// within the process (the operator can still correlate passes for the same
// title across /health polls, which is all keep-alive tuning needs) but not
// brute-forceable from a catalog keyspace and never carrying the raw id.
// Counts, timings and warm behavior are unchanged; the /health JSON SHAPE is
// unchanged (same field names, digested values) — zero client impact.
import crypto from 'crypto';
const KEEPER_ID_PEPPER = crypto.randomBytes(16).toString('hex');
function keeperDigest(type, rawId) {
  try {
    return crypto.createHash('sha256').update(`${KEEPER_ID_PEPPER}\u0000${type}:${rawId}`).digest('hex').slice(0, 12);
  } catch {
    return 'redacted';
  }
}

export function getCacheKeeperInfo() {
  return {
    enabled: state.enabled,
    running: state.running,
    idleMs: IDLE_MS,
    hotKeys: [...state.hotKeys.values()].map(v => ({
      key: `${v.type}:${keeperDigest(v.type, v.rawId)}`, lastAt: v.lastAt, lastWarmedAt: v.lastWarmedAt, warmCount: v.warmCount,
    })),
    stats: { ...state.stats, lastPassKey: state.stats.lastPassKey ? digestPassKey(state.stats.lastPassKey) : '' },
  };
}

// stats.lastPassKey arrives as `type:rawId` — digest the rawId part with the
// same pepper so both surfaces redact identically.
function digestPassKey(passKey) {
  const idx = String(passKey).indexOf(':');
  if (idx < 0) return keeperDigest('key', passKey);
  const type = String(passKey).slice(0, idx);
  return `${type}:${keeperDigest(type, String(passKey).slice(idx + 1))}`;
}
