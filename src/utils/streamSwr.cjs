'use strict';
// ── Task 480: the in-memory stale-while-revalidate (SWR) stream response cache ──
// The final latency lever authorized by the owner after the Task 479 audit
// ("HONEST BOTTOM LINE: … Going further (in-memory stale-while-revalidate
// response cache) is real surgery on the hottest path — deliberately NOT
// taken under the 'don't break anything' rule.").
//
// WHAT IT DOES. A re-open of a recently-converged title (same install
// identity + same type/id + same host + same source set) is answered
// INSTANTLY from process memory with the previous converged response while
// ONE background revalidation re-runs the normal resolver and replaces the
// stored copy. The 30-40s resolve round disappears from the re-open path the
// way the durable hydration layer (streamCacheStore) could never do alone —
// hydration only shortens the race, the gates and Turso variance still
// governed the wall time (measured 32-36s all audit day).
//
// WHAT IT NEVER DOES (the don't-break laws, each enforced in code):
//  • Task 641 AMENDMENT to the Task-69 starved law: a starved/partial round
//    WITH CARDS is now admitted as STALE-ONLY material (`staleOnly: true`) —
//    it never serves fresh (lookup kind is always 'stale', noteServe always
//    schedules the single background revalidation, and the serve header stays
//    the entry's own 'no-store' so the CLIENT never caches a partial set —
//    the Task-69 client law is intact). MEASURED WHY (prod 1.9.460,
//    2026-11-29): with the current fleet + the monitor-down gate + the
//    hard-ship cut, swr stats read misses 161 / hits 0 / skippedNoStore 142 —
//    virtually every round is partial, nothing is EVER stored, so every
//    refresh re-runs the full 35-38s resolve and the owner's refresh loop
//    (R1 fewer streams → R2 timeout → R3 few sources → R4 timeout → R5 same)
//    has no instant answer and the Task-572 busy-429 last-known-good has no
//    material. Stale-only admission turns R2+ into instant serves + one
//    bounded background revalidation that converges the entry. Fully
//    converged (allSettled) rounds keep storing with their public TTL exactly
//    as before; empty rounds are still never stored.
//  • NEVER caches an empty round — an honest-empty response must not freeze
//    the user out of streams a retry would find (transient egress blips).
//  • NEVER stores a `no-store` header decision — a config written <90s ago
//    (the Task-166 freshness window) answers no-store and is not stored.
//  • NEVER breaks first opens — no entry means the byte-identical pre-480
//    path, untouched. STREAM_SWR_DISABLED=1 makes the whole module inert.
//  • NEVER goes unbounded — entry-count cap, per-entry byte cap and a total
//    byte cap (oldest-evicted), the same size-guard doctrine as every
//    module-level Map in this repo.
//  • NEVER serves past the age ceiling — entries older than
//    STREAM_SWR_MAX_AGE_MS are misses (deleted), never served.
//
// INVALIDATION. Sync installs key on the store entry's `updatedAt` (churned
// by every save, per-sid, zero plumbing — a save mints new keys and old
// entries age out); query/segment installs key on the normalized-config
// identity hash, which changes whenever the settings change. Both make a
// config write unreachable-cache by construction.
//
// TELEMETRY. /debug/streamcache carries `swr` stats; every serve/store logs
// one line. No response bytes change (no new headers on served responses).

const crypto = require('crypto');

function envNum(v, dflt) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : dflt;
}

