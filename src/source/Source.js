// src/source/Source.js

import { CountryCode } from '../types.js';
import { NotFoundError } from '../error/index.js';
import { createHash } from 'node:crypto';

// R14-02 (run-14, HIGH: source-result-cache-config-blind-cross-user-credentials):
// the memory-tier sourceResultCache keyed on source+title ONLY, so a per-user
// credential-bearing resolve (the Task-348 febbox_ui_token Cookie that Aether /
// Cinecat / 2Peckle ride into requestHeaders → behaviorHints.proxyHeaders) was
// served to a DIFFERENT user's /stream within the TTL — user B's cards carried
// user A's `Cookie: ui=<jwt>`. (The durable Turso tier was identity-scoped by
// run-5; this memory tier never was.) The cache key now carries the request's
// CONFIG IDENTITY — ctx.configIdentity (`sync:<sid>` on store-scoped routes,
// else a stable sha1 of the normalized config values), the same scoping
// StreamResolver's dedup already rides — so distinct configs never share rows.
// Anonymous config-less requests still share the `cfg:unknown` bucket (nothing
// credential-bearing can differ between them). Same identity = same credentials
// = same row: cross-user leakage is structurally impossible, and identical
// configs still dedupe/hit exactly as before.
function cacheIdentityOf(ctx) {
  const ident = String(ctx?.configIdentity || '').trim();
  if (ident) return ident.replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 80);
  // routes that never set configIdentity (defensive): hash the addonConfig
  // values the same way configIdentityFor does, so two different per-user
  // configs still never share a row.
  const cfg = ctx?.addonConfig;
  if (cfg && typeof cfg === 'object') {
    try {
      const keys = Object.keys(cfg).sort();
      const stable = keys.map((k) => `${k}\u0000${String(cfg[k])}`).join('\u0001');
      return `cfg:${createHash('sha1').update(stable).digest('hex').slice(0, 20)}`;
    } catch { /* fall through */ }
  }
  return 'cfg:unknown';
}

const DOMAINS_JSON_URL = 'https://raw.githubusercontent.com/Anshu78780/json/main/providers.json';
const DOMAINS_JSON_TTL = 4 * 60 * 60 * 1000;
const BASE_URL_CACHE_TTL = 4 * 60 * 60 * 1000;
const DEAD_DOMAIN_TTL = 24 * 60 * 60 * 1000;

const sourceResultCache = new Map();
// In-flight dedupe (Task 43): while the client-budget partial response keeps
// sources resolving in the BACKGROUND, a new request for the same title must
// NOT start a second identical scrape — on Render's 0.1 CPU the duplicate
// halves the throughput of BOTH and delays the cache warm-up. Concurrent
// callers share one promise; it is removed on completion so the 15s empty /
// 5min filled result-cache rules still apply on the next request.
const inflightHandles = new Map();
const baseUrlCache = new Map();
const deadDomains = new Map();
let domainsJsonCache = null;
let domainsJsonTs = 0;

const firstFailureAt = new Map();
const FAILURE_EVICTION_WINDOW = 5 * 60 * 1000;
const evictionCallbacks = new Map();

// Task 438 (user: "only 4 sources are returning streams, 4khdhub, cinewave,
// hdhub4u, framex — check properly in production as a user to verify, don't
// guess"): the Task 69/70 empty-TTL LADDER (15s → 60s on consecutive empties)
// is the measured lockout behind that report class — production 2026-11-02,
// live on the hibernate-recovery boot (instance …-hibernate-…, bootAt
// 16:34:46): the wake-up round physically fits only the fast wave-0 deliverers
// (4khdhub/cinewave/hdhub4u/framex) inside the 35s hard-ship line; every other
// chain misses its window and its empty result enters the ladder. Each of the
// user's back-to-back refreshes then RE-RUNS the source under the background
// tail's contention, re-zeros it, climbs the streak, and re-arms a 60s skip —
// measured live: three plain /stream rounds returned 0 cards at 15-18s (all
// settled = cached-empty replay) while the SAME sources solo-probed 4-21 cards
// each, and only an 80s-quiet round converged (68 cards / 25 sources, then 96
// / 26 on the warm refresh). The ladder's upside (fewer zero-yield re-scrapes)
// is bounded by the hard-ship cut — the response ships at the budget
// regardless — while its downside (a contended zero skippes the source for
// 60s of the user's active refresh window, THREE reports of this class: Task
// 289, Task 391, today) is exactly the product. Flat 15s restored: every
// refresh within 15s re-runs the source, so the convergence the resolver
// already builds (background tail → per-source caches) is visible to the user
// after ONE refresh instead of being locked out for a minute. Failures are
// still never cached (Task 70 revert stands) and non-empty TTLs are untouched.
const EMPTY_RESULT_TTL_MS = 15_000;

export class Source {
  constructor() {
    this.ttl = 43200000; // 12h
    this.priority = 0;
    this.useOnlyWithMaxUrlsFound = undefined;
    this.domainKey = '';
  }

