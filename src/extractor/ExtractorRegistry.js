// src/extractor/ExtractorRegistry.js

import { Format } from '../types.js';

// ─── Task 141: SELF-HOST PLAYABLE WRAPPER RESCUE (all sources) ─────────────
// Every source result URL enters ExtractorRegistry.handle (StreamResolver
// handleSource). A source that returns an ALREADY-WRAPPED self-host URL —
// /proxy, /range-proxy or /reanime-proxy on OUR OWN host — used to match NO
// extractor:
//   - dedicated extractors claim upstream hosts or nuvio-routed sourceIds only
//     (NuvioExtractor's /proxy passthrough is gated on NUVIO_ROUTED_SOURCE_IDS)
//   - ExternalUrl only claims when `includeExternalUrls` is configured — and
//     even then the card builder ships it as externalUrl (never a playable
//     url card) and ac.disableDirect filters it out entirely
//   - default config → `if (!extractor) return []` — SILENTLY DROPPED.
// Raflix(VidStorm)/IMDBPlay survived only because their sourceIds happen to
// sit in NUVIO_ROUTED_SOURCE_IDS; any source emitting self-host wrappers
// without that registration repeated the drop class (same family as the
// Task-25/48/110 hand-maintained-list silent-drop incidents).
// RESCUE: when NO DEDICATED extractor claims the URL (ExternalUrl does not
// count as dedicated), these wrappers pass through unchanged — they are
// already direct-playable, the proxy endpoints do the heavy lifting at
// playback time. Zero I/O, zero sourceId coupling, config-independent.
// Per-path shapes mirror the established passthrough outputs so rescued
// cards carry the same format/ttl semantics as the extractor-routed ones.
const SELF_HOST_WRAPPERS = [
  { test: (p) => p === '/proxy', format: Format.hls, label: 'Proxy', ttl: 1800000 },
  { test: (p) => p === '/range-proxy', format: Format.mp4, label: 'Proxy', ttl: 1800000 },
  // (/reanime-proxy wrapper REMOVED Task 264 with the ReAnime source.)
];

function matchSelfHostWrapper(ctx, url) {
  if (!ctx?.hostUrl || !url) return null;
  if (url.hostname !== ctx.hostUrl.hostname) return null;
  return SELF_HOST_WRAPPERS.find(w => w.test(url.pathname)) || null;
}

export class ExtractorRegistry {
  constructor(logger, extractors) {
    this.logger = logger;
    this.extractors = extractors;
    this.urlResultCache = new Map();
    // Task 177: lazyUrlResultCache REMOVED — it was written on every
    // successful extraction but never read anywhere in the repo (dead
    // unbounded Map holding full result arrays for the life of the
    // instance — a leak on the 512MB tier; its only "clear" lived inside
    // this.urlResultCache's overflow sweep, so quiet traffic never cleared it).
    this.inFlight = new Map();
  }