const DEFAULTS = {
  disabled: false,
  maxAgeMs: envNum(process.env.STREAM_SWR_MAX_AGE_MS, 180 * 60 * 1000), // 180min — matches the durable STREAM_CACHE_TTL_MS ceiling
  maxEntries: envNum(process.env.STREAM_SWR_MAX_ENTRIES, 40),
  // Task 641-r2: the old 1.5MB entry cap silently refused the RICH 4K catalog
  // class — measured on prod 1.9.461: a 77-card Call-of-the-Wild round
  // serializes to 5.00MB (rich meta per card: quality chains, filenames,
  // sizes), so every store of the owner's own failing title hit skippedSize=3
  // and the instant-serve cure never engaged for exactly that title. The
  // entry cap rises to 8MB (fits the 5MB class + headroom) and the pool cap
  // 8MB → 32MB (still strictly bounded — enforceBounds evicts oldest-first —
  // and ~8% of the observed 400MB RSS). env-tunable as before.
  maxEntryBytes: envNum(process.env.STREAM_SWR_MAX_ENTRY_BYTES, 8_000_000),
  totalBytes: envNum(process.env.STREAM_SWR_TOTAL_BYTES, 32 * 1024 * 1024),
  refreshCooldownMs: envNum(process.env.STREAM_SWR_REFRESH_COOLDOWN_MS, 60_000),
};