  // Static accessors for shared state used by ported sources
  static get deadDomains() { return deadDomains; }
  static get DEAD_DOMAIN_TTL() { return DEAD_DOMAIN_TTL; }
  static get evictionCallbacks() { return evictionCallbacks; }

  static recordFailure(domainKey) {
    if (!domainKey) return;
    const now = Date.now();
    const first = firstFailureAt.get(domainKey);
    if (!first) {
      firstFailureAt.set(domainKey, now);
      return;
    }
    if (now - first >= FAILURE_EVICTION_WINDOW) {
      baseUrlCache.delete(domainKey);
      firstFailureAt.delete(domainKey);
      const evictedHost = evictionCallbacks.get(domainKey)?.();
      if (evictedHost) deadDomains.set(evictedHost, Date.now());
    }
  }

  static isFailing(domainKey) {
    return firstFailureAt.has(domainKey);
  }

  static recordSuccess(domainKey) {
    if (!domainKey) return;
    firstFailureAt.delete(domainKey);
  }

  async handle(ctx, type, id) {
    // Cache key must include season + episode so S1E1 and S2E1 don't collide
    // R14-02: …and the CONFIG IDENTITY, so user A's credential-bearing cards
    // (febbox Cookie in proxyHeaders) can never be served to user B.
    const cacheKey = `${cacheIdentityOf(ctx)}_${this.id}_${id.id || id}${id.season ? `_S${id.season}_E${id.episode || 1}` : ''}`;
    const cached = sourceResultCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < cached.ttl) {
      return cached.data;
    }

    // In-flight dedupe: share the running scrape instead of double-fetching
    const running = inflightHandles.get(cacheKey);
    if (running) return running;