  async handle(ctx, url, meta = {}, allowLazy = false) {
    // Find ALL matching extractors (not just the first one) — if the first
    // extractor returns 0 results, we fall through to the next one.
    // This lets the EmbedResolver (generic fallback) handle URLs that
    // dedicated extractors (Voe, Mixdrop, VidSrc) fail to resolve.
    const matchingExtractors = this.extractors.filter(e => e.supports(ctx, url, meta));
    let extractor = matchingExtractors[0];

    // Task 141: SELF-HOST WRAPPER RESCUE — fires ONLY when no DEDICATED
    // extractor claimed the URL. If a dedicated one did (NuvioExtractor for
    // nuvio-routed sourceIds, ReAnime for its own source), the normal flow
    // below stays byte-identical. ExternalUrl matching does NOT block the
    // rescue: with `includeExternalUrls` configured, ExternalUrl claimed
    // every unmatched URL and the card builder turned our own playable
    // /proxy wrappers into externalUrl cards (or dropped them under
    // disableDirect) — both lose a playable stream.
    const selfHostWrapper = matchSelfHostWrapper(ctx, url);
    if (selfHostWrapper && !matchingExtractors.some(e => e.id !== 'external')) {
      this.logger.info(`Self-host wrapper passthrough (Task 141): ${url.pathname} → ${selfHostWrapper.label}`);
      return [{
        url,
        format: selfHostWrapper.format,
        label: selfHostWrapper.label,
        ttl: selfHostWrapper.ttl,
        meta: { ...meta, extractorLabel: selfHostWrapper.label },
      }];
    }

    // Fallback: if no URL-matched extractor but meta.vidking is present
    // (with a TMDB ID), route to the VidKing extractor.
    if (!extractor && meta?.vidking?.tmdbId) {
      extractor = this.extractors.find(e => e.id === 'vidking');
      matchingExtractors.push(extractor);
    }

    // Also add VidKing as a fallback when meta.vidking IS present and
    // the matching extractors don't include it. This handles cases where
    // EmbedResolver matches but returns 0 (JS-rendered pages) — VidKing
    // uses the speedracelight API (TMDB-based) which doesn't need JS.
    if (meta?.vidking?.tmdbId && !matchingExtractors.some(e => e.id === 'vidking')) {
      const vidkingExt = this.extractors.find(e => e.id === 'vidking');
      if (vidkingExt) matchingExtractors.push(vidkingExt);
    }

    if (!extractor) return [];

    const normalizedUrl = extractor.normalize(url);
    const canonicalUrl = await extractor.normalizeAsync(ctx, normalizedUrl);
    // R14-24 rider (run-14 wave 4): when the meta carries per-user request
    // headers (the febbox ui Cookie Aether/DirectStream cards ride), the cache
    // key MUST be scoped by ctx.configIdentity — the exact R14-02 fix one
    // tier up (Source.js sourceResultCache). Without it, identity B resolving
    // the same canonical URL inside the TTL window received identity A's
    // cached results VERBATIM (fixture-proven), including A's Cookie, which
    // then ships on B's cards as behaviorHints.proxyHeaders. Sources WITHOUT
    // requestHeaders keep the old key byte-for-byte (zero honest-path
    // change, zero extra dials); requestHeaders-carrying identities get their
    // own cache/in-flight slot, so a shared URL costs one dial per identity
    // instead of leaking credentials across principals.
    const identityScope = meta?.requestHeaders && ctx?.configIdentity ? `__ci_${ctx.configIdentity}` : '';
    const cacheKey = `${extractor.id}_${canonicalUrl.href}${extractor.cacheVersion ? `_${extractor.cacheVersion}` : ''}${meta?.sourceId ? `__${meta.sourceId}` : ''}${identityScope}`;

    // Check cache
    const cached = this.urlResultCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < cached.ttl) {
      return cached.results;
    }

    // Aggressive eviction to prevent OOM on Render's 512MB free tier.
    // Each cached extraction result holds URL objects + metadata — 200
    // entries can use 30+MB. Evict at 80 entries (was 200).
    if (this.urlResultCache.size > 80) {
      const now = Date.now();
      for (const [key, val] of this.urlResultCache) {
        if (now - val.ts > (val.ttl || 300000)) this.urlResultCache.delete(key);
      }
    }

    // Check in-flight
    const existing = this.inFlight.get(cacheKey);
    if (existing) return existing;

    const extractionPromise = (async () => {
      // Try the first matching extractor
      this.logger.info(`Extract ${url.href} using ${extractor.id}`);
      let results = await extractor.extract(ctx, normalizedUrl, { extractorId: extractor.id, ...meta });
      let successResults = results.filter(r => !r.error);

      // If the first extractor returned 0 results, try the next matching
      // extractors (EmbedResolver fallback). This handles cases where the
      // dedicated extractor (Voe, Mixdrop, VidSrc) can't resolve the URL
      // because the page structure has changed.
      if (successResults.length === 0 && matchingExtractors.length > 1) {
        for (let i = 1; i < matchingExtractors.length; i++) {
          const nextExt = matchingExtractors[i];
          this.logger.info(`Fallback: trying ${nextExt.id} for ${url.href}`);
          try {
            const nextResults = await nextExt.extract(ctx, normalizedUrl, { extractorId: nextExt.id, ...meta });
            const nextSuccess = nextResults.filter(r => !r.error);
            if (nextSuccess.length > 0) {
              results = nextResults;
              successResults = nextSuccess;
              break;
            }
          } catch (e) {
            // Continue to next extractor — r19 audit fix: log the reason so a
            // dead fallback extractor stops being invisible in diagnosis.
            this.logger?.warn?.(`fallback extractor ${extractor?.id || '?'} failed on ${url.href.slice(0, 80)}: ${e?.message || e}`);
          }
        }
      }

      if (successResults.length > 0) {
        const minTtl = Math.min(...successResults.map(r => r.ttl));
        this.urlResultCache.set(cacheKey, { results: successResults, ts: Date.now(), ttl: minTtl });
      }

      return results;
    })();

    this.inFlight.set(cacheKey, extractionPromise);
    try {
      return await extractionPromise;
    } finally {
      this.inFlight.delete(cacheKey);
    }
  }

  buildExtractUrls(ctx, urlResults, canonicalUrl) {
    return urlResults.map((urlResult, index) => {
      const extractUrl = new URL(`/extract/`, ctx.hostUrl);
      extractUrl.searchParams.set('index', `${index}`);
      extractUrl.searchParams.set('url', canonicalUrl.href);
      return { ...urlResult, url: extractUrl };
    });
  }
}