function createStreamSwr(overrides = {}) {
  const opts = { ...DEFAULTS, ...overrides };
  if (process.env.STREAM_SWR_DISABLED === '1') opts.disabled = true;

  const entries = new Map(); // key → { streams, ccHeader, maxAgeSec, storedAt, bytes, refreshes }
  const inflight = new Map(); // key → Promise (single-flight background revalidation)
  const cooldown = new Map(); // key → epoch ms of the last FAILED refresh
  const stats = {
    enabled: !opts.disabled,
    hits: 0, staleServes: 0, misses: 0, stores: 0,
    skippedPartial: 0, skippedEmpty: 0, skippedNoStore: 0, skippedSize: 0,
    refreshes: 0, refreshFails: 0, refreshDeduped: 0, refreshCool: 0,
    evictions: 0, lastStoreAt: 0, lastHitAt: 0, lastError: '',
  };

  const now = () => (typeof opts.now === 'function' ? opts.now() : Date.now());

  function keyFor(parts) {
    return crypto.createHash('sha1').update(parts.map((p) => String(p == null ? '' : p)).join('\u0000')).digest('hex');
  }

  function evictOldest() {
    const oldest = entries.keys().next();
    if (!oldest.done) {
      const e = entries.get(oldest.value);
      entries.delete(oldest.value);
      stats.evictions++;
      return e ? e.bytes : 0;
    }
    return 0;
  }

  function enforceBounds() {
    while (entries.size > opts.maxEntries) evictOldest();
    let total = 0;
    for (const e of entries.values()) total += e.bytes;
    while (total > opts.totalBytes && entries.size > 0) total -= evictOldest();
  }

  // Store a converged response. `payload.ccHeader` must be a public TTL form —
  // the no-store classes (starved, just-saved config) never enter the cache —
  // EXCEPT the Task-641 staleOnly admission: a no-store round that explicitly
  // carries `staleOnly: true` and non-empty streams stores as stale-only
  // material (never fresh, always revalidates; see the header law above).
  function store(key, payload) {
    if (opts.disabled) return false;
    try {
      const streams = payload && payload.streams;
      const ccHeader = payload && payload.ccHeader;
      const staleOnly = !!(payload && payload.staleOnly);
      if (!Array.isArray(streams) || streams.length === 0) { stats.skippedEmpty++; return false; }
      if (!staleOnly && (typeof ccHeader !== 'string' || !ccHeader.startsWith('public,'))) { stats.skippedNoStore++; return false; }
      const bytes = Buffer.byteLength(JSON.stringify({ streams }));
      if (bytes > opts.maxEntryBytes) { stats.skippedSize++; return false; }
      const prev = entries.get(key);
      entries.delete(key); // refresh to newest position
      entries.set(key, {
        streams, ccHeader,
        maxAgeSec: Number.isFinite(payload.maxAgeSec) ? payload.maxAgeSec : 150,
        storedAt: now(), bytes,
        refreshes: (prev && prev.refreshes) || 0,
        staleOnly: staleOnly || undefined,
      });
      stats.stores++;
      stats.lastStoreAt = Date.now();
      enforceBounds();
      return true;
    } catch (e) {
      stats.lastError = String((e && e.message) || e).slice(0, 80);
      return false;
    }
  }

  // hit.kind: 'fresh' (age ≤ client TTL → serve, no refresh needed), 'stale'
  // (serve + one background revalidate), or null (miss: absent, expired, or
  // disabled). Expired entries are deleted on sight.
  function lookup(key) {
    if (opts.disabled) { stats.misses++; return null; }
    const e = entries.get(key);
    if (!e) {
      // Task 621 audit (run-16, F7): an expired/absent entry must drop its
      // cooldown stamp too — the stamp only lazy-lived forever otherwise
      // (the r22-class slow leak on store-then-stale-then-failed keys).
      cooldown.delete(key);
      stats.misses++;
      return null;
    }
    const ageMs = now() - e.storedAt;
    if (ageMs > opts.maxAgeMs) {
      entries.delete(key);
      cooldown.delete(key); // Task 621 audit (run-16, F7): same law on the expiry path
      stats.misses++;
      return null;
    }
    const freshBoundMs = Math.min(e.maxAgeSec * 1000, opts.maxAgeMs);
    stats.hits++;
    stats.lastHitAt = Date.now();
    // Task 641: stale-only entries NEVER serve fresh — they are last-known-good
    // partial sets whose whole purpose is the instant serve + the background
    // revalidation that converges them.
    if (e.staleOnly) return { kind: 'stale', streams: e.streams, ccHeader: e.ccHeader, ageMs };
    return { kind: ageMs <= freshBoundMs ? 'fresh' : 'stale', streams: e.streams, ccHeader: e.ccHeader, ageMs };
  }

  // Called on EVERY swr-served request. Only a STALE hit fires the bounded
  // background revalidation (single-flight per key, skipped within the
  // post-failure cooldown, and a throwing refresh never touches the stored
  // entry — the old converged copy stays the honest best-known set). FRESH
  // hits are inside the response's own client-TTL window — revalidating them
  // would burn a full resolve round on every re-open (the measured e2e flaw:
  // an age-0s hit must not schedule a 30-40s resolve).
  function noteServe(key, refreshFn) {
    if (opts.disabled || typeof refreshFn !== 'function') return;
    const e = entries.get(key);
    if (!e) return;
    const ageMs = now() - e.storedAt;
    const freshBoundMs = Math.min(e.maxAgeSec * 1000, opts.maxAgeMs);
    // Task 641: stale-only entries always revalidate — they are never 'fresh'.
    if (!e.staleOnly && ageMs <= freshBoundMs) return; // fresh — the client-TTL window owns freshness here
    if (inflight.has(key)) { stats.refreshDeduped++; return; }
    const cdUntil = cooldown.get(key) || 0;
    if (Date.now() < cdUntil) { stats.refreshCool++; return; }
    const p = (async () => {
      stats.refreshes++;
      try {
        await refreshFn();
        cooldown.delete(key);
      } catch (err) {
        stats.refreshFails++;
        stats.lastError = String((err && err.message) || err).slice(0, 80);
        cooldown.set(key, Date.now() + opts.refreshCooldownMs);
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, p);
  }

  function clear(reason) {
    const n = entries.size;
    entries.clear();
    cooldown.clear();
    if (n && reason) stats.lastError = `cleared(${reason}) x${n}`;
    return n;
  }

  function currentStats() {
    let total = 0;
    for (const e of entries.values()) total += e.bytes;
    return { ...stats, entries: entries.size, totalBytes: total, inflight: inflight.size, maxAgeMs: opts.maxAgeMs, maxEntries: opts.maxEntries };
  }

  return { keyFor, store, lookup, noteServe, clear, stats: currentStats };
}

// Singleton for the server; tests build their own instances via the factory.
const singleton = createStreamSwr();

module.exports = singleton;
module.exports.createStreamSwr = createStreamSwr;
module.exports.DEFAULTS = DEFAULTS;