    const promise = this._handleUncached(ctx, type, id, cacheKey).finally(() => {
      inflightHandles.delete(cacheKey);
    });
    inflightHandles.set(cacheKey, promise);
    return promise;
  }

  async _handleUncached(ctx, type, id, cacheKey) {
    // Aggressive eviction to prevent OOM on Render's 512MB free tier.
    // Each cached source result can hold 10+ stream objects with URLs,
    // metadata, and titles — 100 entries can use 50+MB.
    // Task 225: trigger raised 40 → 240. The 74-source registry needs 74
    // entries for ONE title — at 40 the next title's resolve evicted the
    // previous title's warm entries mid-flight, so alternating two titles
    // (the user's actual pattern: open show → open episode list → open)
    // ran cold on every round. 240 entries ≈ 3 titles fully warm; raw
    // scrape results are KB-scale (the extracted cards are never cached
    // here), measured RSS headroom under the 440MB ceiling. The sweep
    // still drops expired entries first — the cap bounds only the worst case.
    if (sourceResultCache.size > 240) {
      const now = Date.now();
      for (const [key, val] of sourceResultCache) {
        if (now - val.ts > (val.ttl || 300000)) sourceResultCache.delete(key);
      }
    }

    let results;
    try {
      results = await this.handleInternal(ctx, type, id);
      Source.recordSuccess(this.domainKey);
    } catch (error) {
      if (error instanceof NotFoundError) {
        results = [];
      } else {
        Source.recordFailure(this.domainKey);
        // Task 70 REVERT of the Task 69 fix2 failure→empty cache — production
        // regression, user verdict: "you broke 4khdhub, desiflix, 2peckle and
        // other — not returning any 4K". Caching a FAILURE as an empty result
        // (even flat-60s) hides a slow-but-real source from EVERY refresh
        // within the window: under cold-title contention its scrape times out
        // → cached empty → the user's next refreshes all serve the empty
        // cache → the source looks dead while its upstream is fine (live
        // proof: 4khdhub scrape works perfectly from a clean network — 5 URLs
        // incl. 2×2160p in 2.5s — while production served cached empties).
        // The ORIGINAL repo caches nothing and re-runs every source on every
        // request; a transient failure there costs one round, never a
        // lockout. Errors are again UNCACHED (rethrow) — the resolver's
        // withTimeout catches them per-source, telemetry still records the
        // error, and the NEXT refresh retries fresh. /debug/source is
        // unaffected (calls handleInternal directly).
        throw error;
      }
    }

    // Cache empty results with a VERY short TTL (15s).
    // This prevents "cache poisoning" when a source transiently fails (e.g.
    // network blip, upstream timeout, rate-limit, CPU starvation under load).
    //
    // The previous 60s TTL was too long for Cinejoy — when the first request
    // after a cold start timed out (25s due to bundle parsing + handshake),
    // the empty result was cached for 60s, blocking all retries for a full
    // minute even though the scraper was now warm and could return streams
    // in 1-2s. With 15s, the user only needs to wait 15s for a retry.
    //
    // Non-empty results: 15min (Task 45, was 5min). Production evidence: the
    // user-visible "sources" window was limited to re-opens landing within
    // 5min of the first view — beyond that the per-source caches had expired
    // and the re-open went full-cold again (9-10 sources on Render 0.1 CPU),
    // even though stream definitions are stable far longer (direct file URLs,
    // ≥1h-signed tokens; tokened embeds re-resolve fresh per request anyway).
    // 15min triples the warm re-open window at ~negligible memory cost
    // (stream definitions are KB-scale; the >40-entry sweep still bounds the
    // map, and prewarm-relevant titles stay valid between 10min rotations).
    const isEmpty = !Array.isArray(results) || results.length === 0;
    // Task 69: adaptive empty TTL ladder (15s → 60s → 5min on consecutive
    // empty results for the same source+title; non-empty resets the streak).
    // Non-empty results: 15min cap — BUT a source may declare a SHORTER this.ttl
    // when its stream URLs die faster (AniKage 3min, the 5min token families,
    // MovieLinkBD ~5min CDN token rotation — Task 58). The hardcoded 15min
    // previously IGNORED this.ttl, so those sources served dead tokens from
    // cache for up to 15min (measured live: movielinkbd "FILE DELETED" 403s on
    // cards older than the rotation window). Math.min keeps every source with
    // ttl >= 15min exactly as before.
    let effectiveTtl;
    if (!isEmpty) {
      effectiveTtl = Math.min(this.ttl || 15 * 60 * 1000, 15 * 60 * 1000);
    } else {
      // Task 438: flat 15s — the ladder (15s → 60s → 5min → capped 60s) turned
      // contended zeros into 60s refresh-window lockouts (measured 0-card
      // replays; see the block comment above). An honest zero now costs one
      // re-scrape per 15s of ACTIVE refreshing — the pre-Task-69 behavior —
      // and a source that starts delivering again is visible on the very next
      // refresh with no streak memory in between.
      effectiveTtl = EMPTY_RESULT_TTL_MS;
    }
    sourceResultCache.set(cacheKey, { data: results, ts: Date.now(), ttl: effectiveTtl });
    return results;
  }

  async probeBaseUrl(ctx, fetcher, domainKey, fallbackCandidates) {
    const envOverride = process.env[`${domainKey.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_BASE_URL`];
    if (envOverride) return new URL(envOverride);

    const cached = baseUrlCache.get(domainKey);
    if (cached && Date.now() - cached.ts < BASE_URL_CACHE_TTL) return new URL(cached.url);

    // Try domains.json
    if (!domainsJsonCache || Date.now() - domainsJsonTs > DOMAINS_JSON_TTL) {
      try {
        domainsJsonCache = await fetcher.json(ctx, new URL(DOMAINS_JSON_URL));
        domainsJsonTs = Date.now();
      } catch { /* use cache or fallback */ }
    }

    if (domainsJsonCache) {
      const entry = domainsJsonCache[domainKey];
      const domainUrl = typeof entry === 'string' ? entry : entry?.url;
      if (domainUrl) {
        try {
          const hostname = new URL(domainUrl).hostname;
          const diedAt = deadDomains.get(hostname);
          const isDead = diedAt && Date.now() - diedAt < DEAD_DOMAIN_TTL;
          if (!isDead && await this.isDomainAlive(ctx, fetcher, domainUrl)) {
            baseUrlCache.set(domainKey, { url: domainUrl, ts: Date.now() });
            return new URL(domainUrl);
          }
        } catch { /* invalid URL */ }
      }
    }

    // Race fallback candidates
    try {
      const alive = fallbackCandidates.filter(c => {
        try {
          const hostname = new URL(c).hostname;
          const diedAt = deadDomains.get(hostname);
          if (diedAt && Date.now() - diedAt < DEAD_DOMAIN_TTL) return false;
          return true;
        } catch { return false; }
      });

      const candidates = alive.length > 0 ? alive : fallbackCandidates;
      const winner = await Promise.any(
        candidates.map(async (c) => {
          if (await this.isDomainAlive(ctx, fetcher, c)) return c;
          throw new Error('unreachable');
        })
      );

      const url = new URL(winner);
      baseUrlCache.set(domainKey, { url: url.href, ts: Date.now() });
      return url;
    } catch {
      for (const c of fallbackCandidates) {
        try { deadDomains.set(new URL(c).hostname, Date.now()); } catch {}
      }
      throw new NotFoundError();
    }
  }

  async isDomainAlive(ctx, fetcher, candidate) {
    try {
      await fetcher.head(ctx, new URL(candidate), { timeout: 4000 });
      return true;
    } catch (error) {
      if (error instanceof BlockedError) return true;
      if (error instanceof NotFoundError) return true;
      if (error instanceof HttpError) return true;
      if (error instanceof TooManyRequestsError) return true;
      if (error instanceof TooManyTimeoutsError) return true;
      return false;
    }
  }
}

// Import here to avoid circular deps
import { BlockedError, HttpError, TooManyRequestsError, TooManyTimeoutsError } from '../error/index.js';
