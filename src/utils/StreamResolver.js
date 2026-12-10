// src/utils/StreamResolver.js

import bytes from 'bytes';
import { Format } from '../types.js';
import { getClosestResolution } from './resolution.js';
import { flagFromCountryCode, languageFromCountryCode } from './language.js';
import streamGate from './streamGate.cjs';
// Task 371: the SAME release-name parser the real AIOStreams engine runs
// (packages/core/src/parser/file.ts FileParser → getParsedFile wraps
// @viren070/parse-torrent-title). Reference fields like {stream.seasons}/
// {stream.episodes}/{stream.seasonPack}/{stream.year}/{stream.editions}/
// {stream.proper}… are populated FROM this parse on their cards; ours were
// registered but never stamped (the Task 371 token audit measured them
// null on every real card). Running the identical package here gap-fills
// meta.* so the formatter renders them — same tokens, same semantics.
import { parseTorrentTitle as pttParse } from '@viren070/parse-torrent-title';
// Task 96: seekGate — google-family targets get a 1KB-capped Range probe
// (fire-and-forget, verdict-cached); 'seekable' verdicts upgrade the card to
// the DIRECT url so the player gets google's native 206 (true fast seek).
import seekGate from './seekGate.cjs';
// Task 374: the native card builders moved VERBATIM to nativeCardBuilders.js
// (pure string work, no instance state — the preview endpoint already called
// them via .prototype.X.call(null)) so the browser preview bundle renders
// the byte-identical native lines from the same source. Delegation keeps the
// prototype methods (and every real-card call site) unchanged.
import { buildNativeName, buildNativeTitle } from './nativeCardBuilders.js';
// Task 524: the enrichMeta release-text fallback shares the scraper layer's
// ONE release-channel guard (releaseChannelFilename — extractor + junk rules
// + decode + cap in a single law) instead of re-implementing it — mirrors can
// never drift again. Cycle-safe: nuvioHelpers imports leaf utils only (verified
// — no utils file imports from ../source/, and utils/index.js does not
// re-export this module).
import { releaseChannelFilename } from '../source/nuvioHelpers.js';
// Task 54: playback-priority — background (post-budget) source starts yield
// to /proxy + /range-proxy traffic so players never queue behind scraping.
import playbackGate from './playbackGate.cjs';
// Task 137: REAL stream-metadata probe — HLS master manifests (bandwidth /
// resolution / codecs) + direct-file sizes (1-byte Range probe). Universal:
// every current and future source's stream URL is probeable, no id lists.
// Runs BETWEEN enrichMeta's title parse and the display-height fallback so
// REAL metadata wins over guesses; strictly fill-if-missing, fail-open.
import { probeMissingMeta } from './metaProbe.js';
// r14 wave-2 (R14-12): ship-boundary name policy for subtitle tracks — pure
// sync (zero added latency), same primitive the Task-343 stream-URL ship gate
// and the nuvioHelpers scraper→wrapper pass-through use.
import { isPublicHttpUrl } from './egress-guard.cjs';
// Task 90: passive per-source outcome recorder for the /status live page —
// synchronous Map write of primitives, no I/O (see utils/SourceStatus.js).
// Task 225: + productiveSourceIds — the learned wave-0 read side.
import { recordSourceOutcome, productiveSourceIds } from './SourceStatus.js';
// Task 225: persistent per-source stream cache (Turso tier) — cross-restart
// warm rounds. Fail-open everywhere; the resolve pipeline never notices.
const streamCacheStore = createRequire(import.meta.url)('./streamCacheStore.cjs');
// Task 489: Antarctica self-grown index — observes pixeldrain api/file finals
// in the extracted cards below (fire-and-forget capture; fail-open).
const antarcticaIndex = createRequire(import.meta.url)('./antarcticaIndex.cjs');
import { createRequire } from 'module';
// ─── Task 321: PROCESS-WIDE FULL-SWEEP SEMAPHORE (security audit run-1) ────
// Confirmed-high stream-sweeps-concurrent-resolves-unbounded: start-rate tiers
// cannot bound in-flight sweeps (240/min × ~40s hold = ~160 stacked sweeps).
// This module-level semaphore caps CONCURRENT full sweeps (sweeps = resolves
// that actually scheduled uncached sources; hydrated re-opens never queue —
// see the acquisition site inside _resolveInternal). Env hatches:
//   STREAM_RESOLVE_MAX_CONCURRENT (default 2, 0 disables the cap),
//   STREAM_RESOLVE_WAIT_MS (default 10000 bounded queue),
//   STREAM_RESOLVE_SAFETY_RELEASE_MS (default 180000 wedged-slot escape).
const SWEEP_MAX = Math.max(0, parseInt(process.env.STREAM_RESOLVE_MAX_CONCURRENT, 10) || 2);
const SWEEP_WAIT_MS = Math.max(0, parseInt(process.env.STREAM_RESOLVE_WAIT_MS, 10) || 10000);
const SWEEP_SAFETY_MS = Math.max(90_000, parseInt(process.env.STREAM_RESOLVE_SAFETY_RELEASE_MS, 10) || 180_000);
let sweepActive = 0;
const sweepWaiters = []; // { resolve, timer } — single-wake on release
const sweepSettleCheckers = new Set(); // per-resolve "all chains settled" hooks
// Task 650 — per-boot identity epoch for /dl URLs (see the wire site): constant
// for the life of one boot, rotates on every restart/redeploy.
const BOOT_EPOCH = Date.now().toString(36);
// Task 440: number of races currently inside their endgame quiet window (the
// final TAIL_ENDGAME_QUIET_MS before their hard-ship line). Draining tails
// consult this through effectiveCap() and drop to TAIL_CAP_ENDGAME chains so
// the racing loop's ship-gate timers stop being starved by convergence work.
let racesInEndgame = 0;

async function acquireSweepSlot(maxWaitMs) {
  if (SWEEP_MAX <= 0) return null; // env hatch: cap disabled
  // Task 637: the wait is now bounded by the CALLER's remaining user budget
  // (never below a 1s polite floor) — a short-budget resolve must not donate
  // its whole window to the queue (the measured 0-streams corner).
  const waitMs = Math.max(1000, Number.isFinite(maxWaitMs) ? Math.min(SWEEP_WAIT_MS, maxWaitMs) : SWEEP_WAIT_MS);
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (sweepActive < SWEEP_MAX) { sweepActive++; return null; }
    const left = deadline - Date.now();
    if (left <= 0) {
      // Task 637: return a MARKER, not an HTTP error — the caller decides
      // between the shared-dash fallback and the (now rare-rare) 429.
      return 'expired';
    }
    // Single-wake bounded wait: the ONLY wake sources are a real release
    // (sweepReleaseSlot pops one waiter) or this waiter's own deadline timer.
    // No polling loop, no quiet() re-wait — the Task 177 spin class is
    // structurally impossible here.
    await new Promise((resolve) => {
      const w = { resolve, timer: null };
      w.timer = setTimeout(() => {
        const i = sweepWaiters.indexOf(w);
        if (i >= 0) sweepWaiters.splice(i, 1);
        resolve();
      }, left);
      sweepWaiters.push(w);
    });
  }
}

function sweepReleaseSlot() {
  if (sweepActive <= 0) return;
  sweepActive--;
  const w = sweepWaiters.shift();
  if (w) { clearTimeout(w.timer); w.resolve(); }
}

// ─── Task 637 (user: "fix all the sources and configured addon to respect
// configured timeouts") — CROSS-ROUND CPU SHARE + BUDGET-BOUNDED QUEUE.
// Measured on prod 1.9.453 (STEPS tt14413964, this session): two concurrent
// full sweeps (2 users × 10 in-budget chains) oversubscribe the 0.1-CPU loop,
// ship-gate settle events land 7-16s late (owner walls 36.9-38.5s vs the
// 30s budget; 51-58s in the Task-635 merged rounds), and a 15s-budget resolve
// queued the FULL 10s SWEEP_WAIT_MS behind them — its race window collapsed
// to ~2-3s and the round shipped totalStreams 0 while 2 fast sources had
// already produced 4 cards. Three bounded repairs, all on the ONE shared
// scheduling path every adapter (present AND future) rides — the single
// source.handle site — so future sources inherit them automatically:
//   ① the queue wait is capped by the user's own remaining budget (30%
//      share, 2s floor — SWEEP_QUEUE_BUDGET_SHARE);
//   ② on queue expiry the resolve runs as a SHARED DASH (small bounded
//      chain cap, lease-counted, safety-released) instead of an HTTP 429 —
//      hydration + wave-0 still answer; the 429 survives only when dashes
//      are saturated too (the rare-rare case), preserving the Task-321
//      semaphore's anti-stacking purpose;
//   ③ while ≥2 full sweeps hold slots, each resolve's in-budget cap drops
//      to SWEEP_SHARE_CAP (6 — the Task-616-measured healthy 6-way shape:
//      wall 30.1s / 27 started / 109 streams) so the PAIR runs ≈ one solo
//      sweep's load and the settle events land on time.
const SWEEP_SHARE_CAP = Math.max(2, parseInt(process.env.STREAM_SWEEP_SHARE_CAP, 10) || 6);
const SWEEP_DASH_CAP = Math.max(2, parseInt(process.env.STREAM_SWEEP_DASH_CAP, 10) || 4);
const SWEEP_DASH_MAX = Math.max(1, parseInt(process.env.STREAM_SWEEP_DASH_MAX, 10) || 2);
const SWEEP_QUEUE_BUDGET_SHARE = Math.min(0.6, Math.max(0.1, parseFloat(process.env.STREAM_SWEEP_QUEUE_BUDGET_SHARE) || 0.3));
const STREAM_TMDB_CONVERT_CAP_MS = Math.max(1000, parseInt(process.env.STREAM_TMDB_CONVERT_CAP_MS, 10) || 3000);
let sweepDashCount = 0;
const sweepDashLeases = new Set();
function sweepDashAcquire() {
  sweepDashCount++;
  const lease = { released: false };
  sweepDashLeases.add(lease);
  // Belt-and-braces (mirrors the slot safety release): a wedged dash must
  // never leak its counter — the longest legitimate dash ≈ budget + tail
  // slack; 3× that can only mean a wedged resolve.
  const t = setTimeout(() => sweepDashRelease(lease), SWEEP_SAFETY_MS);
  if (typeof t.unref === 'function') t.unref();
  lease.safety = t;
  return lease;
}
function sweepDashRelease(lease) {
  if (!lease || lease.released) return;
  lease.released = true;
  if (lease.safety) clearTimeout(lease.safety);
  sweepDashLeases.delete(lease);
  sweepDashCount = Math.max(0, sweepDashCount - 1);
}

// Belt-and-braces: a chain that never settles (wedged upstream socket outside
// every timeout) must not leak the slot forever — force-release ALL held
// slots and wake every waiter once, past the longest legitimate hold.
let sweepSafetyTimer = null;
function sweepArmSafetyRelease() {
  if (sweepSafetyTimer) return;
  sweepSafetyTimer = setTimeout(() => {
    sweepSafetyTimer = null;
    while (sweepActive > 0) sweepReleaseSlot();
    sweepSettleCheckers.clear();
  }, SWEEP_SAFETY_MS);
  if (typeof sweepSafetyTimer.unref === 'function') sweepSafetyTimer.unref();
}

// Each resolve registers a checker; the per-chain settle hook below runs them.
// The checker that observes its own resolve fully settled releases its slot
// exactly once and removes itself. Returns the wrapped checker so the caller
// can unbind it early (Task 439b ship-time release).
function sweepBindReleaseTo(checker) {
  const wrapped = () => {
    if (!checker()) return;
    sweepSettleCheckers.delete(wrapped);
    sweepReleaseSlot();
  };
  sweepSettleCheckers.add(wrapped);
  return wrapped;
}
// Task 439b: remove a still-registered checker WITHOUT releasing (the caller
// releases explicitly at a moment of its choosing). Never releases by itself.
function sweepUnbind(wrapped) {
  sweepSettleCheckers.delete(wrapped);
}
function sweepOnChainSettled() {
  for (const checker of [...sweepSettleCheckers]) checker();
}

// ─── Task 616: MEASURED DURATION MEMORY (queue-ordering signal) ────────────
// The 2026-11-23 cold-title telemetry (production, Obsession tmdb:1339713)
// showed the R1 starvation mechanics precisely: only 17 of 80 sources even
// STARTED inside the 40s budget because 6 slots drained wave-0 by array
// position while CHEAP sources (vivarium 0.6s, movieblast 0.7s, vidlink2
// 2.7s, antarctica 2.9s) queued 10-20s behind 15-20s chains. Within every
// tier ≥ 100 the queue now orders by the ROLLING EMA of each source's most
// recent measured chain duration (cheapest first) so freed slots go to
// sources that actually finish inside the budget; heavy scrapers keep their
// tier order and land via the background tail / next refresh exactly as
// before. Wave-0 / front-slot / promoted tiers are UNTOUCHED (the Task-70
// gate, the Task-615 front slots and every task408 idx() pin stay
// byte-identical — they order by the SAME comparator, just without the
// duration tiebreak; callers without durations keep the legacy order).
// In-memory only, per process, no persistence, no hardcoding: a fresh boot
// falls back to the exact legacy order until sources have been measured.
const recentSourceDurationMs = new Map(); // sourceId → EMA ms
const DURATION_EMA_ALPHA = 0.3;
const DURATION_EMA_CAP_MS = 120_000;
export function noteSourceDuration(sourceId, durationMs) {
  if (!sourceId || !Number.isFinite(durationMs) || durationMs <= 0) return;
  const prev = recentSourceDurationMs.get(sourceId);
  const next = prev == null
    ? Math.min(durationMs, DURATION_EMA_CAP_MS)
    : Math.min(prev + DURATION_EMA_ALPHA * (Math.min(durationMs, DURATION_EMA_CAP_MS) - prev), DURATION_EMA_CAP_MS);
  recentSourceDurationMs.set(sourceId, next);
}
export function recentDurationsSnapshot() {
  return new Map(recentSourceDurationMs);
}

// Task 266: official subtitle provider engine (subsource / SubDL / wyzie /
// Jimaku / OpenSubtitles REST v1 — each gated by its user-pasted API key).
// Replaces the retired scraper layers (siteSubtitles.cjs granite/natsuki/
// subtitlecat + SubtitleFetcher.js anonymous XML-RPC): the same universal
// layer contract (fetched ONCE per title in parallel with the source
// resolves, merged into EVERY card from EVERY source), but source-provided
// tracks (NikaStream/AniSuge/atlantic — they come WITH the stream) keep
// priority and the provider set now comes from the configure UI.
const require_ = createRequire(import.meta.url);
import { fetchProviderSubtitles, warmTracks, SUB_LANG_BY_CODE, decodeTrackRef } from './subtitleProviders.js';
const { toSubfixUrl } = require_('./subSanitize.cjs');

// Task 266: config → engine options. One place so the resolve call stays
// tidy. Keys ride ctx.addonConfig.subKeys (normalized in addonConfig.cjs).
function subtitleEngineOpts(ctx, id, type, hostUrl) {
  const ac = ctx?.addonConfig;
  const keys = ac?.subKeys || {};
  // Task 285 r17: NO key gate here anymore — the engine carries a keyless
  // universal layer (granite) since r17, so a zero-key install still gets
  // secondary-language singles + dual pairs (img_5173 class). Keyed
  // providers simply join on top when keys exist.
  const season = typeof id === 'object' ? id.season : undefined;
  const episode = typeof id === 'object' ? id.episode : undefined;
  // Task 270 WIRING FIX: the Subtitle Type + Hearing Impairment settings
  // never reached the engine on the /stream path (only /subtitles passed
  // them) — the player-facing route silently ignored both. The /subtitles
  // route passes the same ac fields; sanitize lives inside the engine.
  // r19 (user): subtitlesDisabled is the API-key-providers switch — the
  // keyless layers ignore it. It rides to the engine as keysDisabled.
  return {
    type,
    season,
    episode,
    hostUrl,
    syncId: ctx?.subSyncId || '',
    // Task 599: NULL passthrough (same law as the /subtitles route) — no
    // configured language lists reaches the engine as null and the engine
    // serves ALL stocked languages; the old `|| ['en']` pre-fill narrowed
    // every unconfigured card set to English-only.
    primaryLangs: ac.subPrimaryLangs,
    secondaryLangs: ac.subSecondaryLangs,
    dual: Boolean(ac.subDual),
    subTypes: ac.subTypes,
    subHi: ac.subHi,
    keys,
    keysDisabled: Boolean(ac?.subtitlesDisabled),
  };
}
// Task 110: anime-only classification lives in the shared sourceRegistry
// (seeded with this file's previous hardcoded set; future sources declaring
// `animeOnly: true` self-register at boot — no edit needed here).
const sourceRegistry = require_('./sourceRegistry.cjs');

// Task 151 (subtitle fix 4, was Task 201 opensubtitles-only gate): the
// central relay rule for source-attached subtitle URLs. Measured live on
// v1.9.127 (AoT S1E1 card set): sources attach RAW upstream files — febbox
// and vidapi.cloud .srt (comma timestamps), extension-less relays, gzip —
// served as text/plain|text/srt → Stremio's strict WebVTT parse zero-renders
// 17/19 languages while the SAME title's movie path (materialized
// /subtitle-file refs) is 100% WebVTT. Rule: any ABSOLUTE remote URL that
// does NOT end .vtt (the measured-already-valid class: vdrk / dramahot CDNs
// serve real WebVTT) is relayed through /subfix — which decompresses,
// ad-strips (Task 143) and SRT→WebVTT converts (subSanitize Task 151) before
// serving text/vtt. /proxy-wrapped subtitle URLs are unwrapped to the inner
// upstream first (no proxy-in-subfix double relay). Addon-own routes
// (/subtitle-file materialized refs, /subfix, /api/subsync) pass untouched.
function wrapGatedSubs(tracks, ctx) {
  if (!Array.isArray(tracks) || tracks.length === 0 || !ctx?.hostUrl) return tracks;
  let baseOrigin = '';
  try { baseOrigin = new URL(ctx.hostUrl).origin; } catch { /* relative-only tracks stay untouched below */ }
  return tracks.map((t) => {
    if (!t || typeof t.url !== 'string') return t;
    try {
      let u = t.url;
      const resolved = new URL(u, baseOrigin || 'https://phoenix.invalid');
      // Own-origin track: only a /proxy relay needs unwrapping — our
      // normalizing routes (/subtitle-file, /subfix, /api/subsync) and any
      // other addon-relative track pass untouched. Both attachment shapes
      // are measured live: relative (/proxy?url=…) and absolute
      // (https://host/proxy?url=…, AnikotoTV cards).
      if (baseOrigin && resolved.origin === baseOrigin) {
        if (!/^\/proxy$/.test(resolved.pathname)) return t;
        const inner = resolved.searchParams.get('url');
        if (!inner) return t;
        u = inner;
      }
      const target = new URL(u);
      if (!/^https?:$/.test(target.protocol)) return t;
      if (/\.vtt$/i.test(target.pathname)) return t; // measured-valid class
      return { ...t, url: toSubfixUrl(u, ctx.hostUrl) };
    } catch { /* keep original */ }
    return t;
  });
}
// Task 266: per-card subtitle merge — source-provided tracks first (same
// origin as the video = best sync), then the official provider tracks
// (already deduped per language, dual tracks labeled "A + B (Dual)").
// Dedupe key: base language code + url (a dual track and a single track for
// the same language legitimately coexist). Capped at 48 (Stremio-tested).
function mergeCardSubs(ownSubs, providerTracks, ctx) {
  // r19 audit fix: malformed entries (null / primitives / non-objects in a
  // source's meta.subtitles) used to throw INSIDE cardSub (t.label on null)
  // — before r19 that killed the whole ship loop; now they are filtered
  // here. url-coercion also happens FIRST so a garbage element can never
  // mint a literal "undefined"-URL track (live-reproduced in the audit).
  const isTrackObj = (t) => t && typeof t === 'object' && !Array.isArray(t);
  const own = (Array.isArray(ownSubs) ? ownSubs : []).filter(isTrackObj);
  const provider = (Array.isArray(providerTracks) ? providerTracks : []).filter(isTrackObj);
  if (!own.length && !provider.length) return [];
  const seen = new Set();
  const out = [];
  const push = (t) => {
    if (!isTrackObj(t)) return;
    const rawUrl = typeof t.url === 'string' ? t.url : String(t.url ?? '');
    if (!rawUrl || rawUrl === 'undefined' || rawUrl === 'null') return;
    // r14 wave-2 (R14-12, confirmed: subtitle URLs ship unasserted): this is
    // the LAST merge before the tracks ship on the player-facing stream —
    // every upstream-influenced path (scraper s.subtitles via the wrapper,
    // source-provided meta.subtitles) converges here with no policy on the
    // track URL. Name-policy assert (pure sync, no DNS = zero latency): only
    // public http(s) absolute URLs ship to the player; anything else drops
    // THAT track (fail-closed, same shape as the malformed-entry filter
    // above) and never the card. The player fetching a track is a real
    // boundary: the URL rides the user's device at play time.
    try {
      if (!isPublicHttpUrl(new URL(rawUrl))) return;
    } catch { return; }
    const track = { ...t, url: rawUrl };
    const langKey = String(track.lang || track.langName || '').toLowerCase().split(/[^a-z]+/)[0] || '';
    const key = `${langKey}|${rawUrl}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(track);
  };
  // User report 2026-10-15 (img_5161): the picker showed a RAW base64
  // /subtitle-file URL as a track name. stremio-web's SubtitleVariant
  // renders `hasValidLabel(track.label) ? track.label : languages.label(
  // track.lang)` and useSubtitles' withFallbackLabels sets label =
  // track.label || track.url — entries WITHOUT a label fall back to the
  // URL, and mobile/desktop shells fall all the way to the filename. Every
  // card entry therefore ships BOTH: `label` = human text (never
  // http-prefixed) and `lang` = the ISO-ish code (stremio-web groups and
  // resolves names from it). Provider tracks: lang=code, label=display.
  // Source-provided tracks pass through with the same fills applied.
  // Bare ISO-ish code? (2-3 letters + optional region/pair segment — NOT
  // free text like "Chinese - Hong-Kong", which some anime sources attach
  // as `lang`.) The engine's dual pair code 'en+tr' rides '+' not '-'.
  // Task 285 r16 (live probe, 1.9.45 Inception cards): dexter ships TRUNCATED
  // codes with a trailing separator and no region ('zh-', 'pt-') — the old
  // regex required ≥1 alnum after the separator, so these fell through to
  // the free-text branch and the picker rendered literal "zh-"/"pt-". The
  // trailing `[+-]?` reclassifies them as codes; the human-candidate filter
  // below then rejects them as labels and the canonical table names them
  // (zh → Chinese, pt → Portuguese).
  const BARE_CODE = /^[a-z]{2,3}(?:[+-][a-z0-9]{2,4})?[+-]?$/i;
  // Source-attached codes the canonical table lacks (stremio CDN tracks:
  // 'spn'/'zh-tw' measured live 2026-10-15) — bounded, display-only.
  const SUB_CODE_FALLBACK = {
    'zh-tw': 'Chinese (Taiwan)', 'zh-hk': 'Chinese (Hong Kong)', 'zh-cn': 'Chinese (Simplified)',
    spn: 'Spanish', fre: 'French', ger: 'German', deu: 'German', fra: 'French', ita: 'Italian',
    por: 'Portuguese', rus: 'Russian', jpn: 'Japanese', kor: 'Korean', ara: 'Arabic', nld: 'Dutch',
    pol: 'Polish', tur: 'Turkish', swe: 'Swedish', dan: 'Danish', nor: 'Norwegian', fin: 'Finnish',
    vie: 'Vietnamese', tha: 'Thai', ind: 'Indonesian', ces: 'Czech', ell: 'Greek', heb: 'Hebrew',
    rum: 'Romanian', ukr: 'Ukrainian', hun: 'Hungarian', cze: 'Czech', may: 'Malay', hi: 'Hindi',
  };
  const humanOr = (v) => (typeof v === 'string' && v.trim() && !/^https?:/i.test(v.trim()) ? v.trim() : '');
  const cardSub = (t, label, lang) => {
  // A bare code (now including the dexter 'zh-'/'pt-' truncated class) is
  // never a human label — it must resolve through the language tables.
  const notBare = (v) => (v && !BARE_CODE.test(v) ? v : '');
  const human = [label, t.label, t.name, t.langName]
    .map(humanOr)
    .map(notBare)
    .find(Boolean)
    // Free-text lang IS a human label ("Chinese - Hong-Kong") — use it.
    || notBare(humanOr(t.lang))
    || notBare(humanOr(lang));
  const code = [lang, t.lang]
    .map((v) => (typeof v === 'string' && BARE_CODE.test(v.trim()) ? v.trim() : ''))
    .find(Boolean) || '';
  // Truncated 'zh-'/'pt-' codes: the table lookup and the shipped `lang`
  // both use the stripped form ('zh' → Chinese); the dual pair code
  // 'en+tr' carries its separator INTERNALLY and is untouched.
  const codeKey = code.replace(/[+-]+$/, '').toLowerCase();
  // No human text anywhere → derive one from the canonical language map,
  // then the measured straggler codes, then a prettified code — a URL
  // filename must never be the only name (the img_5161 blob).
  const derived = human
    || (code ? SUB_LANG_BY_CODE[code]?.name || SUB_LANG_BY_CODE[codeKey]?.name || SUB_CODE_FALLBACK[codeKey] || '' : '')
    || humanOr(codeKey ? codeKey.charAt(0).toUpperCase() + codeKey.slice(1) : '');
    // Task 285 r3 (user img_5162, 2026-10-16): a track can still arrive with
    // NO metadata at all — url only — and every fill above needs SOMETHING to
    // read. When the url is OUR OWN /subtitle-file/<ref>.vtt the ref payload
    // itself carries the language (ref.l single, ref.a.l+ref.b.l dual), so
    // decode it and derive BOTH lang and label from it. This closes the raw
    // picker-blob class for every shape no other fill can catch — including
    // old track objects still riding in client caches that re-enter through
    // any future merge path. Decode is bounded and fail-open: any surprise
    // just falls through to the previous no-label behavior.
    let tokenLang = null;
    let tokenLabel = null;
    if (!derived && !code) {
      const tok = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(t.url));
      if (tok) {
        const ref = decodeTrackRef(tok[1]);
        if (ref && ref.p === 'dual') {
          const la = typeof ref.a?.l === 'string' ? ref.a.l : '';
          const lb = typeof ref.b?.l === 'string' ? ref.b.l : '';
          const na = la ? SUB_LANG_BY_CODE[la]?.name : '';
          const nb = lb ? SUB_LANG_BY_CODE[lb]?.name : '';
          if (na && nb) { tokenLang = `${la}+${lb}`; tokenLabel = `Dual (${na} + ${nb})`; }
        } else if (ref && typeof ref.l === 'string' && ref.l) {
          const nm = SUB_LANG_BY_CODE[ref.l]?.name
            || SUB_CODE_FALLBACK[String(ref.l).toLowerCase()]
            || ref.l.charAt(0).toUpperCase() + ref.l.slice(1);
          tokenLang = ref.l;
          tokenLabel = nm;
        }
      }
    }
    return {
      ...t,
      url: String(t.url),
      // Truncated codes ship STRIPPED ('zh' not 'zh-') so the player's
      // language grouping sees a real code; dual pair codes are untouched.
      lang: (code && /[+-]$/.test(code) ? codeKey : code) || tokenLang || t.lang || '',
      ...(derived || tokenLabel ? { label: derived || tokenLabel } : {}),
    };
  };
  for (const t of own) push(cardSub(t, null, null));
  for (const t of provider) push(cardSub({ id: t.id, url: t.url }, t.label || t.langName || t.lang, t.lang));
  // r19 audit fix (final safety net): a track that survived EVERY fill above
  // (url-only, foreign host, no code) still must not ship unlabeled — the
  // player falls back to the URL (img_5161 class). Derive a bounded human
  // label from the URL filename; literal 'undefined'/'null' labels are
  // dropped wherever they came from.
  for (let i = 0; i < out.length; i++) {
    const t = out[i];
    if (t.label != null && /^(undefined|null)$/i.test(String(t.label).trim())) delete t.label;
    if (t.lang != null && /^(undefined|null)$/i.test(String(t.lang).trim())) t.lang = '';
    if (t.label && String(t.label).trim()) continue;
    let name = '';
    try {
      const file = String(new URL(t.url, 'https://x.invalid').pathname).split('/').pop() || '';
      name = decodeURIComponent(file.replace(/\.(vtt|srt|sub|ass|ssa)(\.gz)?$/i, '')).replace(/[._-]+/g, ' ').trim().slice(0, 40);
    } catch { /* keep empty */ }
    out[i] = { ...t, ...(name && !/^https?:/i.test(name) ? { label: name } : { label: 'Subtitles' }) };
  }
  return wrapGatedSubs(out.slice(0, 48), ctx);
}

// Task 382: the formatter is now the REAL AIOStreams engine (src/utils/aioformatter —
// ported byte-identically, differential-proven against the reference repo).
// The native card builders keep their own helpers (cardFormatHelpers.cjs).
const cardHelpers = require_('./cardFormatHelpers.cjs');
const { formatCard, toParsedStream, toFormatterContext, toUserData } = require_('./aioformatter/index.js');
const ADDON_LABEL = process.env.ADDON_NAME || 'PhoeniX';

// ─── Task 197: PixelDrain hotlink/speed-limit bypass ────────────────────────
// Every major provider class (cinewave/uhdmovies/hdhub4u/4khdhub/movieshunt/
// vegamovies/bollyflix/desiflix/moviesdrive/multishows/hubcloud…) funnels its
// final card into pixeldrain.{com,dev}/u|api/file/<id>, and the PLAYER then
// fetches pixeldrain DIRECTLY from its own IP — where anonymous hotlink
// throttling (per-IP speed caps, file-level bandwidth captchas, Task 57)
// shows up as buffering + "hotlink" errors.
//
// Fix: rewrite the SHIPPED url to the GameDrive bypass CDN
// (https://cdn.pixeldrain.eu.cc/<id> — measured 2026-10-06: same file bytes,
// no rate limit, ~40MB/s, CORS *, 404 on dead files) and wrap it in
// /range-proxy, because the bypass nodes answer Range INCONSISTENTLY (same
// node measured 200-full then 206 to identical Range GETs) — the wrapper's
// Range translation makes seek semantics deterministic. The wrapper also
// carries &fallback=<origin url> so /range-proxy self-heals to the origin
// file if the third-party bypass CDN is ever down.
//
// Origin-side VALIDITY probes are untouched: sources run their own
// pdVideoOk/pdAliveCached checks and the streamGate FILE_LEVEL gate above
// runs on the ORIGIN url (zip/captcha/dead detection) BEFORE this rewrite —
// only the player-facing URL changes.
const PD_ORIGIN_HOST_RE = /(^|\.)pixeldrain\.(com|dev|net)$|^pixeldra\.in$/i;

// Map a pixeldrain ORIGIN url to { origin, bypass } (null when not a
// pixeldrain file). Handles every form seen in the wild:
//   pixeldrain.com|dev|net|pixeldra.in  /u/<id>          (page-form link)
//   pixeldrain.com|dev|net|pixeldra.in  /api/file/<id>   (direct download)
//   pixeldrain.com|dev                  /d/<dir>/<name>  (folder file)
//   pixeldrain.com|dev                  /l/<list>        (album → zip)
// The origin is canonicalized to https://pixeldrain.com/api/file/<id> (the
// bare api/file answers Content-Disposition: inline with identical 206/Range
// support — Task 92), which also drops any ?download query.
export function pdBypassTarget(url) {
  try {
    if (!PD_ORIGIN_HOST_RE.test(url.hostname)) return null;
    let m = /^\/(?:u|api\/file)\/([A-Za-z0-9]+)\/?$/.exec(url.pathname);
    if (m) {
      return {
        origin: new URL(`https://pixeldrain.com/api/file/${m[1]}`),
        bypass: new URL(`https://cdn.pixeldrain.eu.cc/${m[1]}`),
      };
    }
    m = /^\/d\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname);
    if (m) {
      return {
        origin: new URL(`https://pixeldrain.com/d/${m[1]}/${m[2]}`),
        bypass: new URL(`https://cdn.pixeldrain.eu.cc/${m[1]}/${m[2]}`),
      };
    }
    m = /^\/l\/([A-Za-z0-9]+)\/?$/.exec(url.pathname);
    if (m) {
      return {
        origin: new URL(`https://pixeldrain.com/l/${m[1]}`),
        bypass: new URL(`https://cdn.pixeldrain.eu.cc/zip/${m[1]}`),
      };
    }
    return null;
  } catch {
    return null;
  }
}

// ── Task 154: THE QUALITY-FIRST POOL CONTRACT (always-on, user requirement) ──
// "Always prioritize 2160p in the pool for all the sources that support
// 2160p; sources without 4K lead with their best tier (1080p → 480p) — the
// highest quality first, for every source, every request."
// These three pure comparators ARE that contract: resolve() and the
// addon-config layer (provider order / Sort=Size) compose them, so every
// shipped pool is quality-descending globally AND within each source.
// Exported for the task154_unit contract guard — never inline new copies.
export const qualityHeightOf = (r) => Number(r?.meta?.height) || 0;
// Task 657 — the tail-started scrape wall (exported pure for the unit suite):
// the tail chain's scrape deadline grows past the race's per-source wall so
// background completions actually finish + persist, capped by
// STREAM_TAIL_SOURCE_TIMEOUT_MS (default 90s) and floored at +30s of headroom
// over the race wall (a tail chain never gets LESS than the race would give).
export function tailScrapeTimeoutMs(perSrcMs, tailMaxMs) {
  const per = Number(perSrcMs) || 0;
  const max = Number(tailMaxMs) || 90_000;
  return Math.min(max, Math.max(per * 2, per + 30_000));
}
export const qualityBytesOf = (r) => Number(r?.meta?.bytes) || 0;
export const qualityPriorityOf = (r) => Number(r?.meta?.priority) || 0;

// Default pool comparator: errors sort to the FRONT (the build loop skips
// them), external-URL cards stay at the very
// end, then height desc → file size desc → source priority desc. Numeric
// coercion defends against sources that set meta.height/bytes as strings
// (NaN would silently break the tier ordering).
export const qualityCompare = (a, b) => {
  if (a?.error || b?.error) return a?.error ? -1 : 1;
  if (a?.isExternal || b?.isExternal) return a?.isExternal ? 1 : -1;
  const h = qualityHeightOf(b) - qualityHeightOf(a);
  if (h !== 0) return h;
  const bs = qualityBytesOf(b) - qualityBytesOf(a);
  if (bs !== 0) return bs;
  return qualityPriorityOf(b) - qualityPriorityOf(a);
};

// provider_order re-rank: the height tier ALWAYS leads — the user's provider
// order only decides who leads WITHIN a tier (quality never yields to
// provider rank). Unranked providers keep registry order after ranked ones.
export const providerOrderCompare = (orderRank) => (a, b) => {
  if (a?.error || b?.error) return a?.error ? -1 : 1;
  const h = qualityHeightOf(b) - qualityHeightOf(a);
  if (h !== 0) return h;
  const ra = orderRank.has(a?.meta?.sourceId) ? orderRank.get(a?.meta?.sourceId) : Number.MAX_SAFE_INTEGER;
  const rb = orderRank.has(b?.meta?.sourceId) ? orderRank.get(b?.meta?.sourceId) : Number.MAX_SAFE_INTEGER;
  if (ra !== rb) return ra - rb;
  return qualityPriorityOf(b) - qualityPriorityOf(a);
};

// Sort=Size re-rank: the height tier ALWAYS leads, then known-size cards by
// bytes DESC; unknown-size cards (cannot be compared — fail-open contract)
// keep priority order after them.
export const sizeCompare = (a, b) => {
  if (a?.error || b?.error) return a?.error ? -1 : 1;
  if (a?.isExternal || b?.isExternal) return a?.isExternal ? 1 : -1;
  const h = qualityHeightOf(b) - qualityHeightOf(a);
  if (h !== 0) return h;
  const ba = qualityBytesOf(a) || 0, bb = qualityBytesOf(b) || 0;
  if (ba > 0 && bb > 0 && ba !== bb) return bb - ba;
  if ((ba > 0) !== (bb > 0)) return ba > 0 ? -1 : 1;
  return qualityPriorityOf(b) - qualityPriorityOf(a);
};

// Task 175: the "Filter non-seekable files" (disable_direct) predicate.
// A card is dropped when the toggle is on and EITHER
//   (a) it is an external player-page card (opens a web page, never plays
//       inline — the historic isExternal class), OR
//   (b) its seekGate verdict says the upstream answers 200-full-body — the
//       player cannot Range-seek inside those (google drive finals behind
//       /range-proxy: measured 200 + full body, Task 96). Cards with a
//       'seekable' verdict stay: the build loop rewrites them to direct 206
//       targets. No verdict → KEEP (fail-open; never drop what cannot be
//       verified — same contract as the height/size filters).
// Module-scope for the task175_unit contract guard — never inline new copies.
export const disableDirectDrops = (disableDirect, urlResult) => {
  if (!disableDirect) return false;
  if (urlResult?.isExternal) return true;
  if (!urlResult?.url) return false;
  return seekGate.verdictSync(urlResult.url.href) === 'linear';
};

// Task 610: the Unknown-bitrate drop (module scope for the task609 unit
// battery, same guard law as disableDirectDrops) — the EXACT predicate the
// card filter chain runs: 'drop' hides cards with no bitrate channel (no HLS
// BANDWIDTH, no size/runtime estimate); absent/'keep' keeps them (the
// historical fail-open law). A falsy/unknown mode NEVER drops.
export const bitrateUnknownDrops = (keepUnknownBitrate, cardBitrate) =>
  keepUnknownBitrate === 'drop' && !(Number(cardBitrate) > 0);

// ── Task 609: quality-metadata classifiers (module scope for the task609
// unit battery, same law as disableDirectDrops) ──
// Map a card's ALREADY-ENRICHED meta onto the pengu.uk filter classes.
// enrichMeta (below) parses the release title into meta.sourceType /
// meta.codec / meta.hdr; some sources stamp their own explicit values. The
// classifiers read THOSE fields only — never re-parse titles here, so a card
// displays and filters by exactly the same metadata. null ALWAYS means "the
// card carries no such metadata" → the group's Unknown tier decides.
const SOURCE_TYPE_CLASS_TESTS = [
  ['remux', /remux/i],
  // BRRip/BDRip/BD25/BD50 fold under the BluRay class (pengu's ladder has no
  // separate BRRip option — they are BluRay-sourced releases).
  ['bluray', /blu-?ray|bdrip|bd25|bd50|brrip/i],
  ['webdl', /web-?\s?dl|webdl/i],
  ['webrip', /web-?\s?rip|webrip/i],
  ['hdtv', /hdtv/i],
  ['hdrip', /hd-?rip/i],
  ['dvdrip', /dvd-?rip/i],
  ['cam', /\bcam\b|camrip/i],
  ['ts', /\btelesync\b|\bhdts\b|\bts\b/i],
  ['tc', /\btelecine\b|\btc\b/i],
  ['scr', /screener|\bdvdscr\b|\bscr\b/i],
];
export function classifySourceType(meta) {
  const v = String(meta?.sourceType || '').trim();
  if (!v) return null;
  for (const [cls, re] of SOURCE_TYPE_CLASS_TESTS) if (re.test(v)) return cls;
  return null;
}
export function classifyCodec(meta) {
  const codecsIn = Array.isArray(meta?.codecs) ? meta.codecs.join(',') : String(meta?.codecs || '');
  const v = `${String(meta?.codec || '')},${codecsIn}`;
  if (!v.replace(/,/g, '').trim()) return null;
  // One video codec per card; ties broken by the enrichMeta title-ladder
  // order (HEVC → AVC → AV1), matching what {stream.encode} shows.
  if (/\bhevc\b|\bx265\b|\bh\.?265\b|hvc1|hev1/i.test(v)) return 'hevc';
  if (/\bx264\b|\bh264\b|\bavc1?\b/i.test(v)) return 'avc';
  if (/\bav1\b|\bav01\b/i.test(v)) return 'av1';
  if (/\bvc-?1\b/i.test(v)) return 'vc1';
  if (/\bxvid\b/i.test(v)) return 'xvid';
  if (/\bdivx\b/i.test(v)) return 'divx';
  if (/\bmpeg-?4\b|\bmp4v\b/i.test(v)) return 'mpeg4';
  return null;
}
export function classifyHdr(meta) {
  const v = String(meta?.hdr || '').trim();
  if (!v) return null;
  const classes = [];
  for (const fam of v.split(/[,/]/)) {
    const f = fam.trim().toLowerCase();
    if (!f) continue;
    if (f === 'dv' || f.includes('dolby vision')) classes.push('dv');
    else if (f.includes('hdr10+') || f.includes('hdr10p')) classes.push('hdr10p');
    else if (f.includes('hdr10')) classes.push('hdr10');
    else if (f.includes('hlg')) classes.push('hdr'); // HLG has no pengu option — HDR family
    else if (f.includes('hdr')) classes.push('hdr');
    else if (f.includes('sdr')) classes.push('sdr');
  }
  return classes.length ? [...new Set(classes)] : null;
}

// Parse metadata from stream title and URL when the source doesn't provide it.
// This enriches the display without modifying any source files or stream URLs.
// Only fills in MISSING fields — never overwrites existing meta values.
//
// Parsed fields (from the user's metadata spec):
//   - Quality: 2160p, 1080p, 720p, 480p
//   - Source Type: BluRay Remux, BluRay, WebDL, WebRip, HDRip (+ Task 609:
//     HDTV, TS, TC, SCR — the cam-family spellings previously left Unknown)
//   - Video Codecs: HEVC, x264, AVC, AV1 (+ Task 609: VC-1, XviD, DivX, MPEG-4)
//   - Audio Codecs: TrueHD, Atmos, DD+, DD, DTS, AAC, AC3
//   - HDR: Dolby Vision, HDR10+, HDR (Task 515 also collects HDR10/HLG/SDR)
//   - Bit Depth: 10-bit, 8-bit
//   - Audio Language: hindi-english, english, hindi, etc.
//   - Size: 64.04GB, 17.5GB, etc.
//   - Release Group: FraMeSToR, ROEN-Ionicboy (after ~ or -)
// Exported for tests (test_audio_wiring.mjs) — additive, no behavior change.
// Task 285b: guard for the trailing-bracket release-group parse — content that
// is itself release metadata ([1080p], [DDP5.1], [Hindi], [Dual Audio], [ESub])
// must never surface as a group name. Task 505 law: ANY metadata word marks
// the whole bracket/tail as metadata (was: EVERY word — the mixed form
// "[HindMovie 1080p WebDL x264 English]" — the synthetic site-label brackets
// measured on hindmovie/moviesdrivev2/katdrama cards — slipped through and
// stamped the whole label as "releaseGroup"). Real bracket groups
// ([EVO], [YTS.GG - YTS.BZ], [BollyFlix]) carry no metadata tokens and pass;
// a real group never embeds a resolution/codec/language token.
// Task 505 additions (all measured junk the §8e/§8f tails stamped as groups):
//   gb|mb|kb — size units ("[35.64 GB]" → group "35.64 GB" on every 4khdhub
//     card; the GiB form was covered, the GB form was not)
//   \d+(?:\.\d+)? — plain numbers (sizes/counts are never group names)
//   com|net|org|… — TLD fragments: the dot-joined domain tail
//     ("-4kHdHub.Com.mkv") stamped the fragment "Com" while the REAL group
//     ("4kHdHub") was behind it — §12's PTT gap-fill now fills that class
//     correctly (PTT strips domain tails: measured group "4kHdHub").
const RELEASE_TOKEN_RE = /^(?:\d{3,4}[pi]|4k|uhd|fhd|hd|hdr(?:10\+?)?|sdr|hlg|dv|dolby(?:\s?vision)?|web|dl|rip|bluray|blu|ray|bd(?:rip|remux)?|remux|hdrip|dvd(?:rip)?|br(?:rip)?|cam(?:rip)?|ts(?:rip)?|hevc|h\.?26[45]|x26[45]|av[1c]|aac(?:\d(?:\.\d)?)?|ac-?3(?:\d(?:\.\d)?)?|e-?ac-?3(?:\d(?:\.\d)?)?|dd(?:p|\+)?(?:\d(?:\.\d)?)?|dts(?:[-.\s]?(?:hd(?:[-.\s]?ma)?|x))?(?:\d(?:\.\d)?)?|truehd|atmos|opus|flac|pcm|mp3|\d(?:\.\d)?|10bit|8bit|60fps|multi|dual|audio|esubs?|subs?(?:bed)?|dub(?:bed)?|remastered|extended|uncut|uncensored|censored|proper|repack|imax|open|matte|hindi|english|tamil|telugu|malayalam|kannada|punjabi|bengali|marathi|gujarati|korean|japanese|chinese|mandarin|cantonese|spanish|french|german|italian|russian|arabic|turkish|org(?:inal)?|\d+(?:\.\d+)?\s?[gm]ib|gb|mb|kb|com|net|org|info|biz|xyz|site|online|cc|io|co|tv|to|me|us|uk|\d+(?:\.\d+)?|hin|eng|tam|tel|mal|kan|pan|ben|mar|guj|kor|jpn|jap|chi|spa|fre|ger|ita|rus|ara|tur|dut|pol|nep|urd)$/i;
function isReleaseMetadataText(s) {
  const t = String(s || '').trim();
  if (!t) return true;
  return t.split(/\s+/).some((w) => RELEASE_TOKEN_RE.test(w));
}

// Task 498 — the §10 release-text language table, extracted VERBATIM from the
// old inline block (same regexes, same order) so BOTH §10 branches share one
// table: the legacy length≤1 ADD branch and the new staticAudioFace REPLACE
// branch. Never widen one branch's table without the other — they are the
// same law at two derivation depths.
// Task 571 — SUBTITLE-CONTEXT NEUTRALIZATION (owner: 2Peckle cards stamped
// "Audio: Bengali" on titles with no Bengali audio; "don't hardcode anything
// for formats for all sources, show real and correct enriched metadata").
// MEASURED with the production code before a line changed:
//   "…Hindi.5.1.ESub.Bengali.Sub.x264…" → [multi, hi, bn]  (Bengali is a
//   SUBTITLE tag — the audio face lied), "…Hindi.Bangla.ESub…" → [multi,
//   hi, bn], "Ben.10.2007…" / "…x264-BEN…" → [multi, bn] (the \bben\b
//   alternative matches the personal name and release-group tags).
// TWO generic release-grammar laws in the SHARED table (every source, no
// per-source patch): ① a language token directly bound to a sub marker
// ("Bengali.Sub", "Hindi.Subs", "Eng.Subbed", "Tamil.Subtitles" — dot,
// underscore or hyphen binding, no space) declares a SUBTITLE language and
// is neutralized before the audio scan; the bound word itself is kept so
// adjacent scans stay stable. "ESub"/"EngSub" compounds never match (the
// E-prefix word is one token, and "Hindi.ESub" means HINDI AUDIO + English
// subs — the scene convention). Dub/audio composites ("Bengali.Dubbed",
// "Dual Audio", "Hindi 5.1") never match. ② Bengali drops the \\bben\\b
// alternative: the release scene spells Bengali audio "Bengali"/"Bangla"
// (both kept); the 3-letter form only ever fired on non-Bengali tokens.
// Stripping runs ONLY over the scanned COPY — the caller's title string is
// never mutated (both §10 branches re-run the same function, idempotent).
const SUBBOUND_LANG_RE = /\b[a-z]{3,12}([._-]?)(subs?|subbed|subtitles?)\b/g;
function addTitleLangCodes(titleLower, codes) {
  const scan = String(titleLower || '').replace(SUBBOUND_LANG_RE, '$1$2');
  if (/\bhindi\b|\bhin\b/i.test(scan)) codes.add('hi');
  if (/\benglish\b|\beng\b/i.test(scan)) codes.add('en');
  if (/\bjapanese\b|\bjpn\b/i.test(scan)) codes.add('ja');
  if (/\bkorean\b|\bkor\b/i.test(scan)) codes.add('ko');
  if (/\bspanish\b|\besp\b/i.test(scan)) codes.add('es');
  if (/\bfrench\b|\bfra\b/i.test(scan)) codes.add('fr');
  if (/\btamil\b|\btam\b/i.test(scan)) codes.add('ta');
  if (/\btelugu\b|\btel\b/i.test(scan)) codes.add('te');
  if (/\bchinese\b|\bmandarin\b|\bchi\b/i.test(scan)) codes.add('zh');
  if (/\brussian\b|\brus\b/i.test(scan)) codes.add('ru');
  if (/\bgerman\b|\bger\b/i.test(scan)) codes.add('de');
  // Task 285 (user: "multi languages metadata which they have but are not
  // getting or showing") — release-name language tokens beyond the old
  // 11. Tokens chosen to be word-boundary-safe (never "no" for Norwegian,
  // "may" for Malay, "per" for Persian, "far" for Farsi).
  if (/\bitalian\b|\bita\b/i.test(scan)) codes.add('it');
  // Task 285c: "PT-BR" (AnimesDigital measured "[PT-BR DUB]" titles) —
  // the \bpor\b form never matches the abbreviated country pair.
  if (/\bportuguese\b|\bpor\b|\bbrazilian\b|\bpt[.\s_-]?br\b/i.test(scan)) codes.add('pt');
  if (/\bdutch\b|\bnld\b|\bdut\b|\bflemish\b/i.test(scan)) codes.add('nl');
  if (/\bpolish\b|\bpol\b/i.test(scan)) codes.add('pl');
  if (/\bmalayalam\b|\bmal\b/i.test(scan)) codes.add('ml');
  if (/\bkannada\b|\bkan\b/i.test(scan)) codes.add('kn');
  if (/\bbengali\b|\bbangla\b/i.test(scan)) codes.add('bn');
  if (/\bpunjabi\b|\bpan\b(?![.\s_&-]*scan)/i.test(scan)) codes.add('pa');
  if (/\bmarathi\b|\bmar\b/i.test(scan)) codes.add('mr');
  if (/\bnepali\b|\bnep\b/i.test(scan)) codes.add('ne');
  if (/\burdu\b|\burd\b/i.test(scan)) codes.add('ur');
  if (/\bthai\b|\btha\b/i.test(scan)) codes.add('th');
  if (/\bvietnamese\b|\bvie\b/i.test(scan)) codes.add('vi');
  if (/\bindonesian\b|\bbahasa\b/i.test(scan)) codes.add('id');
  if (/\bmalay\b/i.test(scan)) codes.add('ms');
  if (/\btagalog\b|\bfilipino\b|\bfil\b/i.test(scan)) codes.add('tl');
  if (/\bturkish\b|\btur\b/i.test(scan)) codes.add('tr');
  if (/\barabic\b|\bara\b/i.test(scan)) codes.add('ar');
  if (/\bpersian\b|\bfarsi\b|\biranian\b/i.test(scan)) codes.add('fa');
  if (/\bhebrew\b|\bheb\b/i.test(scan)) codes.add('he');
  if (/\bukrainian\b|\bukr\b/i.test(scan)) codes.add('uk');
  if (/\bczech\b|\bcze\b/i.test(scan)) codes.add('cs');
  if (/\bhungarian\b|\bhun\b/i.test(scan)) codes.add('hu');
  if (/\bgreek\b|\bell\b/i.test(scan)) codes.add('el');
  if (/\bbulgarian\b|\bbul\b/i.test(scan)) codes.add('bg');
  if (/\bromanian\b|\bron\b/i.test(scan)) codes.add('ro');
  if (/\bswedish\b|\bswe\b/i.test(scan)) codes.add('sv');
  if (/\bnorwegian\b|\bnor\b/i.test(scan)) codes.add('no');
  if (/\bdanish\b|\bdan\b/i.test(scan)) codes.add('da');
  if (/\bfinnish\b|\bfin\b/i.test(scan)) codes.add('fi');
  if (/\blatino\b|\blatino\s*audio\b/i.test(scan)) codes.add('es');
}

// Task 549: the second (opts) parameter is GONE with the badge channel —
// badges render in the user's Nuvio app from THEIR OWN imported pack (matching
// the Task-525 behaviorHints.filename candidates); the addon renders none.
export function enrichMeta(urlResult) {
  const meta = { ...urlResult.meta };
  const url = urlResult.url?.href || '';
  // Task 524 — THE UNIVERSAL RELEASE-TEXT FALLBACK (owner: "make sure no more
  // this issue again for all kinds of enriched metadata formats tags for every
  // sources and their streams and metadata fetcher"). The tag battery (§8c),
  // the §12 PTT gap-fill and the formatter's
  // {stream.filename~…} regex battery ALL parse the release text
  // (meta.releaseName ?? meta.title) — but 15 of the 21 card-delivering
  // sources measured on production 1.9.324 (Moana census) attach NEITHER
  // releaseName NOR filename, so any release grammar their stream URL's own
  // filename carries (hubcloud/driveseed/gdrive direct files: "…Moana.2026.
  // 2160p.REMASTERED.HYBRID….mkv") was silently dropped at the resolver
  // boundary. This runs for EVERY card of EVERY source regardless of which
  // builder produced it — the choke-point law, not a per-source patch:
  // when the source stamped neither channel, the URL's own filename becomes
  // the parse-only release text (same field Task 505 attached, same 300 cap,
  // nothing invented — hash/technical/playlist names stay the honest void
  // via the same guards the display filename uses).
  if (!meta.releaseName && !meta.filename && url) {
    try {
      const u = urlResult.url instanceof URL ? urlResult.url : new URL(url);
      // releaseChannelFilename — the ONE shared guard (nuvioHelpers): hash/
      // technical/playlist and bare-id names stay the honest void, decode
      // + 300 cap + nothing invented.
      const fn = releaseChannelFilename(u);
      if (fn) meta.releaseName = fn;
    } catch { /* not a URL — the honest void stands */ }
  }
  // Task 118: parse BOTH the curated title and the raw release name —
  // extractors no longer fold the release filename into meta.title, so the
  // codec/HDR/bit-depth/size info it carries arrives via meta.releaseName.
  const releaseExtra = (meta.releaseName && meta.releaseName !== meta.title && typeof meta.releaseName === 'string')
    ? ` ${meta.releaseName}` : '';
  const title = (meta.title || '') + releaseExtra;
  const titleLower = title.toLowerCase();
  const urlLower = url.toLowerCase();

  // 1. Parse height (Quality) from title if not in meta
  if (!meta.height) {
    if (/4k|2160p|uhd/i.test(title)) meta.height = 2160;
    else if (/1080p/i.test(title)) meta.height = 1080;
    else if (/720p/i.test(title)) meta.height = 720;
    else if (/480p/i.test(title)) meta.height = 480;
    else if (/360p/i.test(title)) meta.height = 360;
    else {
      const m = title.match(/(\d{3,4})p/i);
      if (m) meta.height = parseInt(m[1]);
    }
  }

  // 1b. If still no height, try parsing from URL path
  // Common patterns: /1080/, /720/, /480/, /hls3/01/0720, /quality=1080
  if (!meta.height) {
    const urlHeightMatch = urlLower.match(/\/(2160|1440|1080|720|480|360)\b/);
    if (urlHeightMatch) meta.height = parseInt(urlHeightMatch[1]);
  }

  // (Task 137: the old "1c. HLS with no height → default 1080p" GUESS moved
  // out of enrichMeta into defaultDisplayHeight() in resolve() — it now runs
  // AFTER the real-metadata probe, so a master manifest that reports the
  // true resolution beats the blanket 1080p label, and the guess only fires
  // when neither the source nor the manifest provided anything.)

  // 2. Parse video codec from title if not in meta
  if (!meta.codec && !meta.codecs) {
    if (/\bhevc\b|\bx265\b|\bh\.?265\b/i.test(title)) meta.codec = 'HEVC';
    else if (/\bx264\b|\bh264\b|\bavc\b/i.test(title)) meta.codec = 'AVC';
    else if (/\bav1\b/i.test(title)) meta.codec = 'AV1';
    // Task 609: the pengu.uk codec ladder — VC-1 / XviD / DivX / MPEG-4
    // previously fell through to Unknown. Same insert-after law as the new
    // source-type branches below: only previously-Untagged titles gain a
    // class; every existing classification stays byte-identical.
    else if (/\bvc-?1\b/i.test(title)) meta.codec = 'VC-1';
    else if (/\bxvid\b/i.test(title)) meta.codec = 'XviD';
    else if (/\bdivx\b/i.test(title)) meta.codec = 'DivX';
    else if (/\bmpeg-?4\b/i.test(title)) meta.codec = 'MPEG-4';
  }

  // 3. Parse source type from title (BluRay Remux, WebDL, etc.)
  if (!meta.sourceType) {
    if (/bluRay\s*remux|remux/i.test(title)) meta.sourceType = 'BluRay Remux';
    else if (/bluRay|bluray|bdrip/i.test(title)) meta.sourceType = 'BluRay';
    // Task 285b: BRRip is its own release class (BluRay re-encode; playimdb's
    // api.php file_name carries it, e.g. "Inception.2010.1080p.BrRip.x264.YIFY")
    // — not folded into BluRay, which would overstate the source.
    else if (/br[-.\s]?rip/i.test(title)) meta.sourceType = 'BRRip';
    else if (/web\s*dl|web-dl|webdl/i.test(title)) meta.sourceType = 'WebDL';
    else if (/web\s*rip|webrip/i.test(title)) meta.sourceType = 'WebRip';
    else if (/hd\s*rip|hdrip/i.test(title)) meta.sourceType = 'HDRip';
    else if (/dvdrip/i.test(title)) meta.sourceType = 'DVDRip';
    else if (/cam|ts\s*rip|tsrip/i.test(title)) meta.sourceType = 'CAM';
    // Task 609: the pengu.uk filter ladder's cam-family classes — HDTV, TS
    // (telesync), TC (telecine), SCR (screener) previously fell through to
    // Unknown. Inserted AFTER the CAM branch so every currently-classified
    // title keeps its byte-identical value ("TS Rip" still rides the
    // ts\s*rip arm above into CAM); only previously-Untagged titles gain a
    // class. The \b…\b word boundaries keep DTS/PTS/1080TS-style tokens
    // from stamping (no boundary inside those words), and dot-separated
    // initials ("T.S. Spivet") can never match \bts\b — the dot sits
    // BETWEEN the letters, so no adjacent "TS" substring exists.
    else if (/\bhdtv\b/i.test(title)) meta.sourceType = 'HDTV';
    else if (/\btelesync\b|\bhdts\b|\bts\b/i.test(title)) meta.sourceType = 'TS';
    else if (/\btelecine\b|\btc\b/i.test(title)) meta.sourceType = 'TC';
    else if (/screener|\bdvdscr\b|\bscr\b/i.test(title)) meta.sourceType = 'SCR';
    // Also catch "WEB" as a standalone word (e.g., "WEB h265", "NF WEB")
    // and "NF" (Netflix), "AMZN" (Amazon), "ATVP" (Apple TV+)
    else if (/\bWEB\b/i.test(title)) meta.sourceType = 'WebDL';
    else if (/\bNF\b/i.test(title)) meta.sourceType = 'WebDL';
    else if (/\bAMZN\b/i.test(title)) meta.sourceType = 'WebDL';
    else if (/\bATVP\b/i.test(title)) meta.sourceType = 'WebDL';
    else if (/\biTunes\b/i.test(title)) meta.sourceType = 'WebDL';
    // Provider indicators — when the stream comes from a known streaming
    // provider, the source type is WebDL (streaming-rip)
    else if (/Provider:\s*CDN|Provider:\s*m4uhd|Provider:\s*lamovie|Provider:\s*1movies|Provider:\s*superflix|Provider:\s*mb-flix/i.test(title)) meta.sourceType = 'WebDL';
    // HLS streams from speedracelight/VidEasy/VidKing — these are streaming rips
    else if (urlLower.includes('speedracelight') || urlLower.includes('ironwallnet') || urlLower.includes('vimeos')) meta.sourceType = 'WebDL';
    // Direct Google Drive / googleusercontent — typically WebDL rips
    else if (urlLower.includes('googleusercontent.com') || urlLower.includes('driveseed.org')) meta.sourceType = 'WebDL';
    // Cloudflare R2 / pub-*.r2.dev — typically WebDL rips (CineFreak, Movies4u)
    else if (urlLower.includes('.r2.dev') || urlLower.includes('.r2.cloudflarestorage.com')) meta.sourceType = 'WebDL';
    // streamraiwind.stream — HLS streaming rips (HDGharTV)
    else if (urlLower.includes('streamraiwind')) meta.sourceType = 'WebDL';
    // Workers.dev proxy URLs — streaming rips (Pantyflix)
    // Also catch proxy URLs that wrap workers.dev URLs
    else if ((urlLower.includes('.workers.dev') || urlLower.includes('devcorp.me')) && !urlLower.includes('/proxy?')) meta.sourceType = 'WebDL';
    else if (urlLower.includes('workers.dev') && urlLower.includes('/proxy?')) meta.sourceType = 'WebDL';
    // HLS/MP4 from known streaming CDNs — these are streaming rips
    else if (urlLower.includes('mycdn-mb.xyz') || urlLower.includes('scalableimpactgroup') || urlLower.includes('strategicgrowthpartners') || urlLower.includes('fsharetv') || urlLower.includes('komiknostalgia') || urlLower.includes('dropcdn') || urlLower.includes('serversicuro') || urlLower.includes('gxplayer')) meta.sourceType = 'WebDL';
    // HubCloud CDN (4KHDHub pixel.hubcloud.cx) — typically WebDL
    else if (urlLower.includes('hubcloud.cx')) meta.sourceType = 'WebDL';
  }

  // 4. Parse audio codec from title
  // Task 506 (owner vectors IMG_5459/5460/5461 + production Dune): multi-track
  // releases "[Hindi DDP 5.1 + English DTS-HD MA 5.1]" got the FIRST track's
  // family — the priority ladder picked DD+ even though the English primary
  // (the LAST segment, the measured 4khdhub "[Hindi X + English Y]" ordering
  // the owner compares against) carries the premium codec. Rule now: collect
  // every codec-family match with its position; the family whose LAST mention
  // sits latest in the text wins (ties → the earlier, more specific family
  // keeps the win, so ddp beats dd and dts-hd-ma beats dts exactly like the
  // old ladder). Atmos keeps its standing exception: an Atmos mention is the
  // object-of-TrueHD in every measured release, so a TrueHD anywhere still
  // outranks a later Atmos (IMG_5460 TrueHD Atmos 7.1 → TrueHD), while
  // DDP5.1.Atmos (IMG_5459) stays Atmos. E-AC-3 (hyphenated) and DTS-ES join
  // the families (canary battery misses). Single-track releases resolve to
  // the same family the old ladder chose — 22-canary battery byte-checked.
  if (!meta.audioCodec) {
    const fam = [
      ['TrueHD', /truehd/gi],
      ['Atmos', /atmos/gi],
      ['DD+', /dd\+|ddp|e-?ac-?3/gi],
      ['DD', /\bdd\b|\bdd\d|\bac3\b|dolby\s*digital\b/gi],
      ['DTS-HD MA', /dts[-.\s]?hd(?:[-.\s]?ma)?/gi],
      ['DTS-ES', /dts[-.\s]?es/gi],
      ['DTS-X', /dts[-.\s]?x(?![a-z0-9])/gi],
      ['Opus', /\bopus\b/gi],
      ['FLAC', /\bflac\b/gi],
      ['PCM', /\bl?pcm\b/gi],
      ['DTS', /\bdts\b/gi],
      ['AAC', /\baac(?![a-z])/gi],
    ];
    let bestName = null, bestIdx = -1, sawTrueHD = false;
    for (const [name, re] of fam) {
      let last = -1;
      for (const m of title.matchAll(re)) last = m.index;
      if (last === -1) continue;
      if (name === 'TrueHD') sawTrueHD = true;
      if (last > bestIdx) { bestIdx = last; bestName = name; }
    }
    if (bestName === 'Atmos' && sawTrueHD) bestName = 'TrueHD';
    if (bestName) meta.audioCodec = bestName;
  }

  // 5. Parse HDR info from title
  // Task 515: COLLECT every family the release text carries. The measured
  // 4khdhub dual-format spellings ("…2160p UHD BluRay REMUX DV HDR10P 10bit
  // HEVC…") previously stamped ONLY the first family — the owner's
  // {stream.visualTags} face showed "Dolby Vision" and never HDR10+ on the
  // exact releases their screenshots compare against other addons (which
  // show both). Compound shape = the preview samples' own
  // 'Dolby Vision,HDR10+' form; the adapter splits it into visualTags, the
  // native Line-2 spec carries the joined string. "HDR10P" (P = plus, the
  // live 4khdhub spelling) joins the HDR10+ arm; "hdr10plus" too.
  // "HDR10bit"-class spellings still fall to the HDR10 arm (p is
  // word-locked before b/t). SDR joins the collected set (word-locked, last)
  // — releases that SAY "SDR" previously left meta.hdr unset and
  // {stream.visualTags} rendered empty for every non-HDR release.
  if (!meta.hdr) {
    const hdrFamilies = [];
    if (/dolby\s*vision|\bdv\b/i.test(title)) hdrFamilies.push('Dolby Vision');
    if (/hdr10\+|hdr10p(?!h)|hdr10plus/i.test(title)) hdrFamilies.push('HDR10+');
    else if (/hdr10/i.test(title)) hdrFamilies.push('HDR10');
    if (/\bhlg\b/i.test(title)) hdrFamilies.push('HLG');
    else if (/\bhdr\b/i.test(title)) hdrFamilies.push('HDR');
    if (/\bsdr\b/i.test(title)) hdrFamilies.push('SDR');
    if (hdrFamilies.length) meta.hdr = hdrFamilies.join(',');
  }

  // 6. Parse bit depth from title
  if (!meta.bitDepth) {
    if (/10\s*bit|10bit|10-bit/i.test(title)) meta.bitDepth = '10-bit';
    else if (/8\s*bit|8bit|8-bit/i.test(title)) meta.bitDepth = '8-bit';
  }

  // 7. Parse file size from title if not in meta
  // Task 526: Math.round — the GB→bytes multiplication of a decimal size
  // ("6.7 GB" → 7199144341.9…) produced a FRACTIONAL byte count; Nuvio's
  // StreamParser reads behaviorHints.videoSize as a Kotlin Long and a float
  // JSON number decodes to null (`"…8".toLongOrNull()` fails), killing the
  // app's native SIZE badge on every decimal-listing card. Bytes are
  // integers by definition — same law as the Task 526 Peckle parseSize fix.
  if (!meta.bytes) {
    // Match patterns like "6.7 GB", "900 MB", "1.2GB", "[410 MB]", "31.4GB",
    // plus the KiB-style spellings release tools emit ("1.4 GiB", "800MiB").
    const sizeMatch = title.match(/(\d+(?:\.\d+)?)\s*(Gi?B|Mi?B)\b/i);
    if (sizeMatch) {
      const val = parseFloat(sizeMatch[1]);
      const unit = sizeMatch[2].toUpperCase();
      meta.bytes = unit.startsWith('G')
        ? Math.round(val * 1024 * 1024 * 1024)
        : Math.round(val * 1024 * 1024);
    }
  }

  // 8. Parse release group from title (after ~ or at end in parentheses)
  if (!meta.releaseGroup) {
    // Pattern: "Title ~GroupName" or "Title (GroupName)" or "Title - GroupName"
    const tildeMatch = title.match(/~\s*([A-Za-z0-9._-]+)/);
    if (tildeMatch) {
      meta.releaseGroup = tildeMatch[1];
    } else {
      // Try parentheses at end: "Title (FraMeSToR-LUMiX)"
      const parenMatch = title.match(/\(([A-Za-z0-9._-]+)\)\s*\.?\s*$/);
      if (parenMatch) meta.releaseGroup = parenMatch[1];
    }
  }
  // 8e. Task 285b: trailing bracket group from release filenames —
  // "…AAC5.1-[YTS.GG - YTS.BZ].mp4" or "…[EVO]". Only the LAST bracket
  // before the extension counts, and only when its content is not metadata
  // grammar ([1080p]/[DDP5.1]/[Hindi 5.1] are tags, not groups).
  if (!meta.releaseGroup) {
    const bracketMatch = title.match(/\[([^\[\]]{2,40})\]\s*(?:\.[a-z0-9]{2,4})?\s*$/i);
    if (bracketMatch && !isReleaseMetadataText(bracketMatch[1])) {
      meta.releaseGroup = bracketMatch[1].trim();
    }
  }
  // 8f. Task 285c: trailing dot/hyphen/paren-tail group from SPACE-form
  // release basenames — the playimdb TV sweep measured all three shapes:
  //   "…x264.YIFY.mp4" (dot form)         → YIFY
  //   "…X265-Ralphy.mkv" (hyphen form)    → Ralphy
  //   "…English - HONE).mkv" (last token  → HONE
  //    inside a trailing metadata paren)
  // Guards: letter start (rejects "H.264" → digit) and isReleaseMetadataText
  // (rejects x264/WEB-DL/SDR/AAC trailing grammar so only real group names
  // surface; 'dl'/'x264'/'sdr' are all RELEASE_TOKEN_RE tokens).
  if (!meta.releaseGroup) {
    const tailMatch = title.match(/[-.\s(]([A-Za-z][A-Za-z0-9]{1,24})\)?\s*\.[a-z0-9]{2,4}\s*$/i);
    if (tailMatch && !isReleaseMetadataText(tailMatch[1])) {
      meta.releaseGroup = tailMatch[1].trim();
    }
  }

  // 8a. Parse audio channels (5.1, 7.1, 2.0, etc.)
  // Task 506: multi-track "[Hindi DDP 5.1 + English DDP 7.1]" took the FIRST
  // channel (5.1) while the English primary — the LAST segment, the measured
  // 4khdhub convention — is 7.1 (production Dune face measured wrong). Each
  // ladder alternative now takes its LAST match instead of its first;
  // single-track releases keep the only match → identical output (22-canary
  // battery). Task 506 also extends the codec token set: E-AC-3 (hyphenated
  // "E-AC-3.5.1"), DTS-ES ("DTS-ES.6.1") and PCM/LPCM ("PCM 5.1") join the
  // dot-form alternation — the three canary misses measured on 2026-11-09.
  if (!meta.audioChannels) {
    const chLadder = [
      /\b(\d(?:\.\d)?)\s*(?:ch|channels?)\b/gi,
      // Task 515: (?<![.\d]) — the bare \b before the digit sat INSIDE codec
      // tokens: "…DDP5.1-English.DDP5.1 Atmos…" matched the "1" TAIL of
      // "5.1" (the ".1" fraction) because \b exists between "." and "1" —
      // the owner's measured Spider-Noir release stamped channels="1"
      // instead of 5.1. The lookbehind keeps the ladder off fraction tails
      // (H.264/1080p tails were already \b-safe) so only real boundary
      // channels match; the codec-anchored ladder below answers this shape.
      /\b(?<![.\d])(\d(?:\.\d)?)\b(?=\s*(?:ddp|dd|truehd|dts|atmos|eac3|ac3))/gi,
      /(?:ddp|dd|truehd|dts(?:[-.\s]?hd(?:[-.\s]?ma)?)?|dts[-.\s]?(?:x|es)|atmos|e-?ac-?3|aac|ac3|opus|flac|l?pcm)[\s.\-+]*(\d(?:\.\d)?)\b/gi,
    ];
    for (const cre of chLadder) {
      let last = null;
      for (const m of title.matchAll(cre)) last = m;
      if (last) { meta.audioChannels = last[1]; break; }
    }
  }

  // 8b. Parse streaming platform (NF, AMZN, ATVP, Hulu, Disney+, etc.)
  // Task 506: the owner's gist Streaming group (10 filters) names
  // PARAMOUNT+ / CRUNCHYROLL / CRAVE and the DSNP/APPL short forms — the
  // ladder below had no branch for them (matrix: streaming metaField 8/10),
  // so those releases fell out of the structured platform line. Aligned
  // with the gist's own token lists (pmtp|pamp|paramount; crunchyroll|
  // crunchy|croll; crave; dsnp|dsny; appl).
  if (!meta.streamingPlatform) {
    if (/\bNF\b|\bNetflix\b/i.test(title)) meta.streamingPlatform = 'Netflix';
    else if (/\bAMZN\b|\bAmazon\b/i.test(title)) meta.streamingPlatform = 'Amazon';
    else if (/\bATVP\b|\bAPPL\b|\bApple\s*TV/i.test(title)) meta.streamingPlatform = 'Apple TV+';
    else if (/\bHulu\b/i.test(title)) meta.streamingPlatform = 'Hulu';
    else if (/\bDisney|\bDSNP\b|\bDSNY\b/i.test(title)) meta.streamingPlatform = 'Disney+';
    else if (/\bHMAX\b|\bHBO\b/i.test(title)) meta.streamingPlatform = 'HBO Max';
    else if (/\bPCOK\b|\bPeacock\b/i.test(title)) meta.streamingPlatform = 'Peacock';
    else if (/\bSTAN\b/i.test(title)) meta.streamingPlatform = 'Stan';
    else if (/\bBCORE\b/i.test(title)) meta.streamingPlatform = 'BlueMAX';
    else if (/\bSHO\b/i.test(title)) meta.streamingPlatform = 'Showtime';
    else if (/\bSTARZ\b/i.test(title)) meta.streamingPlatform = 'Starz';
    else if (/\bMZKT\b|\bMax\b/i.test(title)) meta.streamingPlatform = 'Max';
    else if (/\bPMTP\b|\bPARAMOUNT\+?\b|\bPAMP\b/i.test(title)) meta.streamingPlatform = 'Paramount+';
    else if (/\bCRUNCHYROLL\b|\bCRUNCHY\b/i.test(title)) meta.streamingPlatform = 'Crunchyroll';
    else if (/\bCRAVE\b/i.test(title)) meta.streamingPlatform = 'Crave';
  }

  // 8c. Parse special tags (PROPER, REPACK, UNCUT, UNCENSORED, REMASTERED, etc.)
  if (!meta.specialTags) {
    const tags = [];
    if (/\bPROPER\b/i.test(title)) tags.push('PROPER');
    // Task 506 (IMG_5460): the numbered form "REPACK2" — \bREPACK\b never
    // matched it (K→2 word-char→word-char, no boundary) while the gist's
    // own REPACK filter (repack[\s._-]?[23]) does — the face lost the tag
    // the owner's other-addon screenshot shows.
    if (/\bREPACK(?:[23])?\b/i.test(title)) tags.push('REPACK');
    if (/\bUNCUT\b/i.test(title)) tags.push('UNCUT');
    if (/\bUNCENSORED\b/i.test(title)) tags.push('UNCENSORED');
    // Task 524: the un-suffixed "REMASTER" spelling ("…4K.REMASTER.HEVC…")
    // — \bREMASTERED\b never matched it, so the tag the owner's battery
    // regexes test for was void on remaster-class releases.
    if (/\bREMASTER(?:ED)?\b/i.test(title)) tags.push('REMASTERED');
    if (/\bHYBRID\b/i.test(title)) tags.push('HYBRID');
    // Task 461: separator-class fix — release filenames are dot/underscore
    // separated ('Moana.2026...Directors.Cut.IMAX-GRP'); `\s*` alone never
    // matched those, so the DC tag (the owner's own "director cut" ask) was
    // silently missed on every dot-separated release while Open Matte / B&W
    // (whose regexes already carry the [.\s_-]* class) parsed fine. Same
    // [.\s_-]* class as the other two-word tags, measured against the real
    // shape: 'Directors.Cut' / 'Directors Cut' / 'Director s Cut' all hit.
    if (/\bDC\b|\bDIRECTOR.?S?[.\s_-]*CUT\b|\bDIR[.\s_-]*CUT\b/i.test(title)) tags.push('DC');
    // Task 461: same separator class — 'Special.Edition' releases.
    if (/\bSE\b|\bSPECIAL[.\s_-]*EDITION\b/i.test(title)) tags.push('SE');
    if (/\bEXTENDED\b/i.test(title)) tags.push('EXTENDED');
    // Task 506: the abbreviated "THTR" form (the gist's own filter name) —
    // \bTHEATRICAL\b alone missed it.
    if (/\bTHEATRICAL\b|\bTHTR\b/i.test(title)) tags.push('THEATRICAL');
    // Task 460 — IMAX Enhanced before IMAX: the owner's tag list has it as a
    // DISTINCT badge; the old IMAX-only regex swallowed the qualifier.
    // Task 461: 'IMAX.Enhanced' (dot-separated) fell through to plain IMAX —
    // the qualifier the owner named explicitly vanished on dot releases.
    if (/\bIMAX[.\s_-]*ENHANCED\b/i.test(title)) tags.push('IMAX Enhanced');
    else if (/\bIMAX\b/i.test(title)) tags.push('IMAX');
    if (/\bCAM\b/i.test(title) && !/\bcam\s*rip/i.test(title)) tags.push('CAM');
    if (/\bSUBBED\b/i.test(title)) tags.push('SUBBED');
    if (/\bDUAL\b/i.test(title)) tags.push('DUAL');
    if (/\bMULTI\b/i.test(title)) tags.push('MULTI');
    // Task 285 (user's explicit list): black-and-white, censored, remixed —
    // plus the other edition/flags release names actually carry.
    // Task 506 (IMG_5459): 4khdhub ships the dotted "B.and.W" spelling —
    // neither this battery (b&w/bw/black-and-white) nor the gist's own
    // BLACK & WHITE filter covered it, so the owner's #1 tag was invisible
    // on the exact source they compared. b[._-]*and[._-]*w joins the forms
    // (B.and.W / B-and-W / B and W); the b→w span only allows separators, so
    // "Big.Bang.and.White" cannot false-positive.
    // Task 508: the owner's "all kinds of black and white formats" sweep —
    // the spaced "B & W" ampersand form (their own list), the fullwidth ＆,
    // and the separator-only Black-White/BlackWhite spellings join; the
    // optional-and group keeps Black Widow safe (after 'Black' + separator
    // the next word must be White, never Widow).
    if (/black[.\s_-]*(?:(?:and|&|n)[.\s_-]*)?white|\bb[.\s_-]*and[.\s_-]*w\b|\bb[.\s_-]*[&＆\/+][.\s_-]*w\b|\bbw\b/i.test(title)) tags.push('B&W');
    if (/\bCENSORED\b/i.test(title)) tags.push('CENSORED');
    if (/\bREMIX(?:ED)?\b/i.test(title)) tags.push('REMIXED');
    if (/\bUPSCALE[D]?\b/i.test(title)) tags.push('UPSCALED');
    // Task 524: REGRADED — the adapter maps meta.regraded into
    // parsedFile.regraded ({stream.regraded}) but NOTHING ever stamped it
    // (not §8c, not the §12 PTT pass), so the registered token could never
    // render true. Same battery class as PROPER/REPACK.
    if (/\bREGRADED?\b/i.test(title)) tags.push('REGRADED');
    // Task 461: UNRATED joins the §8c channel (the bool gap-fill below
    // already keyed on the title token; the tag itself now renders too —
    // the owner's "many more others" class).
    if (/\bUNRATED\b/i.test(title)) tags.push('UNRATED');
    if (/\bOPEN[.\s_-]?MATTE\b/i.test(title)) tags.push('Open Matte');
    if (/\b60[.\s_-]*FPS\b/i.test(title)) tags.push('60FPS');
    if (/\bDUBBED\b|\bDUB\b/i.test(title)) tags.push('DUBBED');
    if (tags.length > 0) meta.specialTags = tags.join(', ');
  }
  // Task 460 — flag/edition gap-fill FROM the §8c tags (the PTT pass never
  // saw these when releaseName was absent — meta.title was the only text).
  // The stock formatter formats render {stream.editions} ("🏆 …") and the
  // proper/repack bools, so filling them here turns the owner's
  // "special tags default ON for all formats and templates" requirement on
  // with ZERO template edits. Existing source/PTT stamps always win.
  if (meta.specialTags) {
    const tagList = meta.specialTags.split(',').map(s => s.trim());
    if (meta.proper == null && tagList.includes('PROPER')) meta.proper = true;
    if (meta.repack == null && tagList.includes('REPACK')) meta.repack = true;
    if (meta.uncensored == null && tagList.includes('UNCENSORED')) meta.uncensored = true;
    // Task 524: remastered/regraded join the bool gap-fill — {stream.
    // remastered} was HARDCODED null in the engine's parse value (base.js)
    // and {stream.regraded} had no stamper at all, while the adapter already
    // maps meta.regraded and the preview shared mapper already reads
    // metaIn.remastered — the server chain was the only broken link.
    if (meta.remastered == null && tagList.includes('REMASTERED')) meta.remastered = true;
    if (meta.regraded == null && tagList.includes('REGRADED')) meta.regraded = true;
    if (meta.unrated == null && /\bUNRATED\b/i.test(title)) meta.unrated = true;
    if (meta.upscaled == null && tagList.includes('UPSCALED')) meta.upscaled = true;
    if (meta.editions == null) {
      const EDITION_LABELS = {
        'DC': "Director's Cut", 'SE': 'Special Edition', 'EXTENDED': 'Extended',
        'THEATRICAL': 'Theatrical', 'REMASTERED': 'Remastered', 'UNCUT': 'Uncut',
        'UNCENSORED': 'Uncensored', 'IMAX': 'IMAX', 'IMAX Enhanced': 'IMAX Enhanced',
        'HYBRID': 'Hybrid', 'Open Matte': 'Open Matte',
        'REGRADED': 'Regraded',
      };
      const editions = tagList.map(t => EDITION_LABELS[t]).filter(Boolean);
      if (editions.length) meta.editions = editions.slice(0, 8);
    }
  }

  // 8d. Parse resolution label (UHD, HD, FHD, etc.)
  if (!meta.resolutionLabel) {
    if (/\bUHD\b/i.test(title)) meta.resolutionLabel = 'UHD';
    else if (/\bFHD\b/i.test(title)) meta.resolutionLabel = 'FHD';
    else if (/\bHD\b/i.test(title) && !/\bHDR\b/i.test(title)) meta.resolutionLabel = 'HD';
  }

  // 9. Infer format from URL if not set
  if (!urlResult.format || urlResult.format === Format.unknown) {
    if (urlLower.includes('.m3u8') || urlLower.includes('/m3u8/') ||
        urlLower.includes('/hls/') || urlLower.includes('/playlist/')) {
      urlResult.format = Format.hls;
    } else if (urlLower.includes('.mp4') || urlLower.includes('.mkv')) {
      urlResult.format = Format.mp4;
    }
  }

  // 10. Parse audio languages from title if countryCodes is minimal
  // Use word-boundary matching to avoid false positives (e.g., "rus" in "Icarus")
  if (!meta.countryCodes || meta.countryCodes.length <= 1) {
    const codes = new Set(meta.countryCodes || []);
    addTitleLangCodes(titleLower, codes);
    if (codes.size > 0) meta.countryCodes = [...codes];
  } else if (meta.staticAudioFace === true) {
    // Task 498 — the GLOBAL real-formats law (owner: "make it show the real
    // formats fetched not hardcoded for any of the formats, also for all
    // sources not hardcoded formats, make it fetch real and correct
    // formats"; the Task-493 Antarctica law generalized to every source).
    // A static face is the SITE's content profile (the [multi, hi, en]
    // dual-audio defaults, the isAnime ja/en ternaries, the 6-language
    // AnimeSalt roster) — NOT per-title measured audio. When the release
    // text (title + releaseName) carries real language tokens they REPLACE
    // the profile extras — the reported bug class (Hindi/Tamil/Telugu
    // movies stamped "Audio: English, Japanese" by a hardcoded face, the
    // per-title truth blocked because a length≥2 face skipped this §10).
    // Measured faces NEVER set the marker (explicit audioTracks/site
    // language data always wins — law layer 1), so they are untouched here.
    // No tokens detected → the profile face stands unchanged (the
    // no-invention guarantee; byte-identical to pre-498 behavior).
    // Idempotent by construction: the replace output re-matches the same
    // tokens, so hydration/memory-tier re-entry converges to the same face.
    const detected = new Set();
    addTitleLangCodes(titleLower, detected);
    if (detected.size > 0) meta.countryCodes = ['multi', ...detected];
  }

  // 10b. Task 285 — runtime (minutes) where the source stashes it (e.g.
  // playimdb's "⏱️ 96 min" line). Enables the bitrate estimate below and
  // {stream.duration} for custom templates when a source never set it.
  // Task 302c — ordered shape ladder, most-specific first. First match
  // wins and a hit that fails the range guard does NOT fall through to a
  // looser shape (the same first-hit semantics the two-form version had):
  //   1. h+m+s: "1h28m45s" "01h28m00s" "2h 05m 30 sec"
  //   2. h+m, sep [. _-:]: "3h 2m" "1h58m" "2H05M" "1h.48m" "2h-48m"
  //      "2h:48m" "2hrs 5mins" "1hr28min" "2 hours 30 minutes" "1 h 28 m"
  //   3. H:MM:SS (MM/SS must be 2-digit): "1:28:00" "00:42:17" — duration
  //      stamps some direct-file hosts bake into filenames
  //   4. minutes: "96 min" "95mins" "104 minutes" "95m"
  //   5. hour-only: "2h" "2hr" "2 hrs" "2 hours" — the trailing \b (kills
  //      "H265"/"1H265" mid-word) plus the (?!\d{2}) lookahead (kills
  //      "H.265", "1H 265", "2h 1080p", "2h 480p") keep codec junk out
  //   6. hMM French style, no m token: "2h05" "2h55" "1h12" "2h 30"
  // Guards: total 40..300 min (min-form keeps its 40..240 floor via the
  // shape-4 total check), word boundaries everywhere so "60H265M",
  // "5.1H265", "64kbps", "300MB"/"300 MB" never fabricate a runtime.
  // Never fabricated when absent.
  if (!meta.duration && !meta.durationMinutes) {
    const shapes = [
      [/\b(\d{1,2})\s*h(?:r|our)?s?[\s._:-]*(\d{1,2})\s*m(?:in(?:ute)?s?)?[\s.]*(\d{1,2})\s*s(?:ec(?:ond)?s?)?\b/i,
        (g) => parseInt(g[1], 10) * 60 + parseInt(g[2], 10) + Math.round(parseInt(g[3], 10) / 60)],
      [/\b(\d{1,2})\s*h(?:r|our)?s?[\s._:-]*(\d{1,2})\s*m(?:in(?:ute)?s?)?\b/i,
        (g) => parseInt(g[1], 10) * 60 + parseInt(g[2], 10)],
      [/\b(\d{1,2}):([0-5]\d):([0-5]\d)\b/,
        (g) => parseInt(g[1], 10) * 60 + parseInt(g[2], 10) + Math.round(parseInt(g[3], 10) / 60)],
      [/\b(\d{2,3})\s*m(?:in(?:ute)?s?)?\b/i,
        (g) => parseInt(g[1], 10)],
      [/\b(\d{1,2})\s*h(?:r|our)?s?\b(?![\s._-]?\d{2})/i,
        (g) => parseInt(g[1], 10) * 60],
      [/\b(\d{1,2})\s*h(?:r|our)?s?[\s.]*(\d{2})(?!\d)\b/i,
        (g) => parseInt(g[1], 10) * 60 + parseInt(g[2], 10)],
    ];
    for (const [re, calc] of shapes) {
      const mo = title.match(re);
      if (!mo) continue;
      const t = calc(mo);
      if (t >= 40 && t <= 300) meta.durationMinutes = t;
      break;
    }
  }

  // 10c. Task 285 — bitrate estimate for direct files: real bytes + real
  // runtime → honest "~X Mbps" (same ~ convention the manifest-bandwidth
  // render uses). NEVER fabricated: needs BOTH a probed/parsed size and a
  // parsed runtime; otherwise the field stays absent.
  if (!meta.bandwidth && meta.bitrateEstimate == null && meta.bytes && meta.durationMinutes) {
    meta.bitrateEstimate = Math.round((meta.bytes * 8) / (meta.durationMinutes * 60));
  }

  // 10d. Task 285c — EXPLICIT bitrate token in the stream's own title
  // ("~1117kbps" — RiveStream PrimeVids cards, measured). Declared beats
  // derived: set BEFORE the estimate so an upstream-declared figure wins
  // over bytes÷runtime, and wins over nothing else. Range-guarded so
  // audio-only bitrates (<100 kbps) and junk (≥100000) never surface.
  if (!meta.bandwidth && meta.bitrateEstimate == null) {
    const kbps = title.match(/~?\b(\d{3,5})\s*kbps\b/i);
    if (kbps) {
      const n = parseInt(kbps[1], 10);
      if (n >= 100 && n <= 99999) meta.bitrateEstimate = n * 1000;
    }
  }

  // 11. Parse sub-source name from URL hostname
  // Skip if URL is a proxy URL (localhost or addon's own host)
  // Skip hash-like hostnames (e.g., da194e3e41011e58ea95b0914c6212d3.example.com)
  // Skip generic CDN prefixes (e.g., cdn, www, api)
  // Skip Cloudflare R2 bucket IDs (pub-XXXX.r2.dev)
  // Skip googleusercontent download hashes
  if (!meta.serverName && !meta.subSource) {
    try {
      const parsedUrl = new URL(url);
      const hostname = parsedUrl.hostname;
      // Skip self-routed cards — EVERY route the addon itself serves that a
      // source can mint into a card URL. Task 185 covered /proxy and
      // /range-proxy (the old substring guard missed `/range-proxy?`, so the
      // user-facing Source lines rendered "MoviesDrive Ignatiusphoenix-5zrn"
      // from the addon's own Render subdomain). Task 528 (owner:
      // "moviesdrive is showing ignatiusphoenix our addon name") measured the
      // SAME leak on the surviving self-hosted stream routes: the Task-462
      // MoviesDrive 4K page-card rides `/dl/<payload>` on the addon's own
      // host, and Gotaku's decrypted trees ride `/gotaku/hls` + `/gotaku/seg`
      // — none matched the two-path predicate, so their cards derived
      // subSource "Ignatiusphoenix-7u20" from the addon's own hostname and
      // the owner template rendered "🛰️ Source MoviesDrive
      // Ignatiusphoenix-7u20" (live-verified on the 1.9.328 production
      // /debug/source probe: the page-card's URL host IS the addon host).
      // The guard stays host-agnostic (covers localhost, the Render host,
      // custom domains — a PATHNAME list of the addon's own relay routes,
      // not a hostname allowlist). /subfix is subtitle-only but same class.
      const selfRouted = /^(?:\/proxy|\/range-proxy|\/dl(?:\/|$)|\/gotaku\/(?:hls|seg)(?:\/|$)|\/subfix(?:\/|$))/.test(parsedUrl.pathname);
      if (hostname !== 'localhost' && !hostname.includes('127.0.0.1') && !selfRouted) {
        const shortName = hostname.replace(/^www\./, '').split('.')[0];
        // Only use shortName if it's a meaningful provider name:
        // - Not a hash (hex strings longer than 12 chars)
        // - Not a Cloudflare R2 bucket ID (pub-XXXX)
        // - Not a googleusercontent download hash (ADGPM2...)
        // - Not a generic CDN/api prefix
        // - Not too short (<= 2 chars)
        // - Not the same as the source label
        const isHash = /^[a-f0-9]{12,}$/i.test(shortName);
        const isR2Bucket = /^pub-[a-f0-9]{8,}/i.test(shortName);
        const isGoogleHash = /^adgpm2/i.test(shortName);
        const isGeneric = ['cdn', 'api', 'www', 'static', 'media', 'video', 'stream', 'proxy'].includes(shortName.toLowerCase());
        const hasCdnInName = /cdn/i.test(shortName);
        // Skip random 3-letter worker subdomains (e.g., abc., ger., cvb. from
        // hindmoviez workers.dev URLs) — these are random and not meaningful
        const isRandomWorker = /^[a-z]{3}$/i.test(shortName) && hostname.endsWith('.workers.dev');
        // Task 370 (bug hunt): skip debrid-service short-name shapes — a
        // subSource like 'Aio' (aio.example.com) / 'Nzb' / 'Trb' fed the
        // NATIVE name line ("Source · Aio"), which AIOStreams' base parser
        // runs parseServiceData over (getServiceRegexes knownNames) → our
        // direct-http cards classified as DEBRID there. The formatter's
        // server chain already junk-guards the same class; the native name
        // and the wire stamp must agree. An honest void beats a false badge.
        if (shortName && shortName.length > 2 && !isHash && !isR2Bucket && !isGoogleHash && !isGeneric && !hasCdnInName && !isRandomWorker &&
            !cardHelpers.isJunkServerToken(shortName) &&
            shortName.toLowerCase() !== meta.sourceLabel?.toLowerCase()) {
          meta.subSource = shortName.charAt(0).toUpperCase() + shortName.slice(1);
        }
      }
    } catch { /* not a valid URL */ }
  }

  // 12. Task 371 — REFERENCE-PARITY RELEASE-NAME PASS (the real engine's
  // parsedFile family). AIOStreams populates {stream.seasons}, {stream.episodes},
  // {stream.seasonPack}, {stream.year}, {stream.editions}/{stream.edition},
  // {stream.proper}/{stream.repack}/{stream.unrated}/{stream.upscaled}/
  // {stream.uncensored}, {stream.subbed}/{stream.dubbed}, {stream.site},
  // {stream.network}, {stream.date}, {stream.country}, {stream.episodeTitle}
  // from @viren070/parse-torrent-title over the release filename
  // (packages/core/src/parser/file.ts). None of ours were ever stamped —
  // the Task 371 token audit measured them null on every real card. Run the
  // IDENTICAL package over the release text and GAP-FILL meta: an existing
  // stamp always wins (sources know better), PTT fills only the voids.
  // meta.title is NEVER taken from PTT (Task 118 contract: {stream.title} is
  // the CLEANED page/curated title, {stream.releaseName} stays the raw text).
  {
    const releaseText = typeof meta.releaseName === 'string' && meta.releaseName.trim()
      ? meta.releaseName.trim()
      : (typeof meta.title === 'string' ? meta.title : '');
    const pageTitle = (typeof meta.title === 'string' && meta.title.trim() && meta.title.trim() !== releaseText)
      ? meta.title.trim() : '';
    // Bounded work: two parses max per card (regex-scale, the reference runs
    // one per card on every resolve). releaseName first (closest to their
    // filename parse); the page title only fills fields the release name
    // parse left empty (page titles often carry the season/episode tokens
    // the download filename lost, e.g. "Show S01E05 Hindi 1080p").
    let parsed = null;
    let pageTitleParsed = null;
    if (releaseText) { try { parsed = pttParse(releaseText.slice(0, 400)); } catch { parsed = null; } }
    if (pageTitle) { try { pageTitleParsed = pttParse(pageTitle.slice(0, 400)); } catch { pageTitleParsed = null; } }
    const pick = (key) => {
      const fromRelease = parsed?.[key];
      if (fromRelease !== undefined && fromRelease !== null && !(Array.isArray(fromRelease) && !fromRelease.length)) return fromRelease;
      const fromTitle = pageTitleParsed?.[key];
      if (fromTitle !== undefined && fromTitle !== null && !(Array.isArray(fromTitle) && !fromTitle.length)) return fromTitle;
      return undefined;
    };
    // seasons/episodes — number[] (PTT expands ranges: E01-E12 → [1..12]).
    // Only stamp when the parse actually found them (a movie parse finds
    // neither — the fields stay absent for movies, the docs' contract).
    if (meta.seasons == null) { const v = pick('seasons'); if (Array.isArray(v) && v.length) meta.seasons = v.map(Number).filter(Number.isFinite); }
    if (meta.episodes == null) { const v = pick('episodes'); if (Array.isArray(v) && v.length) meta.episodes = v.map(Number).filter(Number.isFinite); }
    // seasonPack — the reference's own formula (file.ts:175):
    //   !!(seasons?.length && !episodes?.length)  +  applySeasonPackHeuristics'
    //   episodes.length > 5 rule (a file listing 6+ episodes is a pack;
    //   the folder-size rule has no folder analog here).
    if (meta.seasonPack == null) {
      const seasons = meta.seasons || parsed?.seasons || pageTitleParsed?.seasons;
      const episodes = meta.episodes || parsed?.episodes || pageTitleParsed?.episodes;
      meta.seasonPack = !!(seasons?.length && !episodes?.length)
        || (Array.isArray(episodes) && episodes.length > 5);
    }
    // year — STRING (reference parity: parsedFile.year is a string, so string
    // modifiers like ::replace('-20','-') work; Task 118's preview contract).
    if (meta.year == null || meta.year === '') {
      const v = pick('year');
      if (v != null && v !== '') meta.year = String(v).slice(0, 20);
    }
    // release booleans — reference stamps ?? false; a FALSE stamp here keeps
    // the formatter's 3-branch contract identical to their cards.
    for (const key of ['proper', 'repack', 'uncensored', 'unrated', 'upscaled']) {
      if (meta[key] == null) {
        const v = pick(key);
        if (typeof v === 'boolean') meta[key] = v;
      }
    }
    // editions — string[] ("Remastered", "Extended Edition"); edition ≡ first.
    if (meta.editions == null) {
      const v = pick('editions');
      if (Array.isArray(v) && v.length) {
        meta.editions = v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 80)).slice(0, 8);
        if (meta.edition == null && meta.editions.length) meta.edition = meta.editions[0];
      }
    }
    // subbed/dubbed — reference: parsedFile flags OR a non-empty parsed
    // subtitles list; existing source stamps (isDub/hasSubtitles) win.
    if (meta.subbed == null) {
      const subbedFlag = parsed?.subbed ?? pageTitleParsed?.subbed;
      const subbedList = parsed?.subtitles ?? pageTitleParsed?.subtitles;
      if (subbedFlag != null || subbedList != null) meta.subbed = !!(subbedFlag || (Array.isArray(subbedList) && subbedList.length));
    }
    if (meta.dubbed == null) {
      const dubbedFlag = parsed?.dubbed ?? pageTitleParsed?.dubbed;
      if (dubbedFlag != null) meta.dubbed = !!dubbedFlag;
    }
    // network — release-name platform tags ("AMZN" → "Prime Video", "CR" →
    // "Crunchyroll"); §8b's word-ladder already covered the prose spellings,
    // PTT catches the tag forms. Gap-fill only.
    if (!meta.streamingPlatform) {
      const v = pick('network');
      if (typeof v === 'string' && v.trim()) meta.streamingPlatform = v.trim().slice(0, 60);
    }
    // site — PTT's native site token now feeds the Task 370 channel directly;
    // deriveReleaseSite stays as the formatter-side fallback for the cards
    // whose text shapes PTT doesn't match.
    if (!meta.site) {
      const v = pick('site');
      if (typeof v === 'string' && v.trim()) meta.site = v.trim().slice(0, 120);
    }
    // Task 505 — releaseGroup gap-fill from the release text. §8's own ladder
    // runs over the curated title (+releaseExtra), whose tails are size/host
    // labels ("[35.64 GB]") or synthetic host tags — junk-guarded to a void;
    // the releaseName-borne release-grammar group ("-GRP" tail, "(GRP).mkv"
    // tail — PTT's group field, the SAME parse other addons render as
    // {stream.releaseGroup}) was therefore never stamped. Gap-fill only: an
    // existing §8 stamp always wins, PTT's own junk law guards the token.
    if (meta.releaseGroup == null) {
      const v = pick('group');
      if (typeof v === 'string' && v.trim()) meta.releaseGroup = v.trim().slice(0, 60);
    }
    // date/country/episodeTitle — PTT parses these from release names
    // (docs: "Date extracted from filename" / "Country tag" / "Episode title").
    for (const key of ['date', 'country', 'episodeTitle']) {
      if (meta[key] == null || meta[key] === '') {
        const v = pick(key);
        if (typeof v === 'string' && v.trim()) meta[key] = v.trim().slice(0, key === 'episodeTitle' ? 200 : 40);
      }
    }
    // audio languages — PTT emits lowercase codes ("ita" → "it"); our
    // language channel is meta.countryCodes (§10 parses the same family).
    if (!meta.countryCodes || !meta.countryCodes.length) {
      const langs = parsed?.languages ?? pageTitleParsed?.languages;
      if (Array.isArray(langs) && langs.length) {
        const codes = langs.map((l) => String(l).toLowerCase().slice(0, 8)).filter(Boolean);
        if (codes.length) meta.countryCodes = codes;
      }
    }
    // Task 302 companion — the unit-EXPLICIT runtime channel. §10b derives
    // minutes (durationMinutes); {stream.duration} renders SECONDS (docs),
    // so stamp the seconds form when minutes are known. Source-stamped
    // meta.duration keeps its raw value for the native pattern renderer.
    if (meta.durationSeconds == null && meta.durationMinutes != null && Number(meta.durationMinutes) > 0) {
      meta.durationSeconds = Math.round(Number(meta.durationMinutes) * 60);
    }
  }

  urlResult.meta = meta;
  return urlResult;
}

// ─── THREE-WAVE SOURCE ORDER (Task 43 — data-driven, production-measured) ───
// Task 74: moved to MODULE scope (was function-scoped inside resolve()) so the
// idle Cache-Keeper can import the exact same ordering — single source of
// truth, zero drift. resolve() calls orderSourcesForRequest() below.
//
// Symptom (user report): "only 7-8 sources show streams, others show
// none". Root cause measured on production (isolated /debug/source runs,
// Sep 2026): the old single PRIORITY set held 23 sources — many of them
// slow or zero-yield (stellarrip content drought 22s/0, cinejoyaio
// crypto 0, anineko DB outage, nikastream 20-30s) — while genuinely fast
// productive sources (raflix 7@2.1s, cinewave 46@1.5s, hdhub4uv2 6@4.1s,
// movieshuntv2 5@10.1s) queued BEHIND all of them and never started
// within the 15s client budget. Cold request settled only ~11 sources,
// half of them 0-yield.
//
// Fix: three waves, ordered by MEASURED cold productivity:
//   wave 0 (race-critical): fast (<8s) + productive — occupy the 10 slots
//     first, settle 3-12s, land in the cold response.
//   wave 1 (medium): 8-16s sources — start as wave-0 slots free; some
//     land cold, the rest complete in background and cache (5min TTL).
//   wave 2 (background-only): slow (>budget), Playwright, PoW-heavy, or
//     known-dead upstreams — they never landed cold anyway; starting them
//     last frees race slots. Results still cache for warm requests.
// Anime-only sources are type-aware: wave 1 for series (primary anime
// deliverers), wave 2 for movies (anime movies are covered by the
// general wave-0/1 sources — 4khdhub/cineby/streamxtv/hdhub4u verified).
//
// NOTE: final card order is independent of this sort (urlResults are
// re-sorted by height/bytes/priority before the build loop).
// ORDER WITHIN WAVE 0 MATTERS: only 10 slots exist; light sources (1-3s)
// must start first so slots churn and the next sources start early.
// Task 66 A/B vs the original repo DISPROVED the "heavy aggregator holds
// a slot 12s+" label: cinewave measured cold 46 cards @1.5s isolated (its
// pixeldrain finals are instant HEADs). cinewave/watchseries/necro now sit
// at the FRONT (positions 7-9) — see the Task 66 comment at 'cinewave'.
// This is an ORDERED array — the resolver starts these sources in exactly
// this sequence (index becomes the sort rank; wave 1 = 100, wave 2 = 200).
const WAVE1_SOURCE_ORDER = [
  // light embed/API sources — measured 1-3s fresh, free slots fast
  'moviebox',      // 1 @2.7s local fresh
  'vidlink2',      // 3 @3.1s local fresh
  'vidfast',       // 4 @~2s
  // vidking REMOVED Task 148 (DNS-dead globally)
  'vidsrcsbs',     // 3 @~2s
  // Task 666: watchapi — the Watchout2025/api static-catalog source (4K
  // multi-audio bigbang masters + orion embedded-subs HLS). Measured 0.2-3s
  // warm / ~1.7s cold through the full wrapper (Avengers 2 cards incl 4K;
  // GOT 1 card; Dark 1 card) — light class. Wave-0 slot so its cards land
  // IN-round: the unclassified tier-100 placement measured never reaching it
  // under the prod budget cut (R1-R6 user-path rounds 21→124 streams with
  // zero watchapi cards while /debug/source delivered every time).
  'watchapi',      // 2 @2.6s prod fresh (Avengers 4K+1080p), 1 @0.2-0.6s warm (GOT/Dark)
  // Task 497 (owner: "tackle Batch B-k so the resolver reliably waits for the
  // +4.3s bridge"): atlantic PROMOTED from the 4K group (position 15) into
  // the FIRST-6 start batch. Production census (scripts/task497_bk_census.py,
  // v1.9.299, 5 merged rounds DS/JJK): atlantic drew queueMs 13.3s at position
  // 15 under merged contention (Task-120 starvation signature — same class as
  // anisnatch/dexter/nexa) and its chain missed BOTH the 20s early-ship AND
  // the 28s hard-ship line in 2/5 rounds (absent from the response entirely),
  // while /debug/source isolated runs bridged 5/5 every time. With the Task
  // 495 dash bridge landing at +2.7-4.3s INSIDE its resolve, atlantic must
  // START at t≈0-1s: from a first-6 slot it settles ~6-13s — inside every
  // ship-gate class measured — and the wave-0 gate (wave0Settled >=
  // wave0Ids.size) then makes the response WAIT for the bridge instead of
  // shipping without it. Atlantic is the addon's flagship enriched source
  // (4K + per-language DUB faces) — first-batch placement matches the Task-66
  // doctrine. Occupies one first-batch slot ~5-13s; the 1-3s light starters
  // it displaces churn back within seconds (measured slot roll).
  'atlantic',      // Task 497: 15→5 — queueMs 13.3s measured at 15; bridge must land in-round
  // vegamovies REMOVED Task 462 (owner-authorized; was the VidKing
  // placeholder card — dead since the Task 148 extractor removal)
  // Task 120: anisnatch PROMOTED to the wave-0 front batch — first placement
  // (tail, after nxsha) still starved on Render's 0.1 CPU: wave-0 slots roll
  // fast for the light sources, so position ~35 started it at t≈15-25s and
  // its 12-21s aggregator chain missed the 40s budget on every merged round
  // while /debug/source isolated runs delivered 19 cards @2s (warm caches).
  // Same evidence standard as the cinewave promotion above: fast-productive
  // starters belong in the first batch on a starved CPU; the 25-min session
  // warmer keeps its chain at the warm end.
  'anisnatch',
  // Task 127: devideosrc — the source-level chain (player page + POST
  // /api/resolve) measured 0.3-0.8s live; only the hoster-extract step is
  // slow, and that runs inside the same slot as every other embed source.
  // Light-productive starter → wave-0 light batch (unclassified sources
  // start wave-1 and structurally miss the budget on Render's 0.1 CPU).
  'devideosrc',
  // Task 167: dexter.pw (Task 166) — light API source (isolated 4 cards
  // @0.5-1.7s movies, 2 cards @0.7-13.7s anime incl SUB/DUB lanes, direct
  // 4K CDN masters) left unclassified: merged sweeps measured queueMs
  // 16.4s on Render's 0.1 CPU (68-source contention), so under the user's
  // 15s client budget it could never deliver — bare /stream runs showed
  // dexter=0 while /debug/source isolated runs passed every time, the
  // exact anisnatch Task-120 starvation signature. Wave-0 light batch →
  // first free slots, sub-2s work lands inside any budget.
  'dexter',
  // (nexa wave-0 entry REMOVED Task 598 — source removed by owner order.)
  // Task 487: onetouchtv — light API chain (search+detail+episode AES calls,
  // measured 4-7s isolated on Vincenzo S1E1 / Solo Leveling ReAwakening with
  // multi-server lanes + subtitle files). Same starvation signature as nexa:
  // unclassified (wave-100) it never landed a card in merged rounds while
  // every isolation probe passed — wave-0 light batch → first free slots.
  'onetouchtv',
  // Task 489: antarctica — the LIGHTEST source in the registry (no scraping:
  // one Turso index read + ≤2 pixeldrain API list calls, measured ~1-2s
  // isolated). Same starvation signature as nexa/onetouchtv measured locally:
  // unclassified (wave-100) it ran in ZERO merged 82-source rounds (rounds
  // settled 21/79 inside the 40s budget while [antarctica] isolated probes
  // returned 2 cards every time) — wave-0 light batch → first free slots.
  'antarctica',
  // Task 209: animecube — light API chain (sitemap+RSC+registry+sources →
  // signed Dailymotion/Rumble masters), measured ~2-4s isolated on sandbox.
  // Unclassified sources start wave-1 and structurally miss the budget on
  // Render's 0.1 CPU (the anisnatch Task-120 starvation signature).
  'animecube',
  // Task 314 fix3: cinecat positioned HERE — immediately after the light batch
  // (2-4s starters that churn the 15 slots fast) and BEFORE the heavy medium
  // group. fix2 initially placed it after hindmoviez (position 30/33): the
  // heavy chains ahead of it (bollyflix 26-32s, uhdmovies 36s, desiflix 23-32s,
  // hindmoviez 15s+) hold their slots, so under merged contention cinecat
  // started at t≈15-20s and its budget-raised chain (engine 30s — slow legs
  // now RETRY instead of fast-failing) settled past the 30s late-gate —
  // /debug/stream echo: earlyShip {fired:false, late:true}, cinecat absent
  // from the echo rows on AOT rounds while SOLO rounds delivered 1 card @7.2s.
  // The Task 66 doctrine verbatim: "ORDER WITHIN WAVE 0 MATTERS — light
  // sources (1-3s) must start first so slots churn and the next sources start
  // early"; same lesson as anisnatch's Task 120 promotion (position ~35 →
  // start t≈15-25s → missed every merged round). From this slot cinecat
  // starts at t≈2-6s and settles 10-20s — inside the early-ship AND the
  // late-gate windows on every round class measured.
  'cinecat',       // 1-6 @7.3-8.3s solo prod (ZCDN 4K + Kyoto SUB/DUB payload-class)
  // ── Task 408 MEASURED 4K GROUP (verify-first, prod evidence 2026-10-31,
  // v1.9.199): the /debug/stream echo on tmdb:157336 showed the 4K-capable
  // deliverers parked at positions 17-27 — under merged contention they
  // queued 17.5s+ for a slot (uhdmovies queueMs=17506ms), only 24/75
  // sources even STARTED inside the 40s budget, and cold round 1 shipped
  // 1× 4K card while the user reads the grid as "most of the sources are
  // not returning 4k streams". Isolated prod runs the same day proved the
  // sources themselves healthy: uhdmovies 3×2160p @4.8-15s (2ms warm-cache
  // serve), fourkhdhubone 6 @1.7-5.9s incl 2160p, hdhub4uv2 2160p @3.2s,
  // cinejoyaio ~2s cold incl 2160p, atlantic 2.5-3.2s incl 2160p. The
  // Task 66 doctrine verbatim: "ORDER WITHIN WAVE 0 MATTERS — light sources
  // (1-3s) must start first so slots churn and the next sources start
  // early". All five are 1.7-15s starters → they now sit DIRECTLY after the
  // light batch + cinecat and BEFORE the heavy medium group (bollyflix /
  // katdrama / desiflix / hindmoviez chains), taking slots at t≈2-6s and
  // settling inside every budget class measured.
  'uhdmovies',     // Task 408: 17→11 — 3×2160p @4.8-15s isolated prod, 2ms warm serve
  'fourkhdhubone', // Task 408: 21→12 — 6 @1.7-5.9s isolated incl 2160p (HubCloud finals)
  'hdhub4uv2',     // Task 408: 24→13 — 2160p @3.2s isolated (Oppenheimer)
  'cinejoyaio',    // Task 408: 26→14 — ~2s cold incl 2160p (Lisbon)
  // atlantic MOVED to the first-6 start batch (Task 497 — rationale comment
  // at the top of this list). The 4K group is now 4 members + movieshuntv2.
  // Task 410: movieshuntv2 REVIVED on new4 — same hubcloud-final class as the
  // 4K group (abhilinks → hubcloud.ist → gamerxyt → R2 206-verified direct /
  // lh3), measured 7 cards incl 2160p on the revived scraper (Interstellar
  // standalone) with the movie path sorting 2160p chains FIRST (Task 154
  // rank) — a wave-1 start would structurally miss the budget (the Task-66
  // starvation signature). Sits directly after the measured 4K group it
  // belongs to; gdflix's new Turnstile gate costs it nothing (honest null).
  'movieshuntv2',  // Task 410: 16 — 7 @ up to 2160p (R2 direct) standalone revived
  // Task 66: cinewave/watchseries/necro moved UP from the wave-0 tail.
  // The "heavy aggregator" label was wrong for cinewave — measured cold
  // 46 cards @1.5s isolated (its pixeldrain finals are instant HEADs; the
  // 12s+ slot-hold claim came from warm-cache A/B noise). Production
  // proof (Render 0.1-CPU cold boot, Dune tt1160419): wave-0-last start
  // queued it behind 25 sources and it MISSED the 40s budget (10-card r1)
  // while the original repo — which starts it 3rd in registry order —
  // lands it on one refresh. r2 it delivered 28@17.8s. Fast-productive
  // sources belong at the FRONT of the wave on a starved CPU.
  // Task 408: cinewave 11→16 — still front-15 on the first churn cycle
  // (the light batch settles in 0.5-3s), its pixeldrain finals stay
  // instant; the 4K group above is the same measured-fast class.
  'cinewave',      // 28-46 @1.5-17.8s — orig starts it ~3rd
  'watchseries',   // 11 @3.1s production-measured
  'necro',         // 5
  // Task 70: wave-2 → wave-0 promotions for the user-named regression
  // class ("you broke 4khdhub, desiflix, 2peckle"). Wave-2 starts land
  // at ~25-40s on cold resolves (27 wave-0 entries hold the 15 slots
  // first) — structurally unable to finish inside the 40s budget, so
  // these sources were invisible on every cold first round and only
  // surfaced via warm caches. Measured fast/productive:
  //   - vixsrc: constructs its playlist card instantly (no upstream
  //     scrape; token empty for free titles) — 1 multi-language card
  //     every round for free. Front position.
  //   - peckle: 9 cards incl 4K @1.7s production-measured (FEBBOX).
  //   - desiflix: 23-32s chain (Task 59) — starting at a ~2-5s slot
  //     puts its finish INSIDE the 40s budget on cold r1; as wave-2 it
  //     started at 25-40s and never landed. Upstream (desitvhub Azure)
  //     is flaky — measured 30-95s with empty windows — the Task 70
  //     uncached-failure retry contract plus the wave-0 start give it
  //     the best possible delivery path.
  'vixsrc',
  'peckle',
  // proven cold landers in production 15s races (must not regress)
  // ('4khdhub' REMOVED Task 185 — it was the SAME shared scraper
  // (src/nuvio/4khdhub_one.cjs) as fourkhdhubone since 4khdhub.link 301'd to
  // 4khdhub.one: measured tt22084616 prod response = 15/15 IDENTICAL resource
  // URLs from both registrations → user-facing duplicate cards
  // "4KHDHub" + "4KHDHub.one" with same size/quality. fourkhdhubone — the
  // scraper's owner — keeps delivering everything. Task 186: its label was
  // renamed '4KHDHub.one' → '4KHDHub' per user request — A/B probe confirmed
  // the removed and surviving registrations served IDENTICAL URL sets.)
  'playimdb',      // 3 @1.6s local fresh
  // (cineby wave entry REMOVED Task 570 — source removed per user order;
  //  the Task-569 measurement: filmu API 301s to vidly.pro, CF-hostile to Render.)
  'hindmovie',     // 1 @4.4s
  // (cinefreak wave-0 entry REMOVED Task 264 — source removed: OAuth+Turnstile mint gate.)
  // Task 53: user-reported missing sources — promoted from wave-2 to the
  // FRONT of the medium group (right after the 0-3s embed/API sources so
  // their slots free immediately). Isolated fresh: moviesdrivev2 4 @6.5s,
  // uhdmovies 1 @6.7s, movieshuntv2 5 @10.1s — starting at ~2-4s lands
  // them ~9-14s, INSIDE the 15s budget, for movies AND series (series
  // slots are held 9-15s by slow chains, so late positions never started).
  // Task 408: moviesdrivev2 15→24, katdrama 16→25 — the measured-4K group
  // above took the front-medium slots; both stay early-medium, their
  // 3.6-6.5s chains still start on the first churn cycles.
  // Task 408: movieshuntv2 REMOVED — upstream dead. Measured 2026-10-31:
  // new3.movieshunt.website 302s EVERY path (root AND /lookup.php) to a
  // Google search for "movieshunt.app"; the whole domain family
  // (.casa→.icu→.ws→.app) collapses to a static "Movieshunt Official Site"
  // portal with NO search API (its own links point at sister sites
  // hdhub4u.mobile / allmoviespoint.com). The scraper can never return a
  // card again — prod merged rounds measured 0 cards on 5 titles while
  // burning a wave-0 slot every round. Registration + files deleted
  // (source/index.js, sourceRegistry, addonConfig tags, MoviesHuntV2.js,
  // movieshunt_v2.cjs); task110_boot_verify pins the absence.
  'moviesdrivev2', // 4 @6.5s fresh (8-hop chain) — original MoviesDrive 25s
  'katdrama',      // 1-3 @3.6-6s fresh (search+post+hub chain)
  // Task 70: desiflix wave-2 → wave-0 tail (see the Task 70 block above).
  'desiflix',      // 23-32s chain — early start puts the finish in-budget
  // Task 71: hindmoviez promoted medium → wave-0 tail. Isolated 16 cards
  // @15.3s (4K/1080p direct MKV via the hshare→hcloud→workers.dev chain)
  // but as a medium-group source it started at ~25-40s under merged
  // contention, missed the 40s budget EVERY round (production-measured
  // hindmoviez=0 in all merged rounds while /debug/source returned 16)
  // and its results were discarded at budget expiry before the straggler
  // cache could take them. Early start = the same fix pattern as
  // desiflix (Task 70) and cinewave (Task 66).
  'hindmoviez',    // 16 @15.3s isolated — chain too long for a late start
  // Task 408: bollyflix MOVED TO THE WAVE-0 TAIL (14→28). It stays wave-0
  // (the Task-70 doctrine: wave-0 = starts IN-REQUEST; the Task-59 comment
  // below documents its 2160p deliveries when healthy). Measured prod
  // 2026-10-31: its gdflix gs page answers HTTP 403 from Render egress on
  // BOTH transport rungs (got-scraping AND the Task-361 curl escape hatch
  // — the Task-361-era evidence was sandbox 200 vs Render 403; now both
  // 403), so every merged round it held a FRONT slot 26-32s and returned
  // zero, starving the sources behind it. Tail position = it still starts
  // in-request, its chain runs into the post-ship tail, and the moment the
  // wall lifts its 2160p cards return via the r2 refresh exactly like
  // every other background-cached source. No scraper-code change — the
  // wall is upstream IP-class, not ours to lift.
  // Task 59: bollyflix promoted (index 16 → 7). Measured fast + 4K-
  // capable (5 cards @3.6-7.5s isolated incl 2160p), but its gdflix
  // mfile chain runs 26-32s under merged contention — starting it
  // behind 15 earlier wave-0 entries queued it 6.9s and pushed the
  // chain past the 35s per-source cap on true-cold r1 (zero cards).
  // Early start = full 35s headroom, and satisfies the up-to-4K
  // start-priority requirement.
  'bollyflix',     // 5-6 @3.6-7.5s fresh when unblocked; gs-page egress-walled 2026-10-31
  // Task 47: cinejoyaio and Task 48: atlantic comments MOVED UP with their
  // entries (Task 408 4K group) — 4K-capable + measured-fast → wave-0
  // per the up-to-4K priority, now with the start order to match.
  'videasy',       // 6 (proven cold lander, slower fresh)
  // Task 66: cinewave/watchseries/necro PROMOTED to the wave-0 front
  // (see comment at vegamovies) — the tail slot starved them on cold
  // 0.1-CPU resolves. Entries kept here as documentation anchors only.
  // Task 111: purstream + dahmermovies4k REMOVED (user keep-or-remove rule —
  // prod-verified zero-delivery via egress IP-class gates: purstream API 403s,
  // dahmer double-gated). castle stays (playable on prod).
  'castle',
  // Task 112: nxsha was RE-ADDED as a multi-server aggregator riding wave-0
  // (curl+got-scraping ladder, ~15-22s cold) — REMOVED 2026-10-26 (Task 360,
  // user request): datacenter-egress CF wall on every transport; slot freed.
  // Task 120: anisnatch — same slow-aggregator class as nxsha (encrypted API
  // session + per-server /video/ + player resolution + probes ≈ 12-21s warm,
  // more cold): wave-0 slot required for in-budget landing; wave-1 start
  // measured zero in every merged round on prod (debug/source isolated 19
  // cards @2s vs merged 0 — pure scheduling starvation).
  // (multishows wave-2 entry REMOVED Task 264 — source removed: Livewire/relay collapse.)
  // Task 614: vivarium — measured-fast signed aggregator appended at the TAIL
  // (no existing position shifts): solo prod probe 12 cards @3.8s (TT0371746),
  // local merged rounds 12 cards in rounds 1-2, but the default medium tier
  // (100, registry slot ~40) started it at t≈25-40s under Render contention —
  // past every ship line in the owner's 5-refresh production test (5×0 cards
  // while the solo probe delivered). Same measured starved-tier class the
  // Task-120 anisnatch entry documents; wave-0 starts it at t≈0-6s.
  'vivarium',
  // Task 616: kadar — the owner-named new source (anigato.lol engine),
  // appended at the TAIL (no existing position shifts): registry slot 81/81
  // would start it ~t≈35s+ under the 6-slot semaphore — the exact measured
  // starvation class the vivarium entry above documents. Wave-0 membership
  // + the WAVE0_FRONT_IDS front slot start it on the first freed slot.
  'kadar',
];
// Task 497 — ALWAYS-LIVE sources: excluded from the Task-225 persistent DB
// pre-resolve hydration AND from its write-through, so their merged-round
// cards ALWAYS come from a live lane-validated resolve (or Source.handle's
// own 60s memory tier — full sets only, never a stale partial row).
// Measured reason (Task 496 + census): atlantic's DB rows are written by
// whatever the LAST completed resolve returned — during a chione origin-502
// window or a contention-cut round that row is a 3-card legacy-only set,
// and hydration then SKIPS the live resolve for 60s serving it (measured
// `atlantic count=3 0ms cached:'db'` + 144-card merged rounds with zero
// /dashbridge cards while /debug/source bridged 5/5). Atlantic's dash cards
// are the whole point of the Task-495 bridge — the source is fast (6-13s
// from a first-6 slot, Task 497 wave promotion) and its 60s declared ttl
// makes DB rows worthless beyond one minute anyway. Rows are also no longer
// WRITTEN for this set (the reader is loadBundle hydration only — grep
// loadBundle/saveEntries — so skipping writes saves the Turso churn and
// cannot starve any other tier).
const ALWAYS_LIVE_SOURCE_IDS = new Set(['atlantic']);
// Task 615 — WAVE-0 FRONT SLOTS: members here start with the FIRST-6 batch
// regardless of their array position in WAVE1_SOURCE_ORDER (the live waveOf
// returns this tier instead of the member's index). MEASURED on prod 1.9.415
// (/debug/stream, NYSM3, 36.2s sweep, 80 scheduled): the 6-slot semaphore
// (MAX_CONCURRENT_SOURCES=6) drains wave-0 by ARRAY POSITION — index-15
// cinejoyaio queued 23.0s and the LAST member vivarium (index 32, the
// Task-614b tail append) NEVER STARTED AT ALL inside the sweep while the
// solo /debug/source/vivarium probe delivered 13 cards @~4s from the same
// egress — the Task-614b promotion fixed the TIER (100 → wave-0) but the
// tail slot still starves: same measured class as the Task-120 anisnatch
// and Task-408 bollyflix notes. A front-slot tier (5 = first-reserve, after
// anisnatch) starts vivarium on the first freed slot (~1-4s measured from
// vidfast/moviebox settle/error frees) → settle ~2-8s for a 0.9-4s solo
// resolver, inside every budget ≥15s. Zero array edits: every task408
// idx()-pin and the light-batch slice stay byte-identical, and the wave-0
// SHIP GATE keeps counting vivarium (membership is WAVE1_SOURCE_ORDER-based,
// not tier-based). Learned-boost interplay stays safe: the boost gate
// requires waveOf >= 100, so a front-slot source can never be double-promoted.
const WAVE0_FRONT_IDS = new Set([
  'vivarium',      // Task 615 — tail slot measured never-starting (above)
  'kadar',         // Task 616 — registry-last position (81st of 81): the same
                   // measured starvation class (the 6-slot semaphore drains
                   // wave-0 by ARRAY POSITION; a tail slot starts past every
                   // ship line). Front slot = the first freed slot (~1-4s) →
                   // settle ~2-5s (two watch legs + bounded master reads).
]);
const WAVE2_SOURCE_IDS = new Set([
  // measured 8-16s solo — partial cold landing, rest cached in background
  // (Task 53: movieshuntv2/moviesdrivev2/uhdmovies PROMOTED to wave-0 —
  // user-reported missing; see WAVE1_SOURCE_ORDER)
  'streamxtv',     // 4-5
  // (stellar wave-2 entry REMOVED 2026-10 — source removed by user request.)
  'vegamovies2',   // uhdmovies: promoted (6.7s+ multi-hop, 4K group)
  // Task 59: desiflix promoted BACKGROUND_ONLY → wave 2 (medium). Its
  // manifest.desitvhub aggregation chain measures 23-32s — the restored
  // 40s client budget (Task 56) means it now lands IN-request on cold
  // resolves instead of only via the background tail (whose per-instance
  // cache a multi-instance Render deployment often never sees again).
  // Task 70: desiflix REPROMOTED to wave-0 (see WAVE1_SOURCE_ORDER) —
  // wave-2 starts land at ~25-40s on cold resolves and never finish.
  // nowhdtime REMOVED Task 96 (nhdapi gates Render egress — zero prod
  //   deliveries; source + provider deleted).
  // Task 177: duplicate 'hindmoviez' entry removed — it is ALREADY in
  // WAVE1_SOURCE_ORDER above (Task 70 repromotion comment), and wave-0 wins
  // waveOf(), so this WAVE2 entry was unreachable stale drift.
  // (cinebyrocks wave-2 entry REMOVED — source removed by user request.)
  'imdbplay', 'framextv',
  // Task 70: 'vixsrc' and 'peckle' promoted to wave-0 (user-named class).
  // kmmovies REMOVED Task 96 (magiclinks CF-gates Render egress — zero prod
  //   deliveries since Task 86; source + provider deleted).
  'vidzee',
  // (pantyflix wave-2 entry REMOVED 2026-10-26 — source removed by user
  // request, Task 360: datacenter-egress CF/timeout gates.)
  // netlio REMOVED Task 126 (Watchout2025/api GitHub data provider wiped)
  'rivestream', 'cinehdplus',
  // (persianstremio wave-2 entry REMOVED Task 598 — source removed by owner
  //   order; the vercel.app host answers HTTP 402 plan-limit from every egress.)
]);
const BACKGROUND_ONLY_SOURCE_IDS = new Set([
  // never land within the 15s budget (measured) or known-dead upstreams;
  // run last so their slots don't starve the race — results still cache
  // (stellarrip REMOVED 2026-10-26 — user request, Task 360: CF-gated entry
  // from Render's datacenter egress on every transport; the PoW chain and
  // its background slot are gone.)
  // cinejoyaio REMOVED Task 47: fixed upstream migration (api.wing.st),
  // measured ~2s cold with 2160p — promoted to wave-0 (WAVE1_SOURCE_ORDER)
  // desiflix REMOVED Task 59: promoted to wave-2 (measured 23-32s, lands
  // in-request under the 40s client budget)
  // persianstremio REMOVED Task 61: promoted to wave-2 (measured 21 cards
  // @11.3s isolated — inside the 40s budget, was invisible as background-only)
  // (videasyto wave-2 entry REMOVED — source removed by user request.)
  // Task 177: stale 'movix' removed — the Movix class is deliberately dormant
  // (upstream alive but embed hosts lack extractors; see
  // scripts/task177_registration_audit.mjs DORMANT_CLASSES). A wave entry for
  // an unregistered id can never match a live source.
  'verhdlink',
]);
export const ANIME_ONLY_SOURCE_IDS = sourceRegistry.ANIME_ONLY_SOURCE_IDS;
// Task 69: anime-only sources are episode-scrapers — on MOVIE requests
// they are guaranteed zero-yield (production-measured: all 21 returned 0
// on every probed movie while queuing 26-39s behind the real sources).
// Each useless scrape burns a concurrency slot AND, after budget expiry,
// clogs the background tail that warms the cache for the NEXT title —
// the direct cause of "next movie opens with 3-5 streams". Skip them
// entirely for movies. Series behavior is unchanged (anime sources are
// the primary deliverers there). Env escape hatch kept for diagnostics.
//
// Task 144 REVISION (prod-measured, the user report "Animo is not showing"):
// the unconditional movie skip ALSO made the Task 140 anime sources invisible
// on every anime MOVIE — Your Name returned 0 animo cards via /stream while
// /debug/source/animo delivered 5 valid cards @5.9s on the SAME prod egress.
// The title itself now decides: when the active set carries anime-only
// sources AND the request is a movie, the resolver fetches TMDB /movie
// details once (24h verdict cache) and schedules anime-only sources iff the
// movie is anime (Animation genre + Japanese original language). Generic
// movies keep the Task 69 fast path; TMDB failure stays fail-closed (= the
// old skip). Env semantics: ANIME_SOURCES_ON_MOVIES='1' = old always-on
// hatch, '0' = hard off (diagnostics), unset = verdict gate (default).
const animeOnMoviesMode = () => {
  // Read LIVE (not module-load-captured) — semantics unchanged (Render env
  // never mutates mid-process), but diagnostics/env flips are honored and
  // the Task 144 unit tests can exercise all three modes in one process.
  const v = process.env.ANIME_SOURCES_ON_MOVIES;
  return v === '1' ? 'always'
    : v === '0' ? 'never'
    : 'verdict'; // Task 144 default
};

// Task 144: user-named anime sources promoted ABOVE the generic wave-100
// anime tier (Task 140 request: "Make it work for this source also...").
// Measured on prod egress cold (/debug/source): animo 5 cards @5.8s series /
// 5 @5.9s movie — fast + productive, yet at wave 100 (series) it queued
// behind ~39 settled sources and structurally MISSED the 40s budget on every
// cold first response (probe: 0 animo cards shipped while direct run gave 5;
// only refreshes served it from the warm cache — a source the user never
// sees on new titles). Wave 50 = start at the first freed slot, land in the
// FIRST response, WITHOUT coupling to the wave-0 ship gate (wave0Ids is
// untouched — a flapping upstream here delays scheduling order, never the
// response itself).
// Task 150: anipm joins the tier — ani.pm's 4-hop chain is ~1.5s cold
// (search 0.3 + bootstrap 0.28 + session 0.28 + embed 0.23 + master
// validate ~0.2, all live-measured), 1080p + 8-10 subs + dub per title,
// productive on anime movies AND series. Same structural rationale as
// animo: at wave 100 it queued behind ~39 settled sources on cold rounds.
// Task 363: gogoanime joins the tier — the exact Task-144 class, proven
// fresh on prod 1.9.159: /debug/source/gogoanime delivers 2 cards (sub+dub
// blogger/googleusercontent rungs) @5.5s isolated while a cold /stream round
// shipped 0 gogo cards in 43.6s (28 cards from other sources) — at wave 100
// (anime-only, unclassified in every static table) it queues behind ~39
// settled sources and misses the response budget. The Task-225 learned tier
// can never rescue it either: the monitor calls handleInternal DIRECTLY
// (SourceMonitor.js:537), so its deliveries never recordSourceOutcome —
// never ships → never recorded productive → never boosted (chicken-and-egg).
// Measured 5.5s cold fits the first freed slot; /dl-wrapped cards carry
// session-minted googlevideo URLs re-resolved at play time.
const PROMOTED_ANIME_SOURCES = new Set(['animo', 'anikage', 'anipm', 'gogoanime']);
// Task 456: the Task 455 'nekowatch' promotion was reverted with the source —
// its signed /proxy/hls relay binds the RESOLVER's egress IP (Render egress is
// per-connection), so /proxy replay 403s upstream 100% reproducibly; removed
// per the owner's own 'Only add if it works' gate (worklog Task 455 records).

// Task 144: anime-movie verdict cache (tmdb numeric id → {verdict, ts}).
const ANIME_MOVIE_VERDICT_TTL = 24 * 60 * 60 * 1000;
const animeMovieVerdicts = new Map();
// Task 371: catalogue metadata cache ({metadata.*} channel) — per content key,
// 30min TTL (TMDB details are static per title; the episode extras ride along).
const CATALOGUE_META_TTL = 30 * 60 * 1000;
const catalogueMetaCache = new Map();

// Task 91: honor each source's declared contentTypes. Series-only sources can
// never deliver on movies (cinehdplus needs an episode for every one of its
// paths) and movie-only sources can never deliver on series (production-
// measured: uhdmovies 0 @0.8s, verhdlink 0 @1.1s, meinecloud 0 @19.6s — that
// last one burns a 20s slot on EVERY series request; acermovies' search POSTs
// on series titles it can never serve also waste rate-limited upstream quota).
// Sources without a declaration are scheduled for everything (future-proof).
export function supportsType(source, type) {
  if (!Array.isArray(source.contentTypes) || source.contentTypes.length === 0) return true;
  return source.contentTypes.includes(type);
}
// NOTE: mirrors the function-scoped logic inside orderSourcesForRequest —
// kept only for reference; the live copy is the one inside the function.
// (Task 144: both updated; do not let them drift again.)
const isScheduled = (source, requestType, animeOnMovies = false) =>
  (requestType !== 'movie' || !ANIME_ONLY_SOURCE_IDS.has(source.id) || animeOnMovies)
  && supportsType(source, requestType);
const waveOf = (sourceId, requestType, animeOnMovies = false) => {
  // Task 615: front-slot check FIRST (see WAVE0_FRONT_IDS) — mirrors the
  // function-scoped live copy below; do not let them drift again (Task 144).
  if (WAVE0_FRONT_IDS.has(sourceId)) return 5;
  const w1 = WAVE1_SOURCE_ORDER.indexOf(sourceId);
  if (w1 !== -1) return w1; // 0..19 — exact start order within wave 0
  if (PROMOTED_ANIME_SOURCES.has(sourceId)) return 50; // Task 144 — first-response tier
  if (ANIME_ONLY_SOURCE_IDS.has(sourceId)) {
    if (requestType === 'series') return 100;
    return animeOnMovies ? 100 : 200;
  }
  if (WAVE2_SOURCE_IDS.has(sourceId)) return 100;
  if (BACKGROUND_ONLY_SOURCE_IDS.has(sourceId)) return 200;
  return 100; // unclassified future sources: medium — get a chance, never starve wave-0
};

// Task 74 export: the idle Cache-Keeper warms sources through THIS function so
// a keeper pass populates exactly the sources resolve() would schedule for the
// same request type (same movie anime-skip, same wave priority). Pure reorder
// + filter — identical behavior to the previous function-scoped code.
// Task 144: third param includeAnimeMovies (default false = the exact Task 69
// behavior for existing callers, incl. the Cache-Keeper's 2-arg call). The
// resolver passes the TMDB verdict for movie rounds; true schedules the
// anime-only sources on a movie (animo/anikage at wave 50, the rest at 100).
export function orderSourcesForRequest(sources, requestType, includeAnimeMovies = false, productiveIds = null, recentDurations = null) {
  const mode = animeOnMoviesMode();
  const animeOnMovies = mode === 'always' || (mode === 'verdict' && includeAnimeMovies === true);
  const isScheduled = (source, type) =>
    (type !== 'movie' || !ANIME_ONLY_SOURCE_IDS.has(source.id) || animeOnMovies)
    && supportsType(source, type);
  const waveOf = (sourceId, type) => {
    // Task 615: front-slot check FIRST (see WAVE0_FRONT_IDS above) — vivarium's
    // Task-614b tail append measured never-starting on prod (index-15 wave-0
    // member queued 23s; the 6-slot semaphore drains by array position). The
    // front tier starts it on the first freed slot; array indices untouched.
    if (WAVE0_FRONT_IDS.has(sourceId)) return 5;
    const w1 = WAVE1_SOURCE_ORDER.indexOf(sourceId);
    if (w1 !== -1) return w1; // 0..19 — exact start order within wave 0
    if (PROMOTED_ANIME_SOURCES.has(sourceId)) return 50; // Task 144 — first-response tier
    if (ANIME_ONLY_SOURCE_IDS.has(sourceId)) {
      if (requestType === 'series') return 100;
      return animeOnMovies ? 100 : 200;
    }
    if (WAVE2_SOURCE_IDS.has(sourceId)) return 100;
    if (BACKGROUND_ONLY_SOURCE_IDS.has(sourceId)) return 200;
    return 100; // unclassified future sources: medium — get a chance, never starve wave-0
  };
  // Task 225 — LEARNED WAVE-0: sources that PROVED productive for this type
  // within the last 24h start in the FIRST wave (tier -1, ahead of the
  // static wave-0 list). The static tables stay the backbone (they encode
  // measured per-source latencies); the learned tier only promotes the
  // proven deliverers the static list placed in later waves (stellar,
  // anichan, watchseries-class producers on the user's actual titles).
  // Boosted sources NEVER join the wave-0 ship gate (that set is derived
  // from WAVE1_SOURCE_ORDER only) — a flapping learned source can reorder
  // slots, never delay the response. Callers without telemetry (cache-keeper
  // warm passes, unit matrices) pass no set → byte-identical legacy order.
  //
  // Task 497 — BOOSTED-FRONT CAP. Measured on prod v1.9.300 (Task 497 census
  // + AoT/Vinland merged rounds): with ~20 productive sources learned for
  // SERIES in the last 24h, the tier -1 block filled the 6 in-budget slots
  // for 20-26s — the STATIC wave-0 backbone itself queued behind it
  // (vidfast q=26.0s at static position 3, vidlink2 q=23.3s at 2, atlantic
  // q=14.6s at 5 — the exact starvation the Task-120/408 promotions exist to
  // prevent), so the flagship source missed the ship gates on cold rounds
  // even from its first-6 slot. The boost's purpose is converging proven
  // producers INTO the budget, not displacing the measured backbone: the
  // first STREAM_BOOSTED_FRONT_CAP (default 4) boosted sources keep tier -1,
  // the remainder fall back to their own static tier (100 — unchanged from
  // pre-learned behavior). With ≤4 productive sources learned the behavior
  // is BYTE-IDENTICAL to Task 225; only the >4 contention class is bounded.
  const BOOSTED_FRONT_CAP = Math.max(0, parseInt(process.env.STREAM_BOOSTED_FRONT_CAP, 10) || 4);
  let boostedFront = null;
  if (productiveIds && productiveIds.size) {
    boostedFront = new Set();
    for (const s of sources) {
      if (boostedFront.size >= BOOSTED_FRONT_CAP) break;
      if (productiveIds.has(s.id) && waveOf(s.id, requestType) >= 100) boostedFront.add(s.id);
    }
  }
  const boosted = (sourceId) => !!(boostedFront && boostedFront.has(sourceId));
  // Task 616: within-tier duration ordering (tiers ≥ 100 only — the
  // wave-0/front/promoted tiers keep their measured, pinned order). Sources
  // without a measurement sort after measured ones of their tier but keep
  // their relative array order (stable sort), so a fresh boot is byte-identical
  // to the legacy queue and the EMA cannot invent data it never observed.
  return [...sources].sort((a, b) => {
    const ta = boosted(a.id) ? -1 : waveOf(a.id, requestType);
    const tb = boosted(b.id) ? -1 : waveOf(b.id, requestType);
    if (ta !== tb) return ta - tb;
    if (recentDurations && ta >= 100) {
      const da = recentDurations.get(a.id);
      const db = recentDurations.get(b.id);
      if (da != null && db != null && da !== db) return da - db;
      if (da != null && db == null) return -1;
      if (da == null && db != null) return 1;
    }
    return 0;
  }).filter(s => isScheduled(s, requestType));
}

export class StreamResolver {
  constructor(logger, extractorRegistry, fetcher) {
    this.logger = logger;
    this.extractorRegistry = extractorRegistry;
    this.fetcher = fetcher; // used by the subtitle engine for TMDB → IMDB lookups
    // Dedupe concurrent stream requests — Stremio sends 2-3 duplicate
    // requests for the same content in parallel. Without dedup, each
    // request runs all 85 sources simultaneously (3×85=255 concurrent
    // fetches), overwhelming Render's single CPU and causing sources to
    // timeout/error. With dedup, the 2nd/3rd request waits for the 1st
    // to complete and reuses its result.
    this.inFlight = new Map();
  }

  // Task 371 — CATALOGUE METADATA CHANNEL ({metadata.*} family). The docs'
  // metadata section carries "metadata about the content being requested"
  // (title/year/genres/runtime/episode titles/dates). In the real AIOStreams
  // engine these populate from the CONSUMING addon's own catalogue (Cinemeta);
  // our resolver never fed the section on real cards, so every metadata.*
  // token except the request-derived season/episode rendered absent — the
  // live-card sweep measured 0/138. TMDB is our catalogue layer (the
  // isAnimeTitle gate already rides it), so one bounded details fetch — raced
  // with a 2.5s ceiling, cached per content, fail-open to absent — fills the
  // same fields the reference fills from its catalogue. When OUR streams are
  // consumed by AIOStreams itself, ITS engine overwrites metadata.* from
  // Cinemeta — identical semantics both directions.
  // anilistId/malId stay absent: the reference sources them from its AniList
  // integration; we carry no AniList channel (documented divergence).
  async catalogueMetadata(ctx, type, id) {
    try {
      const tmdbId = id && typeof id === 'object' ? id : null;
      const key = `${type}|${(tmdbId && (tmdbId.id + (tmdbId.season ? `:S${tmdbId.season}:E${tmdbId.episode || 1}` : ''))) || tmdbId}`;
      const cached = catalogueMetaCache.get(key);
      if (cached && Date.now() - cached.ts < CATALOGUE_META_TTL) return cached.meta;
      const { getTmdbId } = await import('./id.js');
      const tmdb = await getTmdbId(this.fetcher, ctx, id);
      const tmdbNum = Number(tmdb && tmdb.id);
      if (!Number.isFinite(tmdbNum)) return null;
      const { TMDB_PRIMARY } = await import('./site-secrets.cjs');
      const base = type === 'series'
        ? `https://api.themoviedb.org/3/tv/${tmdbNum}`
        : `https://api.themoviedb.org/3/movie/${tmdbNum}`;
      // Task 371: details + season fetches run CONCURRENTLY (the 2.5s race
      // bound covers both; a sequential chain could miss the bound on the
      // series round — sweep-measured).
      const seasonP = (type === 'series' && tmdbId?.season && tmdbId?.episode)
        ? this.fetcher.json(ctx, new URL(`${base}/season/${tmdbId.season}?api_key=${TMDB_PRIMARY}`)).catch(() => null)
        : Promise.resolve(null);
      const details = await this.fetcher.json(ctx, new URL(`${base}?api_key=${TMDB_PRIMARY}`));
      if (!details || typeof details !== 'object') return null;
      const daysSince = (iso) => {
        if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
        const d = Date.parse(iso);
        return Number.isFinite(d) ? Math.max(0, Math.floor((Date.now() - d) / 86_400_000)) : null;
      };
      const md = {
        type,
        title: type === 'series' ? details.name : details.title,
        // the docs' titles = the content's title variants; the original
        // title is the honest first variant when it differs.
        titles: [...new Set([type === 'series' ? details.name : details.title,
          details.original_title, details.original_name]
          .filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim().slice(0, 200)))].slice(0, 4) || null,
        year: Number(String((type === 'series' ? details.first_air_date : details.release_date) || '').slice(0, 4)) || null,
        genres: Array.isArray(details.genres) ? details.genres.map((g) => String(g?.name || '').slice(0, 60)).filter(Boolean).slice(0, 10) : null,
        originalLanguage: typeof details.original_language === 'string' ? details.original_language.slice(0, 8) : null,
        country: (Array.isArray(details.origin_country) && details.origin_country[0])
          || (Array.isArray(details.production_countries) && details.production_countries[0]?.iso_3166_1)
          || null,
        isAnime: Array.isArray(details.genres) && details.genres.some((g) => Number(g?.id) === 16)
          && details.original_language === 'ja',
        // season/episode keep the request-derived values (fieldsForStream
        // computes them from the imdb id) — only series extras ride here.
        season: null, episode: null,
      };
      if (type === 'series') {
        md.yearEnd = Number(String(details.last_air_date || '').slice(0, 4)) || null;
        md.episodeRuntime = (Array.isArray(details.episode_run_time) && details.episode_run_time[0]) || null;
        md.latestSeason = Number.isFinite(details.number_of_seasons) ? details.number_of_seasons : null;
        md.daysSinceFirstAired = daysSince(details.first_air_date);
        md.daysSinceLastAired = daysSince(details.last_air_date);
        md.hasNextEpisode = !!details.next_episode_to_air;
        md.daysUntilNextEpisode = details.next_episode_to_air?.air_date
          ? Math.max(0, Math.floor((Date.parse(details.next_episode_to_air.air_date) - Date.now()) / 86_400_000))
          : null;
        // episode title + absolute numbering for the requested episode —
        // the season fetch already landed (kicked concurrently above).
        if (tmdbId?.season && tmdbId?.episode) {
          md.season = tmdbId.season;
          md.episode = tmdbId.episode;
          try {
            const season = await seasonP;
            const ep = Array.isArray(season?.episodes)
              ? season.episodes.find((e) => Number(e?.episode_number) === Number(tmdbId.episode))
              : null;
            if (ep?.name) md.episodeTitles = [String(ep.name).slice(0, 200)];
            // absolute = episodes of every prior season + this episode number;
            // relativeAbsolute = TMDB's own absolute episode_number when present.
            let prior = 0;
            for (const s of (Array.isArray(details.seasons) ? details.seasons : [])) {
              if (Number(s?.season_number) > 0 && Number(s?.season_number) < Number(tmdbId.season)) {
                prior += Number(s?.episode_count) || 0;
              }
            }
            md.absoluteEpisode = prior + Number(tmdbId.episode);
            if (Number.isFinite(ep?.episode_number) && Number(ep.episode_number) !== Number(tmdbId.episode)) {
              md.relativeAbsoluteEpisode = Number(ep.episode_number);
            } else {
              md.relativeAbsoluteEpisode = md.absoluteEpisode;
            }
          } catch { /* episode extras stay absent */ }
        }
      } else {
        md.runtime = Number.isFinite(details.runtime) ? details.runtime : null;
        md.daysSinceRelease = daysSince(details.release_date);
      }
      catalogueMetaCache.set(key, { meta: md, ts: Date.now() });
      if (catalogueMetaCache.size > 500) catalogueMetaCache.clear();
      return md;
    } catch {
      return null; // fail-open — the section renders exactly as today
    }
  }

  // Task 144 — is this MOVIE anime? One TMDB /movie details call: Animation
  // genre (id 16) AND Japanese original language. Genre 16 alone would also
  // catch Western animation (Pixar/Dreamworks, original_language en) where
  // the anime scrapers 0-yield and their title searches risk wrong-content
  // matches — the ja check keeps the gate precise. Fail-closed: any error →
  // false → the Task 69 skip stands on TMDB hiccups (generic-movie latency
  // can never regress beyond this one guarded call).
  async isAnimeTitle(ctx, id) {
    try {
      const { getTmdbId } = await import('./id.js');
      const tmdb = await getTmdbId(this.fetcher, ctx, id);
      const tmdbNum = Number(tmdb && tmdb.id);
      if (!Number.isFinite(tmdbNum)) return false;
      const cached = animeMovieVerdicts.get(tmdbNum);
      if (cached && Date.now() - cached.ts < ANIME_MOVIE_VERDICT_TTL) return cached.verdict;
      const { TMDB_PRIMARY } = await import('./site-secrets.cjs');
      const details = await this.fetcher.json(ctx, new URL(
        `https://api.themoviedb.org/3/movie/${tmdbNum}?api_key=${TMDB_PRIMARY}`
      ));
      const genres = Array.isArray(details && details.genres)
        ? details.genres.map((g) => Number(g && g.id))
        : [];
      const verdict = genres.includes(16) && details.original_language === 'ja';
      if (animeMovieVerdicts.size > 1000) animeMovieVerdicts.clear();
      animeMovieVerdicts.set(tmdbNum, { verdict, ts: Date.now() });
      return verdict;
    } catch {
      return false;
    }
  }

  async resolve(ctx, sources, type, id) {
    if (sources.length === 0) {
      return { streams: [{ name: 'PhoeniX', title: '⚠️ No sources found', externalUrl: ctx.hostUrl.href }] };
    }

    // Task 245 — CONFIG-IDENTITY-SCOPED IN-FLIGHT DEDUP (the root cause of
    // "all my config versions show the same/all sources, but diagnose is
    // correct"). The key used to be type+id ONLY. Stremio fires stream
    // requests for the SAME video to EVERY installed addon AT ONCE (main
    // account + every config version), so with the old key every request
    // after the first reused the FIRST request's in-flight promise: the
    // AIO/main config's card set (CineWave etc.) was served to the
    // "PhoeniX Test" addon identity — badged "PhoeniX Test" by the app —
    // while Diagnose, pressed later when nothing was in flight, resolved
    // fresh and showed the CORRECT version set. Every sequential probe
    // suite passed; only real app concurrency collided. The key now carries
    // the CONFIG IDENTITY (ctx.configIdentity — set by the stream/debug
    // routes as sync:<sid> for store-backed installs or cfg:<hash> for
    // legacy embedded ones): identical configs still share one flight,
    // different configs NEVER share.
    const configIdentity = ctx.configIdentity || 'legacy';
    // Dedup key: config identity + type + id + season + episode (so S1E1 and
    // S2E1 don't collide)
    const dedupKey = `${configIdentity}:${type}:${id.id || id}${id.season ? `:S${id.season}:E${id.episode || 1}` : ''}`;
    const existing = this.inFlight.get(dedupKey);
    if (existing) {
      this.logger.info(`StreamResolver: dedup hit for ${dedupKey}, reusing in-flight request`);
      return existing;
    }

    const promise = this._resolveInternal(ctx, sources, type, id);
    this.inFlight.set(dedupKey, promise);
    try {
      return await promise;
    } finally {
      this.inFlight.delete(dedupKey);
    }
  }

  async _resolveInternal(ctx, sources, type, id) {
    const resolveT0 = Date.now();

    // Task 143: per-source TTL map for the HTTP cache-control decision —
    // sources whose stream URLs expire FAST (atlantic 60s payload rotation,
    // anikage 3min tokens, movielinkbd 3-5min CDN rotation) must not be served
    // from a 150s-cached JSON response: the player then holds dead URLs with
    // zero recovery chance (the reported "Atlantic shows an error" class).
    const sourceTtlMap = new Map(sources.map(s => [s.id, Number(s.ttl) || Infinity]));
    this._lastSourceTtlMap = sourceTtlMap;
    this._lastMinTtlMs = Infinity;
    // Task 245: per-resolve return values — the instance fields race when two
    // configs resolve concurrently (the stream route read _lastMinTtlMs AFTER
    // await, so a slower second resolve could stamp the first response's
    // Cache-Control). The route now uses the RETURNED values; the instance
    // stashes stay for legacy/debug readers.
    let minTtlMs = Infinity;
    let resolvePartial = false;

    // Task 637-r2: the budget const lives at the TOP of the function now —
    // the pre-race ladder below (TT→TMDB convert, sweep queue, hydration)
    // is budget-aware and reads it. Same Task 98/56 expression; nothing
    // between the old position and here consumed it (TDZ-verified).
    const CLIENT_BUDGET_MS = (() => {
      // Task 98: a configured install can set the load timeout (5-45s); it
      // OVERRIDES the env default (which governs legacy installs). The 5s
      // floor guards the wave-0 delivery contract — below that even warm
      // resolves would miss wave 0 entirely.
      const configSec = ctx.addonConfig?.maxTimeoutSec;
      if (configSec != null) return Math.max(5000, Math.min(45_000, Math.round(configSec * 1000)));
      return Math.max(5000, parseInt(process.env.STREAM_CLIENT_BUDGET_MS, 10) || 40000);
    })();

    // Task 266: fire the OFFICIAL provider subtitle search IN PARALLEL with
    // the source resolves — the same universal-layer contract the retired
    // granite+natsuki stack had (zero added latency, in-module caches), now
    // driven by the configure UI: five official APIs, the install's API keys,
    // primary/secondary language lists, dual-subtitle merge.
    // tt→numeric TMDB conversion stays (shared cached converter): Jimaku
    // searches by tmdb id and SubSource match quality benefits too.
    let subsTmdbId = typeof id === 'object' ? id.id : id;
    const subsImdbId = (typeof id === 'object' && /^tt\d+$/i.test(String(id.id || ''))) ? id.id : null;
    if (subsImdbId) {
      try {
        const { getTmdbIdFromImdbId } = await import('./tmdb.js');
        // Task 637: this await sits INSIDE the budget BEFORE the sweep queue —
        // a cold TT→TMDB conversion on a starved loop could eat seconds of a
        // short-budget round before any source ran. Bounded (fail-open — the
        // same honest imdb-id degrade the catch below provides); the
        // underlying call keeps running and fills its 24h cache for the next
        // round. Task 637-r2: the cap is ALSO budget-aware — a fixed 3s cap
        // is 60% of a 5s budget; the ladder below (queue + hydration) and the
        // hard-ship line (anchored to resolveT0) share the same window, so
        // every pre-race step now scales with the user's OWN budget (25%
        // share, 300ms floor).
        const convertRemainingMs = Math.max(0, CLIENT_BUDGET_MS - (Date.now() - resolveT0));
        const convertCapMs = Math.max(300, Math.min(STREAM_TMDB_CONVERT_CAP_MS, Math.floor(convertRemainingMs * 0.25)));
        const converted = await Promise.race([
          getTmdbIdFromImdbId(this.fetcher, ctx, { id: subsImdbId, season: id.season, episode: id.episode }),
          new Promise((resolve) => { const t = setTimeout(() => resolve(null), convertCapMs); if (typeof t.unref === 'function') t.unref(); }),
        ]);
        if (converted && converted.id) subsTmdbId = converted.id;
      } catch { /* no TMDB mapping — providers degrade to imdb-id search */ }
    }
    // Task 416c — the REAL runtime fetch, kicked off in parallel with the
    // source resolves (TMDB details are cached 24h in tmdb.js; the /find
    // mapping above was already awaited and is cached). NEVER blocks the
    // resolve: if it has not settled by the post-probe finalize, this resolve
    // ships without estimates and the next one (runtime cached) carries them
    // — fail-open, zero added latency.
    const runtimeState = { settled: false, value: null };
    if (subsTmdbId && /^\d+$/.test(String(subsTmdbId))) {
      import('./tmdb.js').then(({ getRuntimeMinutes }) => getRuntimeMinutes(this.fetcher, ctx, {
        tmdbId: { id: subsTmdbId },
        season: (typeof id === 'object' && id.season != null) ? id.season : null,
        episode: (typeof id === 'object' && id.episode != null) ? id.episode : null,
      })).then((m) => {
        runtimeState.settled = true;
        runtimeState.value = Number(m) > 0 ? Number(m) : null;
      }).catch(() => { runtimeState.settled = true; runtimeState.value = null; });
    } else {
      runtimeState.settled = true; // no numeric id — nothing to fetch, estimates stay off
    }
    // Task 617 — CONTENT YEAR, kicked in the same parallel window (same
    // fail-open law as runtimeState: if it has not settled by the finalize,
    // this resolve ships without the fill and the next one (year cached 24h)
    // carries it — zero added latency, nothing blocked). Feeds the
    // fill-only meta.year stamp in the finalize block below.
    const yearState = { settled: false, value: null };
    if (subsTmdbId && /^\d+$/.test(String(subsTmdbId))) {
      import('./tmdb.js').then(({ getContentYear }) => getContentYear(this.fetcher, ctx, {
        tmdbId: { id: subsTmdbId },
        type,
      })).then((y) => {
        yearState.settled = true;
        yearState.value = (y && /^\d{4}$/.test(String(y))) ? String(y) : null;
      }).catch(() => { yearState.settled = true; yearState.value = null; });
    } else {
      yearState.settled = true; // no numeric id — the fill stays off
    }
    const subsState = { settled: false, value: [] };
    // r19 (user): the engine ALWAYS runs — the subtitles toggle now gates
    // only the four API-key providers (keysDisabled inside subOpts), so the
    // keyless layers (granite/natsuki/subtitlecat/anonymous OpenSubtitles)
    // answer on EVERY install, toggle on or off. Source-provided tracks
    // merge regardless (they come WITH the stream, no config involved).
    const subOpts = subtitleEngineOpts(ctx, id, type, ctx.hostUrl);
    subOpts.imdbId = subsImdbId; subOpts.tmdbId = subsTmdbId;
    const providerSubsP = fetchProviderSubtitles(this.fetcher, ctx, subOpts);
    providerSubsP
      .then((v) => {
        subsState.settled = true;
        subsState.value = Array.isArray(v?.tracks) ? v.tracks : [];
        // Fire-and-forget warm: the player's first subtitle-file fetch then
        // serves from the materialization cache with zero upstream latency.
        warmTracks(this.fetcher, ctx, subsState.value, {
          storeLookup: (k) => {
            try { return require_('./configSync.cjs').getConfig(require_('./configSync.cjs').normaliseSid(k)); } catch { return null; }
          },
        });
        if (Array.isArray(v?.logs) && v.logs.length) {
          this.logger.info(`StreamResolver subs: ${v.logs[v.logs.length - 1]}`);
        }
        // Task 401: jimaku ship-stage line for /stream card rounds — the
        // ship summary above names every provider that shipped, but a
        // jimaku round with the key armed and ZERO shipped tracks must be
        // loud too (the silent-provider class the /subtitles route already
        // logs). Same shape as the route line so one grep catches both.
        const jp = v?.perProvider?.jimaku;
        const js = v?.shipByProvider?.jimaku;
        if (jp || js) {
          const shipTxt = js ? `${js.singles}singles${js.duals ? `+${js.duals}dual` : ''}` : '0 shipped';
          const msTxt = Number.isFinite(jp?.ms) ? ` ${Math.round(jp.ms)}ms` : '';
          const stateTxt = jp?.authCooldownMin ? ` cooldown=${jp.authCooldownMin}m` : jp?.error ? ` error=${String(jp.error).slice(0, 40)}` : '';
          this.logger.info(`[jimaku-ship] /stream: candidates=${Number(jp?.candidates) || 0} shipped=${shipTxt}${msTxt}${stateTxt}`);
        }
      })
      .catch(() => { subsState.settled = true; subsState.value = []; });

    const streams = [];
    let urlResults = []; // Task 98: `let` — the config layer reassigns after filtering
    let sourceErrorCount = 0;

    // Per-source timing data — exposed via /debug/stream for diagnostics.
    // Helps identify which sources are slow or failing under load.
    const sourceTimings = [];

    const SOURCE_TIMEOUT_MS = 35_000;
    // Task 56: EXACT timeout parity with the true original repo —
    // github.com/SaugatXthaa/PhoeniX (user-confirmed). The original is flat:
    // every source races the same SOURCE_TIMEOUT_MS (35s), movies and series
    // alike, with NO per-provider table and NO per-source extensions. Our
    // earlier Task 53b "little more timeout" 45s extras are REMOVED — under
    // the restored 40s global cutoff (see CLIENT_BUDGET_MS below) any cap
    // above 40s could never land in the first response anyway, and the user
    // has explicitly re-demanded EXACT original values. Env overrides are
    // kept (opt-in only, no behavior change while unset):
    //   HTTP_STREAMING_TIMEOUT_MS_<SOURCE_ID>  (per source, wins)
    //   HTTP_STREAMING_TIMEOUT_MS              (global)
    // Task 299 (user: "sources timing out … not adopting our configured
    // timeouts"): the configured Load timeout (Playback tab, max_timeout)
    // previously governed ONLY the response budget (CLIENT_BUDGET_MS) — the
    // per-source race stayed at the fixed 35s original cap, so a source that
    // needed 36-45s was killed ("source X timed out after 35000ms") even when
    // the user explicitly configured 45s of patience. Measured live on prod
    // with the user's own 45s install: the budget echoed 45000 while sources
    // were still cut at 35s (imdbplay/animo unsettled at 37.2s,
    // moviesdrivev2 dead at 34.8s with count 0). A configured budget ABOVE
    // the original 35s now raises the per-source cap to match it — queue time
    // still counts against the cap (Task 56 note below), and chains that
    // finish after the hard-ship line land in the per-source caches for the
    // next open exactly like every background-tail result ("Nothing is
    // discarded", the UI's own contract). Configured budgets BELOW 35s keep
    // the 35s floor (the response budget cuts earlier anyway; original-parity
    // semantics for Speedy/Fast/Balanced installs). Env overrides are kept
    // (opt-in only) and still WIN over the config:
    //   HTTP_STREAMING_TIMEOUT_MS_<SOURCE_ID>  (per source, wins)
    //   HTTP_STREAMING_TIMEOUT_MS              (global)
    const parseTimeoutOverride = (v) => {
      if (v == null || v === '') return null;
      const n = parseInt(v, 10);
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    const configuredSourceCeilingMs = ctx.addonConfig?.maxTimeoutSec != null
      ? Math.max(SOURCE_TIMEOUT_MS, Math.round(ctx.addonConfig.maxTimeoutSec) * 1000)
      : null;
    this._lastPerSourceTimeoutMs = configuredSourceCeilingMs ?? SOURCE_TIMEOUT_MS;
    const sourceTimeoutMs = (sourceId) => {
      const envKey = 'HTTP_STREAMING_TIMEOUT_MS_' + String(sourceId).replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').toUpperCase();
      return parseTimeoutOverride(process.env[envKey])
          ?? parseTimeoutOverride(process.env.HTTP_STREAMING_TIMEOUT_MS)
          ?? configuredSourceCeilingMs
          ?? SOURCE_TIMEOUT_MS;
    };
    // Limit concurrency to prevent CPU starvation on Render's free tier.
    // Without this, all 85+ sources fire simultaneously, causing CPU-intensive
    // sources (Cinejoy's lumen-gate-v1 crypto, ZinkMovies, etc.) to take 30s+
    // and hit the SOURCE_TIMEOUT.
    //
    // Task 438 doc-fix (measured, was stale): queue time does NOT count
    // against the per-source timeout — the withTimeout race below starts AFTER
    // the slot semaphore releases (queueTime is telemetry only, surfaced in
    // /debug/stream timings). A source queued 15s still gets its FULL
    // sourceTimeoutMs budget of execution time once the slot frees. The
    // original repo's warning ("queue time counts against the source timeout")
    // described an implementation where the timer wrapped the queued call —
    // that shape is long gone; leaving it in place misled two later timing
    // investigations into blaming the queue for in-round zeros.
    // Task 56: restored to 15 — the EXACT original value. The Task 37
    // reduction to 10 was tuned FOR the old 13s client budget (concentrate
    // CPU so more sources land in-window). With the original's 40s global
    // cutoff restored, throughput-per-window matters more than per-source
    // latency: 15 slots let all 70+ sources actually run INSIDE the request
    // instead of draining into a background tail that multi-instance Render
    // free-tier deployments never see again (memory caches are per-instance,
    // so background-cached results were frequently lost on the next refresh —
    // the real root cause of "source shows nothing until refresh 4-5").
        // Task 134: BUDGET-AWARE CONCURRENCY. Every in-flight chain burns sync
    // CPU (TLS handshakes, cheerio parsing, embed crypto) on the SAME event
    // loop the client-budget poll (250ms setInterval) lives on. Sandbox
    // evidence with a user-configured 5s budget and all 69 sources: the cut
    // fired at +29.2s (11/49 settled) — fifteen concurrent chains starved the
    // timer for ~24s, so the user's "5s" load timeout felt like 30s. When the
    // user configures a SHORT budget (≤10s), run fewer chains concurrently:
    // wave-0 deliverers start first either way, the loop stays responsive,
    // and the budget actually lands. Ops escape hatch: STREAM_MAX_CONCURRENT_SOURCES.
    // Task 225: default stays 15 — sandbox A/B measured the bump 15→24 as a
    // REGRESSION on CPU-bound hosts (2 vCPU sandbox / 0.1-CPU Render): 24-way
    // TLS+parse oversubscription slowed every chain, the ship landed at
    // 48.1s with FEWER cards (1 vs 6), and the budget poll itself starved
    // past the hard-ship line. The starved-first-round class is fixed by the
    // persistent card cache (loadBundle pre-resolve) + the learned wave-0,
    // NOT by wider concurrency. The env hatch stays for host-specific tuning.
    //
    // Task 439 (user: "Make always follow the configured timeouts" — MEASURED
    // on prod v1.9.229, 2026-11-02): 15 in-budget chains DO starve the 0.1-CPU
    // loop even at the 40-45s budgets. Prod evidence, Spider-Man tt22084616
    // cold round: /debug/stream telemetry showed only 34/76 sources settled by
    // the cut, 8 of them queued >10s just to START (cap saturated by long
    // chains), 11 of the 34 returned ZERO cards, 42 sources were still
    // outstanding at ship — and the HTTP wall landed at 50.6-76.8s against
    // 40-45s budgets. This mirrors Task 134's own sandbox finding ("fifteen
    // concurrent chains starved the timer for ~24s") which until now only
    // applied to ≤10s budgets.
    //
    // Task 616 (MEASURED, 2026-11-23): the owner's "all sources on the 1st and
    // 2nd fresh" order against the measured R1 starvation (only 17 of 80
    // sources STARTED, 7 productive, 63 queued behind the 6-slot semaphore).
    // Sandbox A/B on the same cold title (fresh process per arm, 40s budget):
    //   6-way:  wall 30.1s · 109 streams · 27 started · 21 productive
    //   10-way: wall 28.9s · 194 streams · 53 started · 35 productive
    // — near-double source coverage with MORE cards and a FASTER wall. The
    // Task-225 24-way regression measured chain-latency collapse; 10 stays
    // far below it and the Task-440 endgame quiet zone + the Task-439c tail
    // caps (now 4 while racing) protect the ship-gate timers the Task-439
    // reduction exists for. The env hatch keeps ops fallback.
    const MAX_CONCURRENT_SOURCES = Math.max(1,
      parseInt(process.env.STREAM_MAX_CONCURRENT_SOURCES, 10) || 10);

    // ─── THREE-WAVE SCHEDULING (Task 43 — data-driven, production-measured) ───
    // Task 74: the wave tables + ordering logic live at MODULE scope as the
    // exported orderSourcesForRequest() — identical tables, identical order,
    // zero behavior change. The idle Cache-Keeper imports the same function so
    // a keeper-warmed cache matches exactly what this resolve would schedule.
    //
    // Task 144: the anime-movie verdict. Only paid when the active set actually
    // carries anime-only sources AND the request is a movie AND the env hatch
    // hasn't forced a mode — one TMDB /movie details call per unknown title
    // (24h verdict cache), generic movies keep the Task 69 fast path.
    let includeAnimeMovies = false;
    if (type === 'movie' && animeOnMoviesMode() === 'verdict'
        && sources.some(s => ANIME_ONLY_SOURCE_IDS.has(s.id))) {
      includeAnimeMovies = await this.isAnimeTitle(ctx, id);
      if (includeAnimeMovies) {
        this.logger.info(`StreamResolver: ${typeof id === 'object' ? (id.id || id) : id} is an anime movie — anime-only sources scheduled (Task 144)`);
      }
    }
    // Task 225 — PERSISTENT-CACHE HYDRATION + LEARNED WAVE-0.
    // One batched Turso read loads every still-fresh EXTRACTED-CARD bundle for
    // this title. Hydrated sources are PRE-RESOLVED: they skip the scrape AND
    // the extraction (the slow half of the pipeline) and their cards ship in
    // the first response — so the FIRST open after an idle window / restart /
    // deploy behaves like the warm second round (the starved-4-cards One
    // Piece class). The fetch starts HERE (concurrent with any pre-schedule
    // work) and is awaited bounded just before the race begins.
    // Fail-open: any error → resolve continues exactly as before.
    // productiveSourceIds reads the passive telemetry Map (no I/O) — sources
    // that delivered for this type within 24h start in the first wave.
    const productive = productiveSourceIds(type);
    // run-5 hardening (residual "streamCacheStore install-identity key"): the
    // durable card cache is now SCOPED BY INSTALL IDENTITY. The key used to be
    // content-only, so any anonymous /stream request (or a hostile config)
    // could background-write card bundles that a DIFFERENT install (an account
    // session) later hydrated and served — cross-identity cache poisoning.
    // ctx.configIdentity is already the stream route's config-identity token
    // (sync:<sid> | cfg:<hash>, Task 245) — the same scoping the in-flight
    // dedupe uses. Bounded + normalized so a forged identity string can never
    // blow the row key; legacy/anon keeps its own namespace.
    const installScope = String(ctx.configIdentity || 'anon').replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 80) || 'anon';
    const contentKey = `${installScope}|${id.id || id}${id.season ? `:S${id.season}:E${id.episode || 1}` : ''}`;
    const hydrationP = ctx.config?.streamCacheDbOff
      ? Promise.resolve(null)
      : streamCacheStore.loadBundle(type, contentKey);
    hydrationP.catch(() => null); // rejection guard — the await below re-catches
    // Task 225 — WRITE-THROUGH: every source that returns non-empty EXTRACTED
    // cards persists them into the Turso tier (debounced per title, one
    // multi-row UPSERT). Fire-and-forget; errors swallowed in the store.
    const preResolved = new Map(); // sourceId → hydrated cards (skips the race)
    const dbWriteBuffer = new Map();
    let dbFlushTimer = null;
    const flushDbWrites = () => {
      if (dbFlushTimer) { clearTimeout(dbFlushTimer); dbFlushTimer = null; }
      if (!dbWriteBuffer.size) return;
      const entries = [...dbWriteBuffer.values()];
      dbWriteBuffer.clear();
      streamCacheStore.saveEntries(type, contentKey, entries);
    };
    const queueDbWrite = (sourceId, cards) => {
      if (!Array.isArray(cards) || !cards.length) return;
      // Task 225: persistence TTL = the source's declared ttl capped at 6h —
      // NOT the memory path's 15min cap. The DB tier exists for the
      // first-open-hours-later scenario (the user's actual report); a 15min
      // row expired before the next session and the round re-ran starved
      // (measured on prod: deploy reset → rows stale → 4 cards again).
      // Direct-file/HLS finals are stable for hours (Task 76: "direct file
      // URLs, ≥1h-signed tokens"); fast-token families declare SHORT source
      // ttl (anikage 3min, movielinkbd ~5min) and keep it via the min().
      // Stale-good rows from a temporarily-broken source are acceptable:
      // empties are never persisted (Task 70 lesson — never cache failures),
      // and the next non-empty resolve overwrites.
      const ttl = Math.min(sourceTtlMap.get(sourceId) || 6 * 60 * 60 * 1000, 6 * 60 * 60 * 1000);
      dbWriteBuffer.set(sourceId, { sourceId, cards, ts: Date.now(), ttl });
      if (!dbFlushTimer) {
        dbFlushTimer = setTimeout(flushDbWrites, 3000);
        if (dbFlushTimer.unref) dbFlushTimer.unref();
      }
      if (dbWriteBuffer.size >= 80) flushDbWrites();
    };
    const sortedSources = orderSourcesForRequest(sources, type, includeAnimeMovies, productive, recentSourceDurationMs);
    // Task 225 — PRE-RESOLVE: land the hydrated cards NOW (before any
    // scheduling), bounded so a stalled DB never delays the race. Sources
    // with fresh cards are excluded from the race entirely — they need no
    // concurrency slot, no scrape, no extraction.
    let preResolvedCount = 0;
    let preResolvedCards = 0;
    try {
      // Task 460: bound 2.5s → 3s. Production measured Turso-over-HTTP hydrates
      // timing out 5/5 at the old bound (libsql has NO persistent connection —
      // every query is a fresh HTTPS round trip; the boot warm() only created
      // the client until this task added its probe query), so the pre-fill was
      // silently dead on Render (hydrateHits: 0) and every post-restart open
      // re-ran the full starved burst = the owner's recurring 0-card class.
      // 3s is still a small slice of the 40s budget, the race resolves early
      // when the DB is healthy (200-400ms), and STREAM_CACHE_HYDRATE_TIMEOUT_MS
      // tunes the store's own bound independently.
      // Task 479 r4 (owner latency order — measured on live 1.9.272 after the
      // r3 keep-warm tick): hydrate hits were STILL coin-flip (prod
      // /debug/streamcache: 3/5 then 0/2, lastError 'loadBundle bound') because
      // Turso's multi-tenant latency from Render swings 200ms → 6s+; a miss
      // means the round runs unhydrated and rides the hard-ship line (32-40s
      // measured). The bound is now env-tunable (STREAM_RESOLVE_HYDRATE_WAIT_MS)
      // and the default rises 3s → 4.5s: the +1.5s worst-case pre-race cost is
      // trivial against the 25-30s it saves when the bundle lands (30-40
      // sources pre-resolved → the race settles or the scaled early-ship gate
      // fires), and every stage stays inside the Task-439 anchored budget.
      const HYDRATE_WAIT_MS = Math.max(500, parseInt(process.env.STREAM_RESOLVE_HYDRATE_WAIT_MS, 10) || 4500);
      // Task 637-r2: the hydration wait is BUDGET-AWARE — a fixed 4.5s cap
      // shared the hard-ship line (anchored to resolveT0) with the convert
      // + queue steps, and on a slow Turso window a 5-10s-budget round could
      // spend its WHOLE window in the pre-race ladder and ship 0 streams
      // with 0 timings (measured on prod 1.9.454: T=5 wall 11.2s vs the 5s
      // budget, T=10 0 timings). The wait now scales with the user's OWN
      // remaining budget (40% share, 400ms floor) — warm bundles still land
      // first (the high-value pre-step keeps the biggest share), but the
      // race below always gets real window and the wall honors the budget.
      const hydrateRemainingMs = Math.max(0, CLIENT_BUDGET_MS - (Date.now() - resolveT0));
      const hydrateWaitMs = Math.max(400, Math.min(HYDRATE_WAIT_MS, Math.floor(hydrateRemainingMs * 0.4)));
      const bundle = await Promise.race([
        hydrationP,
        new Promise(resolve => setTimeout(() => resolve(null), hydrateWaitMs)),
      ]);
      if (bundle && bundle.size) {
        for (const s of sortedSources) {
          // Task 497: ALWAYS-LIVE sources never hydrate from the DB tier —
          // their cards must come from a live resolve (see the constant above).
          if (ALWAYS_LIVE_SOURCE_IDS.has(s.id)) continue;
          const en = bundle.get(s.id);
          if (en && Array.isArray(en.cards) && en.cards.length && Date.now() - en.ts < en.ttl) {
            preResolved.set(s.id, en.cards);
          }
        }
      }
    } catch { /* fail-open */ }
    for (const [sid, cards] of preResolved) {
      urlResults.push(...cards);
      // Same fire-and-forget gate kicks the live path does at push time —
      // the restart wiped the verdict caches, so the gated families re-probe
      // here (verdicts consulted at card-build; probes settle during it).
      for (const r of cards) {
        if (r?.url) {
          const effHost = streamGate.gateHostOf(r.url.href);
          if (effHost && streamGate.isGatedHost(effHost)) streamGate.kick(r.url.href);
          seekGate.kick(r.url.href);
        }
      }
      sourceTimings.push({ id: sid, status: 'ok', count: cards.length, delivered: cards.length, durationMs: 0, queueMs: 0, cached: 'db' });
      recordSourceOutcome(sid, type, 'ok', cards.length, 0);
      preResolvedCount++;
      preResolvedCards += cards.length;
    }
    if (preResolvedCount) {
      this.logger.info(`StreamResolver: pre-resolved ${preResolvedCount} source(s) / ${preResolvedCards} cards from the persistent cache for ${contentKey}`);
    }
    const scheduledSources = sortedSources.filter(s => !preResolved.has(s.id));
    // Task 321 (security audit run-1, confirmed-high stream-sweeps-concurrent-
    // resolves-unbounded): the start-rate tiers on /stream + /debug/stream bound
    // request STARTS, never in-flight sweeps — a caller rotating distinct ids
    // stacks N concurrent full sweeps (N×15 chains, ~40s each) and the repo's
    // own Task 134/225 measurements prove event-loop starvation at 15-24
    // concurrent chains on the 0.1-CPU host. Fix: a PROCESS-WIDE full-sweep
    // semaphore. Placement is deliberate:
    //   • AFTER the hydration block and only when scheduledSources.length > 0 —
    //     warm/hydrated re-opens (every source served from the persistent card
    //     cache) never queue, so legit playback is untouched (verifier contract).
    //   • WAIT bounded (STREAM_RESOLVE_WAIT_MS, default 10s — a legit cold open
    //     already takes 20-45s, so ≤10s queueing is invisible to players), then
    //     a 429-shaped error the stream routes translate to Retry-After.
    //   • RELEASED when every scheduled chain settles (the settledCount ==
    //     scheduledSources.length check inside the per-chain finally below) and
    //     by a hard safety timer so a wedged chain can never leak the slot.
    //   • Single-wake queue shape copied from the proven handleSource semaphore
    //     (Task 177 lesson: never re-wait in a loop alongside quiet() polling).
    // Task 439b: SHIP-TIME SWEEP-SLOT RELEASE. The slot used to be held until
    // EVERY scheduled chain settled — i.e. the whole background tail (up to
    // per-source 45s chains at cap 6 draining ~70 sources for minutes) kept
    // both slots busy. MEASURED on prod v1.9.230: Spider-Man cold round
    // shipped 9 cards at 45.2s (the fix working), then the IMMEDIATE warm
    // refresh queued 10s and answered HTTP 429 — the user's documented
    // "refresh to converge" pattern was locked out for the entire tail
    // window. The slot's job is bounding concurrent IN-BUDGET races (Task
    // 321: stacked full sweeps); the tail is already bounded separately
    // (BACKGROUND_MAX_CONCURRENT, min(8, MAX_CONCURRENT_SOURCES) after the
    // Task 439 cap change, playback-gated). Release the slot the moment the
    // race ships: a refresh during a tail then acquires instantly and answers
    // from the per-source caches the tail JUST filled — exactly the
    // convergence UX — while two truly concurrent races still queue.
    // Task 637: the budget const moved UP here from its old spot below — the
    // acquisition block above now consumes it for the queue bound. Same
    // expression, same scope, zero behavior change (it was pure ctx/env math;
    // nothing between the old and new positions read it).
    // Task 637-r2: the const lives at the very TOP of _resolveInternal now
    // (the TT→TMDB convert bound above the acquisition reads it too).
    let sweepSlotOpen = false;
    let sweepChecker = null;
    let sweepDashLease = null;   // Task 637: set only when running as a shared dash
    let sweepDashMode = false;   // Task 637: this resolve's own dash flag (cap selector)
    if (scheduledSources.length > 0) {
      // Task 637: BUDGET-BOUNDED QUEUE. resolveT0 predates this wait, so the
      // old unbounded-10s shape could spend a 15s user's ENTIRE window in the
      // queue (measured: 0 streams shipped while 2 fast sources had already
      // produced 4 cards). The wait is capped by the user's own remaining
      // budget share (2s polite floor), so the race below always gets real
      // work window.
      const budgetRemainingMs = Math.max(0, CLIENT_BUDGET_MS - (Date.now() - resolveT0));
      const queueCapMs = Math.max(2000, Math.min(SWEEP_WAIT_MS, Math.floor(budgetRemainingMs * SWEEP_QUEUE_BUDGET_SHARE)));
      const slotOutcome = await acquireSweepSlot(queueCapMs);
      if (slotOutcome === 'expired') {
        // Task 637: SHARED DASH instead of an HTTP 429 — the user keeps an
        // answer path (hydration + wave-0 fast lanes) at a small bounded
        // chain cap. The 429 survives only when dashes are saturated too.
        if (sweepDashCount >= SWEEP_DASH_MAX) {
          const err = new Error('stream resolve concurrency limit reached — retry shortly');
          err.statusCode = 429;
          err.retryAfter = Math.max(1, Math.ceil(SWEEP_WAIT_MS / 1000));
          throw err;
        }
        sweepDashMode = true;
        sweepDashLease = sweepDashAcquire();
        this.logger.info(`StreamResolver: sweep queue expired after ${queueCapMs}ms (budget ${CLIENT_BUDGET_MS}ms, remaining ${budgetRemainingMs}ms) — shared dash cap ${SWEEP_DASH_CAP} (dashes ${sweepDashCount}/${SWEEP_DASH_MAX}, sweeps ${sweepActive}/${SWEEP_MAX})`);
      } else {
      // Safety release: the longest legitimate hold is budget (40s) + per-source
      // timeout tail (35s) + queue slack; 3× that can only mean a wedged chain.
      sweepArmSafetyRelease();
      sweepChecker = sweepBindReleaseTo(() => {
        // Task 439b: once the slot is freed at ship (below), later tail settles
        // must NEVER release again — sweepReleaseSlot() is guarded at 0 but a
        // second concurrent sweep's slot could be stolen. The flag flips BEFORE
        // the explicit ship-time release, and the checker returns false from
        // then on (it just lingers until sweepUnbind or the safety clear).
        if (sweepSlotOpen) return false;
        if (settledCount >= scheduledSources.length) { sweepSlotOpen = true; return true; }
        return false;
      });
      }
    }
    const skippedCount = sources.length - sortedSources.length;
    if (skippedCount > 0) {
      let animeSkipped = 0;
      if (type === 'movie') {
        const mode = animeOnMoviesMode();
        const included = mode === 'always' || (mode === 'verdict' && includeAnimeMovies === true);
        animeSkipped = included ? 0 : sources.filter(s => ANIME_ONLY_SOURCE_IDS.has(s.id)).length;
      }
      this.logger.info(`StreamResolver: skipped ${skippedCount} source(s) not applicable for ${type} request (${animeSkipped} anime-only, ${skippedCount - animeSkipped} type-mismatch)`);
    }

    let activeCount = 0;
    const waitQueue = [];

    // ─── Task 54: PLAYBACK PRIORITY for the background tail ───
    // When the client budget expires, sources that missed it keep resolving
    // in the background and cache for the next request. On the 0.1-CPU Render
    // instance that tail previously ran at the SAME concurrency as the
    // in-budget race (10 chains) and monopolized the event loop for
    // minutes-class chains — the player's /proxy playlist/segment requests
    // then queued behind scraping and EVERY source appeared "stuck on the
    // loading screen" (Task 54 production proof: /proxy 0 bytes in 20s during
    // churn vs 200 + 653KB in 1.08s once idle). Fix, two parts:
    //   1. After the budget, background starts wait for a QUIET playback gate
    //      (no in-flight /proxy or /range-proxy request) before beginning new
    //      upstream work — bounded so long playback sessions still let the
    //      tail progress at reduced concurrency instead of starving forever.
    //   2. The effective concurrency cap drops once the budget expires —
    //      in-flight sources finish naturally (no cancellation), only NEW
    //      starts are held back.
    // In-budget (client-facing) resolves are NEVER gated.
    let budgetExpired = false;
    // Task 69: default 2 → 4. The tail is what fills the per-source caches
    // between refreshes; at 2 concurrent a 25-source tail needed 3-4 minutes,
    // so refreshes kept surfacing partially-warm sets ("need 4-5 refreshes")
    // and a tail still draining from the PREVIOUS title starved the next
    // title's resolve. The Task 54 playback gate is untouched — starts still
    // yield to /proxy + /range-proxy traffic — so playback stays protected.
    // Task 391 (user: "only 3 sources cinewave, 4khdhub, 2peckle is
    // returning streams for obsession movie" — MEASURED on prod: a cold
    // round physically fits only the wave-0 deliverers inside a 45s budget
    // (the full registry needs 60-90s of scrape work on 0.1 CPU), and the
    // 4-way tail drained the ~50-source remainder in minutes-class — the
    // user's refresh 15-30s later saw nothing new. Default 4 → 8 doubles
    // the convergence rate so refresh 2 actually shows the broad set; the
    // playback gate still serializes tail starts during active playback,
    // and in-flight source work is shared (Source.handle inflightHandles),
    // so a foreground resolve arriving mid-tail piggybacks instead of
    // re-scraping. STREAM_BACKGROUND_MAX_CONCURRENT still wins as an
    // explicit ops override.)
    const BACKGROUND_MAX_CONCURRENT = Math.max(1, parseInt(process.env.STREAM_BACKGROUND_MAX_CONCURRENT, 10) || 8);
    const BACKGROUND_PLAYBACK_MAX_WAIT_MS = Math.max(10000, parseInt(process.env.STREAM_BACKGROUND_PLAYBACK_MAX_WAIT_MS, 10) || 45000);
    // Task 657 — THE TAIL COMPLETION LAW (owner: "Again same issues more than 5
    // refreshes it shows instantly only 2 streams. Fix it properly" + screen
    // recording 2026-12-04: Running Man S17E820 "21 OF 21" collapses to "2 OF 2"
    // on every refresh). MEASURED chain: a foreground round is budget-cut with
    // only the wave-0 deliverers shipped (the Task-391 constant), the rest
    // drains into the background tail — but the tail's chains run under the
    // SAME per-source scrape timeout as the race, and on the 0.1-CPU tier with
    // the monitor sweep + keeper grinding the same loop, scrapes measure
    // 20-35s+ (prod /debug/stream: vidlink2 26.9s, vidsrcsbs 20.4s, 4-5
    // verdicts in a 30s window, most chains "remaining") — the tail's chains
    // die AT the 35-45s scrape timeout BEFORE extraction ever runs, nothing is
    // persisted (Task-70: empties/failures are never cached), the durable tier
    // never grows, and every later round hydrates the same 2-card bundle =
    // the refresh loop is pinned at the R1 snapshot forever. LOCAL PROOF the
    // machinery is otherwise sound: identical code on a fast box (sweeps off)
    // R1 2 cards → tail completes → R2 29 cards (hydration-driven). FIX: a
    // tail-started chain (budgetExpired) gets a LONGER scrape wall —
    // min(STREAM_TAIL_SOURCE_TIMEOUT_MS default 90s, max(perSrc×2, perSrc+30s))
    // — bounded by the SWEEP_SAFETY_MS release (180s) and the per-source
    // in-flight dedupe (concurrent rounds piggyback instead of re-scraping);
    // in-budget race timeouts are BYTE-UNCHANGED (the Task-439 0.1-CPU law
    // stands — the race keeps its 35-45s walls), and extraction already runs
    // outside the scrape timeout with its own internal deadlines.
    const TAIL_SOURCE_TIMEOUT_MAX_MS = Math.max(30000, parseInt(process.env.STREAM_TAIL_SOURCE_TIMEOUT_MS, 10) || 90000);
    // Task 439c (MEASURED on prod v1.9.231): contended rounds — a race + a
    // draining tail from the PREVIOUS round on the same 0.1-CPU loop — fired
    // the ship gates 4-7s past their line (Spider-Man: R2 47.3s, R3 46.1s
    // against the user's 45s config; fresh-boot R1 44.4s). The dominant
    // contention is the TAIL grinding beside the race. While ANY race holds a
    // sweep slot, tails drop to 3 chains (env hatch
    // STREAM_TAIL_CAP_WHILE_RACING); idle tails keep the full convergence cap.
    // The playback gate is untouched — this only spaces upstream work on the
    // same loop the ship-gate timers live on.
    // Task 440 ENDGAME QUIET ZONE (MEASURED on prod v1.9.232): even at 3
    // chains the draining tail beside a race starved the ship-gate timers by
    // a measured 7.4s (Spider-Man warm re-probe: totalMs 44392 vs the 37000
    // line). The last seconds before a race's hard-ship line are where that
    // lateness is manufactured, so the racing resolve now latches itself into
    // a module-level endgame counter (racesInEndgame) for its final
    // TAIL_ENDGAME_QUIET_MS (default 8s) before the line — and every DRAINING
    // tail drops to TAIL_CAP_ENDGAME chains (default 1) while any race is
    // latched. In-flight chains are never cancelled (node cannot cancel
    // promises); only NEW tail starts are held back, and the moment the race
    // ships (or all-settles) the counter drops and the tail resumes its full
    // cap. Pre-ship in-budget chains are untouched (cap 10 since Task 616).
        // Task 616 re-aim: with the race cap at 10 the draining tail beside a
        // race keeps a proportional share (was 3 of 6). The endgame quiet zone
        // below is untouched — the ship-gate lateness class stays protected.
    const TAIL_CAP_WHILE_RACING = Math.max(1, parseInt(process.env.STREAM_TAIL_CAP_WHILE_RACING, 10) || 4);
    const TAIL_CAP_ENDGAME = Math.max(1, parseInt(process.env.STREAM_TAIL_CAP_ENDGAME, 10) || 1);
    const TAIL_ENDGAME_QUIET_MS = Math.max(0, parseInt(process.env.STREAM_TAIL_ENDGAME_QUIET_MS, 10) || 8000);
    const effectiveCap = () => (budgetExpired
      ? Math.min(racesInEndgame > 0 ? TAIL_CAP_ENDGAME : ((sweepActive > 0 || sweepDashCount > 0) ? TAIL_CAP_WHILE_RACING : BACKGROUND_MAX_CONCURRENT), MAX_CONCURRENT_SOURCES)
      // Task 637: in-budget cap now shares the CPU envelope across rounds —
      // a shared dash runs small (SWEEP_DASH_CAP); when ≥2 full sweeps hold
      // slots (self + ≥1 other) each runs SWEEP_SHARE_CAP so the PAIR runs ≈
      // one solo sweep's load and the ship-gate settle events land on time;
      // a solo slot-holder keeps the full MAX_CONCURRENT_SOURCES law.
      : (sweepDashMode
        ? Math.min(SWEEP_DASH_CAP, MAX_CONCURRENT_SOURCES)
        : (sweepActive > 1 ? Math.min(SWEEP_SHARE_CAP, MAX_CONCURRENT_SOURCES) : MAX_CONCURRENT_SOURCES)));

    const withTimeout = (promise, ms, sourceId) => {
      let timer;
      const timeout = new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`source ${sourceId} timed out after ${ms}ms`)), ms);
      });
      return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
    };

    const handleSource = async (source) => {
      // Concurrency gate: wait if too many sources are already running.
      // Task 177 REGRESSION FIX (post-budget burst) — and a lesson about the
      // first attempt of this fix: the cap must be re-checked after waits, but
      // NEVER in a loop that also re-waits on playbackGate.quiet(): quiet()
      // resolves IMMEDIATELY when playback is already settled (first poll
      // check, no sleep), so `loop { quiet(); continue; }` with a free slot
      // and quiet playback spun an infinite microtask ping-pong that starved
      // the event loop and wedged the whole instance (prod outage, measured:
      // /health >15s timeouts until rollback of the pattern).
      //
      // Correct shape (this code): a proper semaphore. The ONLY wake source is
      // a real completion (macrotask → no spin possible), and the bounded
      // playback-quiet wait happens ONCE while HOLDING the reserved slot, so
      // the cap bounds wake→run transitions and the Task 54 burst is
      // structurally impossible:
      //   1. acquireSlot(): re-checks effectiveCap() after every wake; when
      //      the slot is free it is RESERVED (activeCount++) before returning.
      //   2. post-budget sources then wait out active playback (bounded by
      //      BACKGROUND_PLAYBACK_MAX_WAIT_MS) while holding that reservation —
      //      the Task 54 ordering (slot → yield CPU to playback → first
      //      fetch) is preserved, and extra woken waiters cannot slip past
      //      the cap because every slot is reserved exactly once.
      const queueStart = Date.now();
      for (;;) {
        if (activeCount < effectiveCap()) { activeCount++; break; }
        await new Promise(resolve => waitQueue.push(resolve));
        // re-check after the wake (the wake is a real completion's release)
      }
      if (budgetExpired) {
        // Task 54: post-budget starts yield the CPU to active playback before
        // their first upstream fetch. Bounded; holding the reservation.
        await playbackGate.quiet(BACKGROUND_PLAYBACK_MAX_WAIT_MS);
      }
      const queueTime = Date.now() - queueStart;
      // Task 637-r2: DELIVERED vs SCRAPE count — the raw scrape count lied to
      // the debug telemetry (measured on prod 1.9.455, GoT S1E1 + Frieren S1E1
      // 15s rounds: "productive 1" while the card died in the extractor stage
      // and the round shipped 0 streams — the user reads a false positive).
      // count stays the scrape count (suite pins + history), delivered rides
      // beside it: cards that actually reached urlResults after extraction.
      let deliveredCount = 0;

      const start = Date.now();
      let status = 'ok';
      let resultCount = 0;
      try {
        // Task 657 — the scrape wall: in-budget chains keep the EXACT race
        // timeout; tail-started chains (budgetExpired) run under the extended
        // completion wall (see the TAIL_SOURCE_TIMEOUT_MAX_MS block above).
        const perSrcTimeoutMs = sourceTimeoutMs(source.id, type);
        const effTimeoutMs = budgetExpired
          ? tailScrapeTimeoutMs(perSrcTimeoutMs, TAIL_SOURCE_TIMEOUT_MAX_MS)
          : perSrcTimeoutMs;
        const sourceResults = await withTimeout(source.handle(ctx, type, id), effTimeoutMs, source.id);
        resultCount = sourceResults.length;
        this.logger.info(`Source ${source.id} returned ${sourceResults.length} results`);
        const sourceUrlResults = await Promise.all(
          sourceResults.map(({ url, meta, requestHeaders }) =>
            this.extractorRegistry.handle(ctx, url, { sourceLabel: source.label, sourceId: source.id, priority: source.priority, ...(requestHeaders && { requestHeaders }), ...meta }, true)
              .catch(e => {
                const msg = e?.message || e?.constructor?.name || String(e);
                this.logger.warn(`Extractor for ${source.id} ${url.href} error: ${msg}`);
                return [];
              })
          )
        );
        const flatResults = sourceUrlResults.flat();
        deliveredCount = flatResults.length;
        urlResults.push(...flatResults);
        // Task 225: persist the extracted cards for the NEXT instance lifetime
        // (cross-restart warm rounds — hydrated sources skip scrape+extract).
        // Task 497: ALWAYS-LIVE sources never persist here either — the
        // hydration reader skips them, so rows would be unread churn.
        if (status === 'ok' && !ALWAYS_LIVE_SOURCE_IDS.has(source.id)) queueDbWrite(source.id, flatResults);
        // Task 489: Antarctica self-grown index — record pixeldrain direct-file
        // finals (file id + name hints + this request's identity) so the
        // Antarctica source can serve them as instant direct-file cards later.
        // Fire-and-forget + internally debounced; zero card bytes change.
        try { antarcticaIndex.capture(type, id.id || id, id.season, id.episode, flatResults, source.id); } catch { /* fail-open */ }
        // Task 42: fire-and-forget liveness probes for gated hosts
        // (pixeldrain files that are zips/decoys, vimeos.* 403-HTML fronts,
        // peakstorm/vidbolt dead-tree playlists, nexabloom/nhdapi html pages).
        // Probes run while OTHER sources are still resolving, so verdicts are
        // usually cached by the time the card-build loop consults them.
        // gateHostOf unwraps /proxy|/range-proxy cards to their INNER host.
        for (const r of flatResults) {
          if (r?.url) {
            const effHost = streamGate.gateHostOf(r.url.href);
            if (effHost && streamGate.isGatedHost(effHost)) streamGate.kick(r.url.href);
            // Task 96: same fire-and-forget pattern for google-family seek
            // probes — kick() ignores non-google targets itself.
            seekGate.kick(r.url.href);
          }
        }
      } catch (error) {
        status = error?.message?.includes('timed out') ? 'timeout' : 'error';
        sourceErrorCount++;
        const msg = error?.message || error?.constructor?.name || String(error);
        this.logger.warn(`Source ${source.id} error: ${msg}`);
      } finally {
        const duration = Date.now() - start;
        sourceTimings.push({
          id: source.id,
          status,
          count: resultCount,
          delivered: deliveredCount,
          durationMs: duration,
          queueMs: queueTime,
        });
        // Task 616: feed the rolling duration EMA (queue-ordering signal —
        // every completion, cached or live, is a real latency observation).
        noteSourceDuration(source.id, duration);
        // Task 90: passive telemetry for /status — captures late-settling
        // background sources too (unlike the _lastSourceTimings stash, which
        // is only read after the client response ships).
        recordSourceOutcome(source.id, type, status, resultCount, duration);
        activeCount--;
        // Start next waiting source if any
        const next = waitQueue.shift();
        if (next) next();
      }
    };

    // CLIENT BUDGET — respond to the HTTP request as soon as this budget
    // expires, even while sources are still resolving. Production evidence
    // (Render 0.1-CPU, /debug/source isolation runs vs 70-source concurrent
    // runs, Sep 2026): stellarrip 5 cards isolated vs 0 concurrent, hindmoviez
    // 4 vs 0, moviesdrivev2 3 vs 0-3 — and total resolve wall time 33s+,
    // which is BEYOND Stremio's client patience (~20s). Cold requests were
    // timing out client-side and the user saw ZERO streams even when sources
    // could deliver. Fix: return partial results at the budget; sources that
    // are still running keep going in the BACKGROUND and their results land
    // in the per-source caches (Source.handle, 5min TTL), so the NEXT request
    // for the same id returns a much fuller set well within the budget.
    // Task 56: CLIENT BUDGET = the ORIGINAL repo's GLOBAL_TIMEOUT_MS (40s),
    // verbatim. The user has repeatedly demanded exact global-timeout parity
    // with github.com/SaugatXthaa/PhoeniX, whose resolve ends with:
    //   await Promise.race([Promise.all(sources), timeout(GLOBAL_TIMEOUT_MS=40s)])
    // — i.e. the HTTP response WAITS for every source (each capped at 35s)
    // and only cuts at 40s. Our 13s partial+background-continuation contract
    // assumed the background tail would cache results for the next refresh,
    // but on Render free tier the service routinely runs MORE THAN ONE
    // instance with per-instance memory caches — the next refresh hits a
    // DIFFERENT instance, the cached tail is invisible, and slow sources
    // (hdhub4u 35s+, 4khdhub under contention) appeared as "stuck on loading
    // / zero streams" no matter how many times the user refreshed. Waiting
    // for sources inside the request (like the original) is the only
    // multi-instance-correct architecture. The background tail is KEPT (it
    // is strictly better than the original's hard cut for sources exceeding
    // 40s) and the Task 54 playback-priority gate stays armed for it.
    // Task 637: the CLIENT_BUDGET_MS declaration itself moved up next to the
    // acquisition block (which now consumes it for the queue bound) — the
    // Task 98/56 semantics below are unchanged and live with the moved const.

    // Track how many sources have fully settled (scrape + extractor stage).
    let settledCount = 0;
    // Task 171: the settle-event budget cut. The 250ms poll below is a TIMER
    // — under merged contention (15 chains grinding TLS+cheerio on 0.1 CPU)
    // libuv batches timer callbacks behind I/O and the cut fired up to
    // +12-16s PAST the configured budget (prod: 45s config → 57.2s response,
    // 40s config → 55.9s response), which reads to the player as a total
    // timeout — the user's "movies/series time out, anime fine" (anime
    // settles <6s, far from the starved window). Each source's finally runs
    // as a promise job interleaved with that same I/O, so checking the
    // budget HERE fires the cut an order of magnitude closer to the wire.
    // raceFinish/raceSettled are assigned by the race promise below (null
    // until then — a settle landing before the executor runs is a no-op; the
    // poll still covers it).
    let raceFinish = null;
    let raceSettled = false;
    const raceT0 = Date.now();
    const allSourcePromises = scheduledSources.map(s =>
      // Task 177: .catch(() => {}) hardening — handleSource covers its body in
      // try/catch today, but any future throw in the pre-try prologue or in
      // this finally block would be a process-killing unhandled rejection
      // (Node ≥15 default). The finally side-effects below are
      // rejection-independent (settledCount/wave0 bookkeeping must still run).
      handleSource(s).catch(() => {}).finally(() => {
        settledCount++;
        sweepOnChainSettled(); // Task 321: settle hook releases the sweep slot when the LAST chain lands
        if (wave0Ids.has(s.id)) wave0Settled++; // Task 70: gate early ship on wave-0 completion
        evaluateShipGates(); // Task 300: EVERY gate is settle-driven now — hard-ship alone was (171b's original scope)
      })
    );

    // Task 69: EARLY SHIP. The response used to wait the FULL client budget
    // (40s) whenever even 1-3 stragglers were still resolving — production
    // measured 40.3s, 42.8s, 43.8s, 45.4s per round, every round, because
    // slow chains (uhdmovies 36s timeout class) held the resolve to the wire
    // while the user stared at a loading screen. New contract: after
    // STREAM_EARLY_SHIP_AFTER_MS (20s), if only ≤ STREAM_EARLY_SHIP_MAX_REMAINING
    // sources are still outstanding, ship what we have NOW; the stragglers
    // keep resolving in the background (existing machinery) and land in the
    // per-source caches for the next refresh. The 40s budget stays as the
    // absolute cap (original-parity), and warm resolves still return the
    // instant everything settles. Net effect: rounds drop from 40-45s to
    // ~20-25s and the full set converges in 1-2 fast refreshes instead of
    // 4-5 slow ones.
    //
    // Task 70 HARD GATE — production regression this trimmed: cold-title
    // responses shipped at ~20s while wave-0 sources (4khdhub 17s, uhdmovies
    // multi-hop, cinewave 25s — the 30+-stream base AND the 4K group) were
    // still mid-scrape, and their background continuations then failed under
    // tail contention (greenmotors 12s timeouts, upstream flake) → the new
    // failure/empty caches locked them out of the NEXT refreshes too. User
    // verdict: "you broke 4khdhub, desiflix, 2peckle — not returning any 4K".
    // Invariant restored: the response NEVER ships while a wave-0 source is
    // still resolving. Wave-0 = the measured deliverers (30+ stream base,
    // 4K-capable group, Task 53/59 user-named sources). Early ship now only
    // trims a SMALL, ALREADY-MEDIUM-class tail; on cold titles where wave-1/2
    // outstanding >10 the 40s budget governs exactly like the original repo
    // (which waits the full 40s every time — its responses are complete by
    // construction). Warm resolves still return the instant everything
    // settles.
    const EARLY_SHIP_AFTER_MS = Math.max(0, parseInt(process.env.STREAM_EARLY_SHIP_AFTER_MS, 10) || 20000);
    const EARLY_SHIP_MAX_REMAINING_BASE = Math.max(0, parseInt(process.env.STREAM_EARLY_SHIP_MAX_REMAINING, 10) || 10);
    // Task 479 (owner: "do an optimization for speeds and performance, latency
    // and everything that matters" — measured on live 1.9.269 + 1.9.270, not
    // guessed): the flat ≤10 threshold is inert on the modern 79-source
    // registry. /debug/stream telemetry across a full audit day: 43 sources
    // scheduled for a movie, 15-20 outstanding at the 20s gate EVERY round —
    // even with 32/43 pre-resolved from the durable cache (11 scheduled, still
    // >10) — so the early ship NEVER fired and every warm re-open rode to the
    // 30s late-window / 28s hard-ship line anyway (measured 35.7-45.9s warm).
    // The threshold scales with the scheduled set: max(10, ceil(35% of
    // scheduled)) — 15 at today's 43-source movie field, floor 10 for small
    // configs, env override still wins outright. The Task-70 wave-0 hard gate
    // above is UNCHANGED (a wave-0 deliverer still blocks any early ship), the
    // 20s floor is unchanged, the Task-391 late-window +1s/s widening rides
    // on top of this value exactly as before, and partial responses stay
    // no-store (Task 69) so the tail still converges for the next open.
    // Safety evidence: Task 391 has shipped rounds with 15-25 outstanding via
    // its widening for weeks (measured 'widenedMaxRemaining' log lines), and
    // the audited worst case (desiflix-class) bought only ~4 cards for the
    // extra 14-16s of stare time.
    const EARLY_SHIP_MAX_REMAINING = Math.max(EARLY_SHIP_MAX_REMAINING_BASE,
      Math.ceil(scheduledSources.length * 0.35));
    // Task 171: LATE early-ship. Production timing evidence (Oct 2026): on
    // cold contended titles the wave-0 members (cinewave 40.5s, uhdmovies
    // 35-38.5s, cinejoyaio 35.1s — all count=0 AT THE CUT, their cards only
    // ever landing via the background tail) keep the Task 70 gate holding
    // the response from 20s to the budget — where the budget cut ships
    // WITHOUT them anyway. Holding buys nothing on those titles; it only
    // makes the user stare 10-20s longer (or blow past the player's
    // patience entirely → zero streams rendered). After
    // STREAM_EARLY_SHIP_LATE_MS (30s) the gate stops binding: ship once
    // ≤ EARLY_SHIP_MAX_REMAINING sources remain, wave-0 or not — identical
    // tail/caching machinery to the budget cut, just without the extra
    // wait. Warm resolves (allSettled fast path) and titles where wave-0
    // finishes before 30s are untouched; STREAM_EARLY_SHIP_LATE_MS=0
    // restores the strict gate.
    const EARLY_SHIP_LATE_MS = Math.max(0, parseInt(process.env.STREAM_EARLY_SHIP_LATE_MS, 10) || 30000);
    // Task 171b: HARD SHIP — the last-resort guarantee that the response
    // honors the player's budget. Production evidence (Se7en cold, 40s
    // budget): with ~25 sources still outstanding at 30s, the ≤10 guards
    // blocked both early ships, sync HTML parsing (streamxtv/framextv
    // 85-card pages) starved the 250ms poll, no source settled between
    // 40-61s (second-wave chains all inside their 35s timeouts) — the cut
    // fired at 61.4s and the player rendered nothing. After
    // CLIENT_BUDGET_MS - STREAM_HARD_SHIP_RESERVE_MS (default 5s) the
    // response ships NO MATTER how many sources are outstanding; the
    // reserve absorbs the post-cut card build and moderate timer lag. The
    // tail/caching machinery converges the full set for the next open.
    // Task 390 (user, img_5312/5313: "our addon is timing out ... configured
    // timeout is not working for addon" — MEASURED, not guessed): the FLAT
    // 5s reserve silently DISABLED the hard-ship guarantee for the UI's own
    // short Load-timeout options. Prod evidence (v1.9.186): a 5s budget has
    // HARD_SHIP_MS = max(0, 5000-5000) = 0 → the `HARD_SHIP_MS > 0` guard
    // never fires, so the ONLY remaining cut is the raw-budget gate, which
    // under 0.1-CPU contention (the background tail of the PREVIOUS request
    // still grinding) fired at +8.7s — the warm re-request measured 13.7s
    // against a configured 5s. The user reads exactly that as "the timeout
    // setting does nothing". FIX: the reserve SCALES with the budget
    // (min(5000, ceil(budget/3)), floor 1200ms so the hard-ship line is
    // always armed) — 5s → cut at 3.3s, 10s → 6.7s, 15s+ → budget-5s
    // (byte-identical to the Task 171b contract for every budget ≥15s,
    // where the flat reserve already fit). The post-cut windows are already
    // budget-derived (subsWait = budget-1200-elapsed), so they shrink
    // proportionally instead of eating a reserve that no longer exists.
    // An explicitly set STREAM_HARD_SHIP_RESERVE_MS still wins as an
    // absolute (ops escape hatch unchanged).
    const budgetAwareReserveMs = Math.min(5000, Math.max(1200, Math.ceil(CLIENT_BUDGET_MS / 3)));
    // Task 439c: MEASURED gate-fire lateness on prod — the hard-ship check runs
    // on a loop shared with 6 racing chains (plus a tail): settle events and
    // the 250ms poll fire 1-4s late on a fresh boot (one-time extractor module
    // compile), 4-7s late under race+tail contention — so the old 5s reserve
    // left the response landing 44-47s against 40-45s budgets (R2 47.3s, R3
    // 46.1s vs the user's 45s). Every budget ≤15s keeps the exact Task
    // 391/390 contract (max() picks budgetAwareReserveMs there — math:
    // 5s→3333, 10s→6666, 15s→10000 unchanged). An explicit
    // STREAM_HARD_SHIP_RESERVE_MS still wins as the absolute ops hatch.
    // Task 440 (MEASURED on prod v1.9.232, back-to-back refreshes): the 8s
    // floor is still 1-2s short under PEAK contention — Spider-Man warm
    // re-probe: /debug/stream totalMs 44392 against the 37000 line = 7.4s
    // gate lateness (6 race chains + a draining 3-chain tail on the 0.1-CPU
    // loop), +1.4s pre/post = wall 45.8s against the user's 45s config; the
    // fresh cold control fired the line dead-on (37004ms, wall 38.7s) — the
    // physics is gate-fire lateness, not gate math. The floor deepens to
    // min(12000, budget/3): measured worst-case line + 7.4s lateness + 1.5s
    // overhead fits INSIDE the budget with margin at every large budget
    // (45s → line 33s → worst wall ≈41.9s; 40s → 28s → ≈36.9s; 30s → 20s →
    // ≈28.9s), and the Task 440 endgame tail quiet zone (below) attacks the
    // lateness itself.
    // Task 620 (owner: "our addon is timing out again and again, i have set the
    // timeout to 45 seconds. I tried for the uprising 2026 movie its timing out
    // for more than 3 time refresh" — MEASURED on prod 1.9.422 with the owner's
    // real UUID config, tt36983905 ×3 user-path rounds: walls 45.0/48.0/39.2s;
    // /debug/stream max_timeout=45 ×3: internal resolve 37.1/44.4/44.1s, walls
    // 38.2/46.7/51.0s. The 440 contract math (line 33s → worst wall ≈41.9s)
    // predates the third additive phase (inLoopVerdictWait ≤3s) and the 82-source
    // build/serialize cost: measured wall = line + gate lateness (10-11s under
    // challenge contention) + post-race phases (deadline-clamped to budget−2s)
    // + card build/serialize 4-7s for 60+ cards. The post-race deadline (budget−2s)
    // plus a 4-7s build structurally lands 45-51s AGAINST the 45s config — the
    // app reads every wall-riding round as a timeout. Fixes, both measured:
    // ① the hard-ship reserve floor deepens for large budgets (min(18000,
    //   ceil(budget×0.4))): 45s → line 27s, 40s → 24s, 30s → 18s — a 27s line
    //   + the MEASURED 11s worst lateness still fires at ~38s, and the phases
    //   (clamped by the deepened ② deadline) + build fit inside the remaining
    //   budget. ≤15s budgets keep the EXACT Task 390 semantics (max() picks
    //   budgetAwareReserveMs there — 5s→3333, 10s→6666, 15s→10000 unchanged).
    //   The env override STREAM_HARD_SHIP_RESERVE_MS still wins as the absolute
    //   ops hatch; the stragglers keep resolving in background and caching (the
    //   documented nothing-is-discarded convergence contract is untouched).
    // ② POST_RACE_RESERVE_MS default 2000 → 10000 — the additive phases may
    //   never eat into the card-build room (the 391 shared deadline keeps the
    //   guard; a ship at the 27s line still gives the phases their full caps:
    //   min(1800, deadline−now) is cap-bound, not deadline-bound, in the common
    //   round). Env override unchanged.
    const task439ReserveFloor = CLIENT_BUDGET_MS > 15000 ? Math.min(18000, Math.ceil(CLIENT_BUDGET_MS * 0.4)) : 0;
    // Task 640 (owner: "make sure to get more streams in first try") — the
    // MEASURED adaptive hard-ship reserve. The static 40% floor above covers
    // the WORST observed post-cut pipeline (gate lateness 10-11s + phases +
    // build 4-7s, Task 620) — but the steady-state round measures far less
    // (prod 1.9.458: cold 45s rounds cut at 27.3-35.0s with 1-12 of 43 chains
    // settled and 0-4 cards built; the real user route returned 2-24 streams
    // on the first try while the second returned 33-71 — the user's own
    // patience sitting unused behind a worst-case reserve). This deploy's own
    // measured hard-ship post-cut samples (recorded at the return site below,
    // window bounded 24) shrink the reserve to p90+2500ms — never below
    // max(6000, budget*0.15) (the line can never ride past 85% of the
    // budget), never ABOVE the static 620 floor (adaptivity only recovers
    // patience, never extends the reserve), the env hatch still wins outright,
    // and fewer than 8 samples (fresh boot / small install) keep the exact
    // static floor — the first 8 hard-ship rounds behave byte-identically to
    // 1.9.458. Wall guarantee holds by construction: a round fits inside the
    // budget when its actual post-cut cost ≤ the reserve; p90+margin covers
    // 90%+ of rounds, an outlier pushes the p90 UP and the reserve self-heals
    // toward the static floor (the raw-budget gate remains the last backstop).
    // Budgets ≤15s keep the EXACT Task-390/620 static semantics (adaptive
    // both reads and records only on >15s installs).
    let task640ReserveFloor = task439ReserveFloor;
    if (CLIENT_BUDGET_MS > 15000 && Array.isArray(this._hardShipPostCutMs) && this._hardShipPostCutMs.length >= 8) {
      const s640 = [...this._hardShipPostCutMs].sort((a, b) => a - b);
      const p90 = s640[Math.min(s640.length - 1, Math.ceil(s640.length * 0.9) - 1)];
      task640ReserveFloor = Math.min(task439ReserveFloor, Math.max(Math.max(6000, Math.ceil(CLIENT_BUDGET_MS * 0.15)), p90 + 2500));
    }
    const POST_RACE_RESERVE_MS = Math.max(800, parseInt(process.env.STREAM_POST_RACE_RESERVE_MS, 10) || 10000);
    const HARD_SHIP_RESERVE_MS = Math.max(0, parseInt(process.env.STREAM_HARD_SHIP_RESERVE_MS, 10) || Math.max(budgetAwareReserveMs, task640ReserveFloor));
    const HARD_SHIP_MS = Math.max(1200, CLIENT_BUDGET_MS - HARD_SHIP_RESERVE_MS);
    // Task 440: the endgame window opens this long before the hard-ship line
    // (0-clamped so a tiny budget latches at the first evaluation).
    const RACE_ENDGAME_FROM_MS = Math.max(0, HARD_SHIP_MS - TAIL_ENDGAME_QUIET_MS);
    const wave0Ids = new Set(scheduledSources.filter(s => WAVE1_SOURCE_ORDER.includes(s.id)).map(s => s.id));
    let wave0Settled = 0;
    let earlyShipFired = false;
    let earlyShipLate = false;
    // Task 640: set ONLY by the late-firing gates (raw-budget overrun + hard
    // ship) — the rounds whose wall the reserve actually protects. Early ships
    // finish before the line and must never feed the reserve samples.
    let lateShipFired = false;
    // Task 440: endgame latch — flips once this race enters its final
    // TAIL_ENDGAME_QUIET_MS before the hard-ship line (RACE_ENDGAME_FROM_MS);
    // racesInEndgame (module-level) then counts this race so every DRAINING
    // tail backs off. Released exactly once in the finish wrapper below.
    let raceEndgameLatched = false;
    let raceEndgameReleased = false;
    // Task 300 (user: "House of the Dragon S01E1 still timeout, no streams"):
    // UNIFIED SHIP-GATE EVALUATOR — the single owner of every ship decision.
    // The 250ms poll below AND every source's settle event (finally) call
    // this same function, so a gate fires on the FIRST evaluation where it
    // opens, no matter how starved the timer is.
    //
    // Why: Task 171's settle-event doctrine ("checking the budget HERE fires
    // the cut an order of magnitude closer to the wire") was implemented for
    // the HARD-SHIP gate ONLY — the early-ship (20s), late early-ship (30s)
    // and raw-budget gates lived exclusively in the 250ms setInterval poll.
    // Measured on prod v1.9.85 (House of the Dragon S01E01, the user's 45s
    // config, 74 sources): anisnatch settled at 32.9s with only 7 sources
    // outstanding (≤10) — the late-early-ship gate was OPEN at that settle,
    // but the starved poll never ticked between ~20s and 45s; the debug
    // echo reported earlyShip {fired:false, late:false} while the response
    // shipped at 47.8s — ~15s AFTER its own gate had opened. The player
    // reads that class as a total timeout and renders nothing. Every gate
    // now gets the settle-event treatment Task 171 gave the budget.
    //
    // Gate ORDER and thresholds below are the pinned Task 69/70/171/171b
    // contract, byte-for-byte the poll's former body — this refactor adds
    // no ship condition and removes none; it only adds CALLERS (the settle
    // events) so the gates cannot be starved. The poll stays as the backstop
    // for the zero-settles-in-the-window case (all chains mid-TLS).
    // TDZ note: settles are async promise jobs — they can never run before
    // this const initializes (the race executor + poll start synchronously
    // right below, before any await yields).
    const evaluateShipGates = () => {
      if (raceSettled || !raceFinish) return;
      if (settledCount >= scheduledSources.length) return raceFinish(true);
      const elapsed = Date.now() - raceT0;
      // Task 439 (user: "I have configured 45 seconds of timeout. Make always
      // follow the configured timeouts" — MEASURED on prod v1.9.229, Spider-Man
      // tt22084616 cold round: HTTP wall 76.8s against the DEFAULT 40s budget;
      // tt0338013 with ?max_timeout=45: wall 50.6s; /debug/stream telemetry:
      // resolve internal 38.5s but HTTP wall 58.6s). The budget and hard-ship
      // gates below used to measure from raceT0 — the moment the race promise
      // is created — but the response deadline the USER configured covers the
      // WHOLE resolve: the pre-race segment (hydration bound ≤2.5s, sweep-slot
      // queue ≤10s, TMDB /find, the anime-movie verdict call) ran BEFORE raceT0
      // and shifted the entire ship ladder later by exactly that amount. Under
      // contention (semaphore queue 10s + hydration 2.5s) a "45s" install
      // physically could not answer before ~57s. The budget + hard-ship gates
      // now measure from resolveT0 — pre-race time SHORTENS the race instead of
      // extending the response, so the configured Load timeout bounds the whole
      // HTTP response like the UI promises. The early-ship gates keep their
      // race-relative windows (convergence optimizations, wave-0 protected) and
      // can never fire past the anchored hard-ship line.
      const elapsedTotal = Date.now() - resolveT0;
      // Task 440: latch the endgame BEFORE any gate return so every exit path
      // (budget, hard-ship, early ships, all-settled) still releases the
      // counter exactly once via the finish wrapper.
      if (!raceEndgameLatched && elapsedTotal >= RACE_ENDGAME_FROM_MS) {
        raceEndgameLatched = true;
        racesInEndgame++;
      }
      if (elapsedTotal >= CLIENT_BUDGET_MS) { lateShipFired = true; return raceFinish(false); }
      if (EARLY_SHIP_AFTER_MS > 0 && elapsed >= EARLY_SHIP_AFTER_MS &&
          (scheduledSources.length - settledCount) <= EARLY_SHIP_MAX_REMAINING &&
          wave0Settled >= wave0Ids.size) {
        earlyShipFired = true;
        this.logger.info(`StreamResolver: early ship at ${elapsed}ms — ${scheduledSources.length - settledCount} stragglers (≤${EARLY_SHIP_MAX_REMAINING}) keep resolving in background`);
        return raceFinish(false);
      }
      // Task 171: late early-ship — past EARLY_SHIP_LATE_MS the wave-0
      // gate no longer binds (the stragglers were heading for the budget
      // cut anyway; evidence in the EARLY_SHIP_LATE_MS comment).
      // Task 391: the ≤10 straggler threshold is calibrated for the FULL
      // registry but never opens for large configs — measured on prod
      // (Spider-Man, 45s install, 74 sources): 15-25 chronically-slow
      // sources ride their full 35-45s timeouts, so BOTH early ships were
      // inert and EVERY round rode to the hard-ship line. Past the late
      // window the threshold WIDENS +1s⁻¹ (+1 per elapsed second) so a
      // round whose tail is provably chronic ships at ~30-38s instead of
      // always 40s; the widened threshold never applies inside the first
      // 30s, and the Task 70 wave-0 protection is untouched before the
      // late window. The tail/caching machinery converges the rest for the
      // next open (the documented "Nothing is discarded" contract).
      if (EARLY_SHIP_LATE_MS > 0 && elapsed >= EARLY_SHIP_LATE_MS) {
        const widenedMaxRemaining = EARLY_SHIP_MAX_REMAINING + Math.floor((elapsed - EARLY_SHIP_LATE_MS) / 1000);
        if ((scheduledSources.length - settledCount) <= widenedMaxRemaining) {
          earlyShipLate = true;
          this.logger.info(`StreamResolver: late early-ship at ${elapsed}ms — ${scheduledSources.length - settledCount} stragglers (≤${widenedMaxRemaining}, widened from ${EARLY_SHIP_MAX_REMAINING}) keep resolving in background (wave-0 gate expired at ${EARLY_SHIP_LATE_MS}ms)`);
          return raceFinish(false);
        }
      }
      // Task 171b: hard ship — the budget promise beats completeness.
      // Task 439: anchored to resolveT0 (the whole-response deadline), not
      // raceT0 — see the elapsedTotal comment above.
      if (HARD_SHIP_MS > 0 && elapsedTotal >= HARD_SHIP_MS) {
        lateShipFired = true;
        earlyShipLate = true;
        this.logger.info(`StreamResolver: hard ship at ${elapsedTotal}ms total (race ${elapsed}ms) — ${scheduledSources.length - settledCount} sources still outstanding, shipping partial to protect the player budget (${CLIENT_BUDGET_MS}ms)`);
        return raceFinish(false);
      }
    };
    const allSettled = await new Promise(resolve => {
      let done = false;
      // Task 440: the finish wrapper releases the endgame counter exactly once
      // (guard mirrors raceSettled/done) so a late settle can never decrement
      // a second concurrent race's endgame state.
      const finish = (v) => { if (!done) { done = true; raceSettled = true; clearInterval(poll); if (raceEndgameLatched && !raceEndgameReleased) { raceEndgameReleased = true; racesInEndgame--; } resolve(v); } };
      raceFinish = finish;
      const poll = setInterval(evaluateShipGates, 250);
    });
    // Task 439b: the race has shipped (all-settled resolves already released
    // via the checker's settledCount path — sweepSlotOpen flipped inside it).
    // Free the slot NOW for any queued waiter; unbind the checker first so no
    // late tail settle can double-release. Synchronous block — no await
    // between the flag check and the release, so no settle can interleave.
    if (sweepChecker && !sweepSlotOpen) {
      sweepSlotOpen = true;
      sweepUnbind(sweepChecker);
      sweepReleaseSlot();
    }
    sweepChecker = null;
    // Task 637: a shared dash holds no slot — its lease is released at ship
    // instead (the safety timer covers a wedged resolve, mirroring the slot).
    if (sweepDashLease) { sweepDashRelease(sweepDashLease); sweepDashLease = null; }
    this._lastEarlyShip = { fired: earlyShipFired, late: earlyShipLate, afterMs: EARLY_SHIP_AFTER_MS, maxRemaining: EARLY_SHIP_MAX_REMAINING };
    // Task 640: the line this round actually used — /debug/stream echoes it so
    // the adaptive reserve is observable in production (a line deeper than
    // the static 27s @45s shape means the measured reserve is active).
    this._lastHardShipLineMs = HARD_SHIP_MS;

    // Task 54: flip the background-tail switch the moment the budget expires —
    // queued sources now start at BACKGROUND_MAX_CONCURRENT and only between
    // quiet playback-gate windows (see handleSource above).
    if (!allSettled) budgetExpired = true;

    // When the budget expired first, the remaining allSourcePromises are
    // deliberately NOT awaited here — they keep executing (node does not
    // cancel promises), each completing handleSource's catch/finally and
    // caching via Source.handle. Same background behavior the old 40s
    // GLOBAL_TIMEOUT cutoff had, except the client now gets a response at
    // the budget instead of at 33-48s.

    // Stash timings on the instance for the /debug/stream endpoint to read.
    // (Not returned in the normal /stream response to avoid breaking Stremio.)
    this._lastSourceTimings = sourceTimings;
    this._lastResolveWasPartial = !allSettled;
    this._clientBudgetMs = CLIENT_BUDGET_MS;
    // Task 143: min TTL across the sources that actually DELIVERED cards
    // (a fast source with zero cards must not shorten the window for the rest;
    // nothing delivered → Infinity → the legacy 150s header applies). A card
    // can never outlive its SOURCE's own ttl either: the Task 141 rescue
    // stamps self-host /proxy wrappers with a generic 30min ttl, which would
    // otherwise mask atlantic's 60s payload rotation.
    try {
      const delivered = urlResults.filter(r => !r.error && r.url);
      if (delivered.length > 0) {
        const ttlOf = (r) => {
          const srcTtl = sourceTtlMap.get(r.meta?.sourceId) ?? Infinity;
          const cardTtl = Number(r.ttl) || Infinity;
          return Math.min(srcTtl, cardTtl);
        };
        minTtlMs = Math.min(...delivered.map(ttlOf));
        this._lastMinTtlMs = minTtlMs;
      }
    } catch { /* telemetry only */ }
    if (!allSettled) {
      this.logger.info(`StreamResolver: ${earlyShipFired ? 'early ship' : `client budget ${CLIENT_BUDGET_MS}ms hit`} (${settledCount}/${scheduledSources.length} scheduled sources settled${preResolvedCount ? `, +${preResolvedCount} pre-resolved` : ''}, ${urlResults.length} urlResults) — returning ${allSettled ? 'full' : 'partial'} results; remaining sources complete in background and will be cached for the next request`);
    }

    // Task 391 (user: "Still timeout for 45sec for spider man" — MEASURED on
    // prod v1.9.187, /debug/stream with the user's own 45s install shape:
    // cold round answered at 44.5s and the WARM round at 48.9s — the
    // configured Load timeout was EXCEEDED, not just reached). Root cause:
    // the hard-ship cut protects the RACE, but SEVEN sequential bounded
    // waits run AFTER it (gated-probe settle, metadata probes, two subtitle
    // waits, the file-level verdict window, the formatter catalogue fetch,
    // the in-loop verdict wait), and each sized itself against the FULL
    // budget as if it were the only consumer (−800/−1200/−1500/−2000
    // residues) — up to ~22.5s combined against a 5s hard-ship reserve, so
    // under 0.1-CPU contention the additive phases pushed the response past
    // the configured budget. ONE post-race deadline now owns every wait:
    // each phase gets min(its own cap, deadline − now) and the sync assembly
    // tail keeps a guaranteed floor. The response can no longer be pushed
    // past the configured Load timeout by the additive post-race phases.
    // Task 620: the declaration moved up next to the hard-ship reserve (the
    // 620 contract: reserve default 2000 → 10000 so the phases can never eat
    // into the card-build room — the measured 45-51s wall class).
    const POST_RACE_DEADLINE_MS = resolveT0 + CLIENT_BUDGET_MS - POST_RACE_RESERVE_MS;
    const postRacePhases = [];
    const phaseWindow = (name, capMs) => {
      const w = Math.max(0, Math.min(capMs, POST_RACE_DEADLINE_MS - Date.now()));
      postRacePhases.push({ name, capMs, windowMs: w });
      return w;
    };
    // Task 391: post-race phase windows ride to the /debug/stream echo so the
    // additive-phase overshoot class stays measurable in production.
    this._lastPostRacePhases = postRacePhases;

    // Task 42: give fire-and-forget gated-host probes a short settle window.
    // On cache-hit requests every source resolves instantly, so probes kicked
    // in the same tick would never land before the card-build loop consults
    // verdicts — gated-dead cards (vimeos 403-html, nexabloom, zips, dead
    // trees) would ship on EVERY warm request. Bounded: max 3s and never past
    // the client budget (the partial contract stays intact).
    // Task 225: PARTIAL ROUNDS SKIP THE WAIT ENTIRELY — the hard ship fired
    // precisely to protect the player budget; spending up to 3s of its
    // reserve on probe settling (then measuring +7-12s response overshoot
    // on prod) traded the promise for a verdict cache that already has the
    // next refresh to land. Cache-hit (allSettled) rounds keep the window.
    if (allSettled && (streamGate.pendingCount() > 0 || seekGate.pendingCount() > 0)) {
      // Task 391: the −1500 residue assumed this was the only post-race
      // consumer; the shared deadline now owns the accounting.
      const waitMs = phaseWindow('gatedProbeSettle', 3000);
      if (waitMs > 0) {
        await Promise.race([
          Promise.all([streamGate.pendingSettled(), seekGate.pendingSettled()]),
          new Promise(resolve => setTimeout(resolve, waitMs)),
        ]);
      }
    }

    // Enrich metadata for all results (parse from title/URL — no source changes)
    // r19 audit fix: one malformed result must not throw past this loop —
    // the /stream catch would convert the WHOLE resolve into {streams:[]}
    // (the r16 incident shape, structurally reachable again). Per-card
    // isolation: a bad card is dropped, the other 100+ still ship.
    for (const r of urlResults) {
      if (r.error) continue;
      try { enrichMeta(r); } catch (e) { this.logger.warn(`enrichMeta failed for a card (${e?.message || e}) — card dropped`); }
    }

    // Task 137: REAL metadata probe — bounded phase (≤3.5s inside the client
    // budget, concurrency-capped) that reads each stream's OWN metadata:
    // HLS master manifests (true bandwidth/resolution/codec) and direct-file
    // Content-Range sizes. Fill-if-missing on top of the title parse; the
    // 1080p display fallback only fires for streams the probe could not
    // read, so every card shows REAL metadata when the source provides it.
    try {
      // Task 225: partial rounds get a TIGHTER probe window — real metadata
      // is additive, the budget promise is not. The old min(3500, …) let the
      // probe eat up to 3.5s of the hard-ship reserve and measured +7-12s
      // response overshoot on prod; partial now caps at 1.2s.
      // Task 302: partial-round window 1200 → 1800. The 1.2s pin dates from
      // the pre-Task-300 starved-ship-gate era (+7-12s overshoot measured
      // then); with evaluateShipGates owning every ship decision the window
      // is a plain additive phase still hard-guarded by the budget reserve
      // (-800ms). The +0.6s buys ~2x probe completions on the COMMON case
      // (partial rounds) — measured: only ~6 probes completed in 1.2s, so
      // speeds/sizes landed on almost no cards per resolve.
      // Task 391: the −800 residue assumed solo budget ownership; the shared
      // post-race deadline (2000ms assembly floor) now bounds the window.
      const probeWindowMs = phaseWindow('metaProbe', allSettled ? 3500 : 1800);
      await probeMissingMeta(urlResults, { windowMs: probeWindowMs });
    } catch { /* probes are strictly additive — never block the response */ }
    // Task 416c finalize — sizes ↔ bitrates cross-fill AFTER the probe phase,
    // so BOTH provenance classes get BOTH figures:
    //   • bytes (title-parsed OR probe-fed) + real runtime → honest ~Mbps
    //     average bitrate. (Probe-fed bytes previously NEVER got §10c's
    //     estimate — enrichMeta runs BEFORE the probe, so the fourkhdhub-class
    //     cards showed 💾 GB with no speed line. Measured on prod: 7/17
    //     Inception cards carried size, none carried bitrate.)
    //   • bandwidth (real master-manifest BANDWIDTH) + real runtime → ~GB
    //     estimated footprint, so HLS cards — the only class with NO size
    //     channel at all — show one too.
    // Fill-only, both ways: no runtime (TMDB down/slow, no numeric id) or no
    // probed field → the card ships exactly as before. Nothing fabricated.
    if (runtimeState.value) {
      const rtSec = runtimeState.value * 60;
      for (const r of urlResults) {
        const m = r?.meta;
        if (!m) continue;
        if (m.bytes && !m.bandwidth && m.bitrateEstimate == null) {
          m.bitrateEstimate = Math.round((m.bytes * 8) / rtSec);
        } else if (!m.bytes && Number(m.bandwidth) > 0 && m.sizeEstimate == null) {
          m.sizeEstimate = Math.round((m.bandwidth * rtSec) / 8);
        }
      }
    }
    // Task 617 — CONTENT-YEAR FILL for the {stream.year} token (owner: "make
    // it return year in formats as well for movies series and anime series …
    // doraemon 2005 … its not showing the year"). enrichMeta's year channel
    // only covers filenames that carry a year; every other card shipped with
    // meta.year ABSENT and every ({stream.year}) template rendered bare. The
    // content year (TMDB release/first-air year — the same figure the app's
    // detail page shows) rides yearState (kicked parallel with runtimeState,
    // cached 24h) and is stamped FILL-ONLY here: a card whose release name
    // already parsed a year keeps it (nothing overridden, nothing fabricated),
    // yearless cards get the content year, and the adapter's
    // stripTrailingAgreeingYear Task-460 law then treats the filled year
    // exactly like a parsed one (a trailing "(2005)" on the cleaned title
    // still strips — no double-year). Runs AFTER enrichMeta (parsed years
    // already present) and BEFORE card assembly so both paths see it.
    if (yearState.value) {
      const contentYear = String(yearState.value);
      for (const r of urlResults) {
        const m = r?.meta;
        if (!m || r.error) continue;
        if (m.year == null || m.year === '') m.year = contentYear;
      }
    }
    // The old 1c default (was inside enrichMeta): a display label for video
    // streams that carry NO real height anywhere — real data already landed
    // above, so this guess is last-resort only.
    // Task 521: the guess is now MARKED (meta.heightGuess) — the card keeps
    // its 1080p display label and its sort position unchanged, but the addon-
    // config filter can count it as the NEW Unknown tier (no resolution tag
    // anywhere in the metadata) when the install is new-style (an explicit
    // res_unknown key — unknownHeights != null). Legacy installs ignore the
    // marker and keep the exact pre-521 tiering byte-for-byte.
    for (const r of urlResults) {
      if (r.error || r.meta?.height != null) continue;
      const href = String(r.url?.href || '').toLowerCase();
      if (r.format === Format.hls || r.format === Format.mp4 ||
          href.includes('.m3u8') || href.includes('/hls') || href.includes('.mp4') || href.includes('.mkv')) {
        if (!r.meta) r.meta = {};
        r.meta.height = 1080;
        r.meta.heightGuess = true;
      }
    }


    // Sort (user requirement, Task 46 + Task 154 always-on contract):
    // streams that support up-to-4K ALWAYS come first, then progressively
    // lower qualities — for movies AND series (qualityCompare is
    // type-agnostic). height desc (2160 → 1080 → 720 → 480 → unknown) → file
    // size desc (HQ variants first within a tier) → source priority. Errors
    // still sort to the front of the array (they are skipped by the build
    // loop) and external-URL cards (web player pages, sanctioned
    // exception) stay at the very end. The comparator lives at module scope
    // (qualityCompare) so the task154_unit guard tests the REAL code.
    const heightOf = qualityHeightOf;
    const bytesOf = qualityBytesOf;
    urlResults.sort(qualityCompare);

    // ── Task 98: ADDON CONFIG layer ─────────────────────────────────────
    // ctx.addonConfig is the normalized user config (src/utils/addonConfig.cjs)
    // attached by /stream when the install URL carries one. Absent/empty →
    // the block is skipped entirely: legacy behavior stays byte-identical.
    // Card-level fail-open: a card whose height or size is UNKNOWN is kept
    // (it cannot be verified against a filter — same contract as the
    // reference UI's "streams without a known size are always shown").
    const ac = ctx.addonConfig;
    if (ac && ac.hasAny) {
      const heightsSet = Array.isArray(ac.heights) ? new Set(ac.heights) : null;
      // Bucket heights into the whitelist tiers the configure UI offers
      // (2160/1440/1080/720/576/480/360/240/144 — Task 521 ladder). 1440p
      // (QHD — Stellar/VidLink/VideasyTo emit it) is a first-class checkbox
      // since the 1440p option shipped; installs whose config predates it
      // inherit the 1080p toggle's state inside normalizeConfig
      // (addonConfig.cjs), so legacy behavior holds. 576p inherits the 480p
      // toggle the same way; 240p/144p inherit "off" (heights below 360 had
      // no tier before Task 521 — they fell to rank 0 and were dropped
      // whenever a whitelist was active).
      const rankOf = (h) => (h >= 2160 ? 2160 : h >= 1440 ? 1440 : h >= 1080 ? 1080 : h >= 720 ? 720 : h >= 576 ? 576 : h >= 480 ? 480 : h >= 360 ? 360 : h >= 240 ? 240 : h >= 144 ? 144 : 0);
      // Task 521 — the UNKNOWN tier (the owner's law: "make it return those
      // all streams which doesn't have any kinds of resolution tags even if
      // its 8k, 4k if the resolution tags is not present in some of the
      // sources metadata"). A card counts as Unknown when its height is 0
      // (no tag anywhere — source metadata, probe and fallback all missed)
      // or, in NEW-style installs only (an explicit res_unknown key), when
      // its height is our own display-fallback GUESS (meta.heightGuess — the
      // source never tagged it). The whitelist/ caps then address the
      // 'unknown' tier: the toggle keeps or drops those cards explicitly,
      // while per-source caps can block/ cap them per source. Legacy
      // installs (unknownHeights == null) keep the fail-open law
      // byte-for-byte: no-height cards are always kept and guessed cards
      // stay in their 1080p tier.
      const isUnknownTier = (r) => {
        const h = heightOf(r);
        if (h <= 0) return true;
        return ac.unknownHeights != null && r.meta?.heightGuess === true;
      };
      // provider_order: rank map — selected sources in the user's order first;
      // unranked sources keep registry order after them.
      const orderRank = Array.isArray(ac.providerOrder)
        ? new Map(ac.providerOrder.map((sid, i) => [sid, i]))
        : null;

      // Counting pass for per-source quality caps (limit 0 = block the tier,
      // >0 = keep at most N of that source+resolution tier). Applied after
      // the sort above, so "first N" = the N best of the tier (the sort
      // already orders by height → size → priority).
      // Task 521: the tier key is 'unknown' for no-tag/guessed cards (cap
      // quality_limit_<sid>_unknown), the numeric rank otherwise — the
      // owner's per-source override law: block every tier but 4K on one
      // source and that source returns 4K ONLY (unknowns included, now that
      // they have a tier), while every other source keeps the main whitelist.
      const tierSeen = new Map();
      urlResults = urlResults.filter((r) => {
        if (r.error) return true; // build loop skips errors; keep indexing stable
        const h = heightOf(r);
        if (isUnknownTier(r)) {
          // Unknown tier: obey the explicit toggle. Legacy installs
          // (unknownHeights == null) keep the fail-open law (always kept).
          if (ac.unknownHeights === 'drop') return false;
        } else if (heightsSet && h > 0 && !heightsSet.has(rankOf(h))) {
          return false;
        }
        // filesize bounds (unknown size kept — cannot be verified)
        const b = bytesOf(r);
        if (ac.minBytes != null && b > 0 && b < ac.minBytes) return false;
        if (ac.maxBytes != null && b > 0 && b > ac.maxBytes) return false;
        // ── Task 609: quality-metadata FILTERS (pengu.uk ladder) + bitrate ──
        // Owner: "instead of preference make it filtering like our resolutions
        // ... if user doesn't select the blueray and webdl then don't show the
        // streams which is blueray and webdl ... if user doesn't select the hdr
        // then don't return any streams that has hdr ... add option for unknown
        // for all those new options — if user selects unknown then return all
        // streams which doesn't provide those metadata."
        // Semantics (cloned from the height whitelist above):
        //   • group INACTIVE (no keys of that ladder in the config) → nothing
        //     here runs — byte-identical legacy behavior;
        //   • group ACTIVE → a card passes when its class is selected; a card
        //     with NO such metadata is the Unknown tier — kept when the group's
        //     *_unknown toggle is 'keep' (or absent = legacy fail-open), dropped
        //     when 'drop';
        //   • multi-family cards (e.g. DV + HDR10+) pass when ANY family is
        //     selected — the same any-of law the whitelist tiers use.
        if (ac.sourceTypes) {
          const cls = classifySourceType(r.meta);
          if (cls == null) { if (ac.sourceTypesUnknown === 'drop') return false; }
          else if (!ac.sourceTypes.includes(cls)) return false;
        }
        if (ac.codecTypes) {
          const cls = classifyCodec(r.meta);
          if (cls == null) { if (ac.codecUnknown === 'drop') return false; }
          else if (!ac.codecTypes.includes(cls)) return false;
        }
        if (ac.hdrTypes) {
          const cls = classifyHdr(r.meta);
          if (cls == null) { if (ac.hdrUnknown === 'drop') return false; }
          else if (!cls.some((c) => ac.hdrTypes.includes(c))) return false;
        }
        // Task 612 (owner law, measured): the bitrate group is INERT when no
        // range is set — "if user doesn't select [the filter] then only don't
        // return [what was unselected] but return all other streams" applies
        // to every newly implemented filtering setting, bitrate included. A
        // config that only carries keep_unknown_bitrate=off with NO
        // min/max_bitrate_mbps keys has selected NOTHING in this group, so
        // nothing here may drop (measured pre-fix on prod: the bare toggle
        // alone cost 189 → 47 streams on Obsession — a 75% silent loss with
        // no range selected). The toggle + range bounds only run when the
        // user actually selected a range. With a range active: 'drop' hides
        // the no-channel cards (the user's explicit unselection of the
        // unknown tier), absent/'keep' = the historical fail-open law (always
        // kept — cannot be verified against the range — the same card-level
        // law as the filesize bounds above).
        const cardBitrate = Number(r?.meta?.bandwidth) > 0 ? Number(r.meta.bandwidth)
          : Number(r?.meta?.bitrateEstimate) > 0 ? Number(r.meta.bitrateEstimate) : 0;
        // Task 610: the Unknown-bitrate toggle — module-scope
        // bitrateUnknownDrops (the task175_unit guard doctrine): 'drop' hides
        // the no-channel cards, absent/'keep' = the historical fail-open law.
        // Task 612: gated behind an ACTIVE range (see the law comment above).
        const bitrateRangeActive = ac.minBitrateBps != null || ac.maxBitrateBps != null;
        if (bitrateRangeActive) {
          if (bitrateUnknownDrops(ac.keepUnknownBitrate, cardBitrate)) return false;
          if (ac.minBitrateBps != null && cardBitrate > 0 && cardBitrate < ac.minBitrateBps) return false;
          if (ac.maxBitrateBps != null && cardBitrate > 0 && cardBitrate > ac.maxBitrateBps) return false;
        }
        // hide non-seekable: external player-page cards (web player pages) —
        // they open a web page, not an inline stream, so a player cannot
        // seek inside them — PLUS probed-linear cards (Task 175: upstream
        // answered 200-full-body to the 1KB Range probe, the google drive
        // finals class). Fail-open: no verdict → kept. The predicate is
        // module-scope disableDirectDrops (task175_unit guard).
        if (disableDirectDrops(ac.disableDirect, r)) return false;
        // per-source resolution caps
        if (ac.qualityCaps) {
          const sid = r.meta?.sourceId || '';
          const tier = isUnknownTier(r) ? 'unknown' : rankOf(h);
          const cap = ac.qualityCaps[`${sid}_${tier}`];
          if (cap != null) {
            const key = `${sid}_${tier}`;
            const c = tierSeen.get(key) || 0;
            tierSeen.set(key, c + 1);
            if (c >= cap) return false;
          }
        }
        return true;
      });

      // provider_order: stable re-rank INSIDE each height tier (the global
      // sort above already tiers by height; re-stabilize per tier so the
      // user's chosen provider order decides who leads within a tier).
      if (orderRank) {
        urlResults.sort(providerOrderCompare(orderRank));
      }

      // sort_by=size: "biggest files first inside each group" (the configure
      // UI's Sort=Size contract). Re-ranks within each height tier by bytes
      // DESC, overriding the provider clustering above for this mode. Cards
      // with a known size lead; unknown-size cards (cannot be compared —
      // fail-open contract) keep priority order after them.
      if (ac.sortBy === 'size') {
        urlResults.sort(sizeCompare);
      }
    }

    // Build streams
    // Task 49: resolve the universal subtitle set without endangering budgets.
    //   - already settled (typical: fetched in parallel during the resolve) →
    //     use immediately, zero wait.
    //   - full path (all sources settled early) → wait up to 3s more (bounded;
    //     the OpenSubtitles pass above already spent time, and warm re-opens
    //     hit the 6h cache).
    //   - partial path (budget expired) → 0 wait — ship whatever is ready so
    //     the client-budget contract (Task 36) stays intact.
    if (!subsState.settled && allSettled) {
      // Task 53/266: bounded wait — never push the response past the client
      // budget; the underlying search continues and fills the shared cache.
      // Task 391: the −1200 residue assumed solo budget ownership; the shared
      // post-race deadline now owns the accounting.
      const subsWaitMs = phaseWindow('subtitleWait', 3000);
      if (subsWaitMs > 0) {
        await Promise.race([
          providerSubsP.catch(() => ({ tracks: [] })),
          new Promise(resolve => setTimeout(resolve, subsWaitMs)),
        ]);
      }
    }
    // Task 178/201: FAST-path subtitle wait. A cache-keeper-warmed resolve
    // can ship in 2-6s — long before the parallel unified/OpenSubtitles
    // fetches settle (they are fired at resolve start but take 6-15s cold;
    // Task 201 tightened provider/guard deadlines). Measured on prod
    // v1.4.15: 22 warm cards shipped with ZERO subtitle tracks while every
    // provider was healthy. Give any still-pending subtitle promise a
    // SHORT bounded wait (Task 201: 1.5s→4s cap, never past the client
    // budget — the fetch now settles inside that window in most rounds, and
    // warm cache hits settle instantly with 0 added latency): cold titles
    // get their tracks on round 1 far more often, and the /subtitles
    // resource (same shared cache key since Task 201) covers the rest.
    if (!subsState.settled) {
      // Task 391: the −2000 residue assumed solo budget ownership; the shared
      // post-race deadline now owns the accounting.
      const fastWaitMs = phaseWindow('subtitleFastWait', 4000);
      if (fastWaitMs > 0) {
        await Promise.race([
          providerSubsP.catch(() => ({ tracks: [] })),
          new Promise(resolve => setTimeout(resolve, fastWaitMs)),
        ]);
      }
    }
    const universalSubs = subsState.value;

    // Task 256r2: bound-wait for FILE-LEVEL probe verdicts (R2 presigned
    // keys, pixeldrain files) before the ship loop consults them. The old
    // settle window ran only on allSettled rounds and the hdhub-family
    // sources settle LATE — their R2 probes kicked seconds before the ship,
    // the consult read 'unknown' → fail-open, and the FIRST (minting) round
    // — the one Stremio caches for hours — shipped known-dead 404 keys
    // (user img_5130/5131 on prod 1.9.1). File-level probes are cheap single
    // ranged GETs, so awaiting them here is ~free and closes the hole on
    // every round. Bounded hard (≤3.5s, never into the ship reserve);
    // HLS tree gates keep their existing settle semantics — their multi-level
    // chains are too slow to await inside the budget.
    {
      // Task 391: the −1500 residue assumed solo budget ownership; the shared
      // post-race deadline now owns the accounting.
      const gateWaitMs = phaseWindow('fileVerdictWindow', 3500);
      if (gateWaitMs >= 400) {
        const gateHrefs = [];
        for (const r of urlResults) {
          if (r?.error || !r?.url) continue;
          gateHrefs.push(r.url.href);
          try {
            if (r.url.pathname === '/proxy' || r.url.pathname === '/range-proxy') {
              const inner = r.url.searchParams.get('url');
              if (inner) gateHrefs.push(inner);
            }
          } catch { /* card key only */ }
        }
        try {
          await streamGate.ensureVerdicts(gateHrefs, gateWaitMs);
        } catch { /* strictly additive — never block the response */ }
      }
    }

    // Task 371: the {metadata.*} catalogue channel — when formatter templates
    // are active, one bounded TMDB fetch (cached per content) lands BEFORE the
    // card build so every card's formatStream receives the same catalogue
    // bundle. Fail-open: on any error/timeout the section renders exactly as
    // before (absent). The addon identity ({addon.presetId}/{addon.manifestUrl})
    // rides the same wire — the reference populates both from its own addon
    // context, ours never fed them (sweep: 0/138).
    let catalogueMeta = null;
    if (ac && ac.hasAny && (ac.formatterName || ac.formatterDescription)) {
      // Task 391: the fixed 2.5s race cap assumed solo budget ownership; the
      // shared post-race deadline now bounds it (0 window → skipped, renders
      // exactly as before).
      const catWindowMs = phaseWindow('formatterCatalogue', 2500);
      if (catWindowMs > 0) {
        try {
          catalogueMeta = await Promise.race([
            this.catalogueMetadata(ctx, type, id),
            new Promise((r) => { const w = setTimeout(() => r(null), catWindowMs); if (w.unref) w.unref(); }),
          ]);
        } catch { /* absent metadata renders exactly as before */ }
      }
    }

    const seen = new Set();
    // Task 256r2: one guaranteed verdict window per round (see consult below).
    let gateSyncWaitDone = false;
    // Task 637-r2: BUILD-SIDE DROP TELEMETRY — the 0-streams-with-cards corner
    // (measured twice on prod: timings carry settled sources with counts while
    // totalStreams ships 0) can only mean cards died inside this loop's
    // per-card catch or the filter stages above. Production stdout is not
    // fetchable, so the drop reasons ride the resolver's per-resolve
    // telemetry and /debug/stream echoes them — the next repro names the
    // exact stage instead of a silent zero.
    const buildStats = { urlResultsIn: urlResults.length, errored: 0, dropped: 0, streamsOut: 0, dropReasons: {} };
    for (const urlResult of urlResults) {
    // r19 audit fix: per-card try/catch around the ENTIRE card-build body —
    // a single malformed card (bad meta shape, weird URL object) used to
    // throw past the loop and convert 40s of resolve work into an empty
    // response. The card is skipped with a logged reason; the round ships.
    try { if (urlResult.error) { buildStats.errored++; continue; }

      // Filter out HubCloud CDN redirect URLs (pixel/gpdl/gpdl2.hubcloud.*).
      // These return HTML redirect pages (text/html) that redirect to dead
      // Cloudflare Workers (HTTP 500). Stremio can't parse HTML as video.
      // Only direct *.workers.dev, *.r2.dev, r2.cloudflarestorage.com, and
      // pixeldrain.dev URLs (which return actual video content) are kept.
      const filterHost = urlResult.url.hostname || '';
      // Task 256r2: R2 SigV4 presigned URLs past their X-Amz-Expires window
      // are unplayable by definition (R2 answers 403 to expired signatures).
      // The hdhub-family backend caches presigns ACROSS API calls and serves
      // them STALE — measured 2026-10-13: X-Amz-Date=20261012T140620Z +
      // X-Amz-Expires=28800 (dead 7h earlier) shipped on a cold round and
      // 404/403'd the player. Deterministic date math — no probe needed.
      // Mirrors the per-source skip CineWave.js already had; the nuvio-family
      // sources lack it. Only SigV4-shaped URLs are touched (pub-*.r2.dev
      // ?token= links carry no X-Amz-Date and are unaffected).
      if (/(^|\.)r2\.cloudflarestorage\.com$|(^|\.)r2\.dev$/i.test(filterHost)) {
        try {
          const amzDate = urlResult.url.searchParams.get('X-Amz-Date');
          const amzExpires = parseInt(urlResult.url.searchParams.get('X-Amz-Expires') || '0', 10);
          if (amzDate && amzExpires > 0 && /^\d{8}T\d{6}Z$/.test(amzDate)) {
            const signedMs = Date.parse(
              `${amzDate.slice(0, 4)}-${amzDate.slice(4, 6)}-${amzDate.slice(6, 8)}` +
              `T${amzDate.slice(9, 11)}:${amzDate.slice(11, 13)}:${amzDate.slice(13, 15)}Z`);
            if (Number.isFinite(signedMs) && Date.now() > signedMs + amzExpires * 1000) {
              this.logger.info(`StreamResolver: dropping expired-signature R2 card (X-Amz-Date=${amzDate} +${amzExpires}s)`);
              continue;
            }
          }
        } catch { /* unparseable — let the probe decide */ }
      }
      if (/^(pixel|gpdl|gpdl2)\.hubcloud\.(cx|ist|net)$/.test(filterHost)) {
        continue;
      }
      // Also filter hubcloud.cx/tg/* (Telegram redirect — not a video URL)
      if (/^hubcloud\.(cx|ist|net)$/.test(filterHost) && urlResult.url.pathname.includes('/tg/')) {
        continue;
      }
      // Filter out known-dead pixeldrain files. The file ID 'negn6f' has been
      // deleted from PixelDrain and returns 404. This is a known-dead file.
      // Other pixeldrain files may still work — only filter this specific ID.
      if (filterHost.includes('pixeldrain') && urlResult.url.pathname.includes('negn6f')) {
        continue;
      }
      // Task 42: drop cards whose liveness probe came back definitively dead
      // (pixeldrain zips/decoy files, vimeos.* 403-HTML fronts, dead-tree
      // playlists, html-page "streams"). 'unknown' (probe pending/inconclusive)
      // ships as before — never block on probes. Gate on the EFFECTIVE host
      // (inner upstream for /proxy-wrapped cards).
      // Task 256: the verdict cache is consulted under BOTH the card href and
      // the INNER upstream href. Live-path kicks fire on the source's RAW
      // result URLs (pre-extraction — e.g. the acek-cdn master.m3u8 before
      // NuvioExtractor wraps it into /proxy?url=…), while urlResult here is
      // the WRAPPED card; the old single-key consult read 'unknown' for every
      // proxied card no matter what the raw-URL probe had landed, so locked-
      // token hls2 trees (master 200 + segments 403 — the "stuck loading"
      // class) could never be dropped. The pre-resolved (cache) path kicks
      // wrapped hrefs and remains covered by the card-key consult.
      const effGateHost = streamGate.gateHostOf(urlResult.url.href);
      if (effGateHost && streamGate.isGatedHost(effGateHost)) {
        let probeHref = null;
        try {
          const u = urlResult.url;
          if (u.pathname === '/proxy' || u.pathname === '/range-proxy') {
            const inner = u.searchParams.get('url');
            if (inner) probeHref = inner;
          }
        } catch { /* keep card-key only */ }
        // Task 256r2: GUARANTEED same-round verdict window for file-level
        // cards. The pre-loop ensureVerdicts spends LEFTOVER budget — exactly
        // zero on slow cold rounds that burn the client budget (measured on
        // prod 1.9.2: 39.8s round → window <400ms → skipped → 9 dead R2 keys
        // shipped on round 1). This wait is paid ONCE per round at the first
        // still-unknown file-level card, bounded 3s, regardless of budget:
        // shipping a guaranteed-404 card (which the player's client then
        // caches for hours) is far worse than one +3s on a cold round.
        const cardLevel = streamGate.isFileLevelHost(effGateHost);
        const innerLevel = probeHref ? streamGate.isFileLevelHost(streamGate.gateHostOf(probeHref) || '') : false;
        if (!gateSyncWaitDone && (cardLevel || innerLevel) &&
            streamGate.verdict(urlResult.url.href) === 'unknown' &&
            (!probeHref || streamGate.verdict(probeHref) === 'unknown')) {
          gateSyncWaitDone = true;
          const syncT0 = Date.now();
          // Task 391: this wait was bounded 3s "regardless of budget" — the
          // only post-race wait that could legally blow past the configured
          // Load timeout (a dead-card guarantee does not outweigh the user's
          // explicit timeout; the pre-loop fileVerdictWindow above already
          // covers the common minting case, and the verdict cache covers the
          // next round). The shared post-race deadline now bounds it too.
          const inLoopWaitMs = phaseWindow('inLoopVerdictWait', 3000);
          if (inLoopWaitMs >= 400) {
            try {
              await streamGate.ensureVerdicts([urlResult.url.href, probeHref].filter(Boolean), inLoopWaitMs);
            } catch { /* strictly additive — never block the response */ }
          }
          this.logger.info(`StreamResolver: gate sync wait ${Date.now() - syncT0}ms (${effGateHost})`);
        }
        if (streamGate.verdict(urlResult.url.href) === 'dead' || (probeHref && streamGate.verdict(probeHref) === 'dead')) {
          this.logger.info(`StreamResolver: dropping gated-dead card ${effGateHost}${urlResult.url.pathname.slice(0, 40)}`);
          continue;
        }
      }

      // Dedup by URL + sourceId — allows the same URL from different sources
      // (e.g., HiAnime and AnimeKai both use zokoanime.video backend)
      const urlKey = `${urlResult.url.href}__${urlResult.meta?.sourceId || ''}`;
      if (seen.has(urlKey)) continue;
      seen.add(urlKey);

      // Route CDN URLs through /proxy if they're not already proxied
      // and don't have proxyHeaders set. CDN servers (cdn.valentine.guru,
      // cdn.fukggl.buzz, etc.) often reset connections when Stremio's
      // ffmpeg player fetches them directly.
      let finalUrl = urlResult.url;
      let finalMeta = urlResult.meta;
      // Task 96: `let` — the seekGate upgrade below flips it when a
      // range-proxy card is rewritten to its direct 206 target.
      let isAlreadyProxied = finalUrl.pathname === '/proxy' || finalUrl.pathname === '/range-proxy';
      // (Task 177: pathname test, not href substring — an upstream URL whose
      // own path/query merely CONTAINS '/proxy?' must not be mistaken for our
      // wrapper, or it would skip the needsProxy/vidlink/seekGate branches.)

      // Task 92: pixeldrain "?download" → Content-Disposition: attachment
      // (measured live: the bare /api/file/{id} answers `inline` with identical
      // 206/Range support). ANY source can emit these (MoviesHunt/Nuvio did —
      // the hubcloud extractor now strips it at its own layer, this covers the
      // rest), and an attachment response turns Stremio Web / browsers into a
      // DOWNLOAD instead of playback. Central sanitize at card assembly.
      // Task 177 REGRESSION FIX on the Task 92 sanitize: the regex only
      // matched a BARE `?download` or `?download&…`, but the measured real-world
      // form is `?download=1` (any value) — those cards shipped WITH the
      // attachment disposition and downloaded instead of playing. Rebuild via
      // searchParams.delete so `?download`, `?download=1`, `?download=true&x=y`
      // all sanitize while other params survive byte-identically.
      // r19 audit fix: the strip host-set now matches PD_ORIGIN_HOST_RE exactly
      // (adds pixeldrain.net + pixeldra.in) — a .net/.in card that the bypass
      // canonicalization failed to rewrite kept its attachment disposition and
      // downloaded instead of playing.
      if (!isAlreadyProxied && PD_ORIGIN_HOST_RE.test(finalUrl.hostname) && finalUrl.searchParams.has('download')) {
        finalUrl = new URL(finalUrl.href);
        finalUrl.searchParams.delete('download');
      }

      // Task 197: pixeldrain cards ship through the bypass CDN wrapped in
      // /range-proxy (see the pdBypassTarget block comment above for the full
      // rationale: hotlink throttling + buffering on the player-direct class,
      // plus Range-inconsistent bypass nodes → deterministic wrapper). Runs
      // AFTER the gate check above (origin verdicts still decide life/death)
      // and BEFORE the seekGate block (seekGate is google-family-only —
      // googleTargetOf() returns null for these wrappers so the upgrade can
      // never strip them back to the flaky direct form). Also catches the
      // defensive case of a pixeldrain url arriving pre-wrapped in /proxy —
      // the range-proxy wrapper is strictly better (Range translation + the
      // same fetch path + fallback param).
      {
        let pd = null;
        if (finalUrl.pathname === '/proxy' || finalUrl.pathname === '/range-proxy') {
          const inner = finalUrl.searchParams.get('url');
          if (inner) {
            try { pd = pdBypassTarget(new URL(inner)); } catch { pd = null; }
          }
        } else {
          pd = pdBypassTarget(finalUrl);
        }
        if (pd) {
          const wrap = new URL('/range-proxy', ctx.hostUrl);
          wrap.searchParams.set('url', pd.bypass.href);
          wrap.searchParams.set('fallback', pd.origin.href);
          finalUrl = wrap;
          isAlreadyProxied = true;
          // The bypass CDN needs no Referer/UA hints; leaving source-set
          // pixeldrain Referers (moviesdrive pd mirrors set one) on a wrapper
          // card would only attach pointless proxyHeaders behaviorHints.
          urlResult.requestHeaders = undefined;
          this.logger.info(`StreamResolver: pixeldrain card routed via bypass CDN + range-proxy (Task 197 hotlink fix): ${pd.bypass.href}`);
        }
      }

      // Task 96: SeekGate upgrade — when the google-family target behind a
      // /range-proxy card has a cached 'seekable' verdict (upstream answered
      // 206 + Content-Range to the 1KB probe), ship the DIRECT url with
      // requestHeaders instead: the player's residential IP then gets
      // google's native 206 → TRUE fast seek (the pixeldrain/R2 class
      // behavior the user asked for). Without a verdict — or on 'linear' —
      // the card keeps today's /range-proxy 302 form byte-identically.
      // Runs BEFORE hasProxyHeaders is computed so the proxyHeaders
      // behaviorHints branch below engages (Task 49 pattern).
      if (isAlreadyProxied && finalUrl.pathname === '/range-proxy' && seekGate.verdictSync(finalUrl.href) === 'seekable') {
        const inner = finalUrl.searchParams.get('url');
        if (inner && /^https?:\/\//i.test(inner)) {
          finalUrl = new URL(inner);
          isAlreadyProxied = false;
          if (!urlResult.requestHeaders) {
            urlResult.requestHeaders = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };
          }
          this.logger.info(`StreamResolver: seekGate upgraded range-proxy card to direct 206 target (native seek): ${finalUrl.hostname}`);
        }
      }

      // Task 183: honest seekability label for the LINEAR google class.
      // Re-measured 2026-10-05: video-downloads.googleusercontent.com (the
      // moviesdrive/hubcloud GDrive final) still answers 200 + FULL body to
      // every Range form (header, &range= param) — the player cannot seek
      // inside those cards, and no proxy translation is possible from Render
      // (google stalls datacenter bodies, Task 62). When the cached verdict
      // says 'linear', flag meta.noSeek so buildTitle renders the existing
      // '⚠️ no seek' tag (the HubCloud non-seekable convention) and formatter
      // templates can read the same field. PURELY a label: nothing is dropped
      // (the Task 175 disable_direct toggle owns dropping via the same
      // verdict), the pixeldrain seekable siblings keep shipping alongside,
      // and a future google behavior change flips the verdict to 'seekable'
      // → the upgrade branch above rewrites the card and the tag disappears
      // on its own. No verdict yet (cold probe) → no tag (fail-open, same
      // contract as the Task 175 filter).
      else if (isAlreadyProxied && finalUrl.pathname === '/range-proxy' && seekGate.verdictSync(finalUrl.href) === 'linear') {
        urlResult.meta = { ...(urlResult.meta || {}), noSeek: true };
      }


      // Task 49: workers.dev file hosts (hubcloud final links, 4khdhub /
      // 4khdhub.one / hdhub4u family) now IP-GATE datacenter IPs — live-
      // measured 403 "Access Denied" (plain-text worker deny, not a CF block
      // page) from BOTH /proxy (server-side fetch) AND direct server-side
      // fetch, same day. Shipping via /proxy forces OUR blocked egress IP →
      // guaranteed-dead cards → "stuck on loading screen, nothing plays".
      // Fix (Task 48 fix5 semantics, peraspera precedent): ship DIRECT with
      // requestHeaders so the PLAYER's residential IP makes the request —
      // exactly what the real site's browser does. In-codebase precedent:
      // hubcloud PixelServer cards already ship direct+requestHeaders
      // (HubCloud.js) and play. Must run BEFORE hasProxyHeaders is computed
      // so the proxyHeaders behaviorHints branch below engages.
      if (!isAlreadyProxied && !urlResult.requestHeaders && /(^|\.)workers\.dev$/i.test(finalUrl.hostname)) {
        urlResult.requestHeaders = {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Referer': 'https://hubcloud.cx/',
        };
        this.logger.info(`StreamResolver: workers.dev card shipped direct+proxyHeaders (datacenter IP-gate class): ${finalUrl.hostname}`);
      }

      const hasProxyHeaders = !!urlResult.requestHeaders;
      // Route URLs through /proxy ONLY if they are known to fail with direct access.
      // Proxying everything causes "network connection was lost" on Render when
      // downloading large files — Render kills long-running proxy connections.
      // Only proxy CDNs that return "Connection reset by peer" to Stremio's player.
      // Task 49: workers.dev REMOVED from this list — those hosts are now
      // handled by the direct+proxyHeaders branch above.
      //
      // IMPORTANT: hakunaymatata.com is NOT in this list because VidLink uses
      // bcdn.hakunaymatata.com for direct MP4 streams that play fine without
      // proxy. MovieBox URLs (which DO need proxy) have requestHeaders set and
      // are handled by the hasProxyHeaders block below.
      const needsProxy = /valentine|fukggl|fileserver|animeheaven|pixel\.hubcloud|gpdl\.hubcloud|img1\.|ngcorp\.dad|valhallastream/.test(finalUrl.hostname);

      if (!isAlreadyProxied && !hasProxyHeaders && needsProxy
        // Task 110: sources can assert direct-play with meta.directPreferred
        // (castle's img1.*.com hosts answer 200 with any headers — the img1\.
        // pattern above exists for RiveStream's connection-reset Citadel).
        && urlResult.meta?.directPreferred !== true) {
        const proxyUrl = new URL('/proxy', ctx.hostUrl);
        proxyUrl.searchParams.set('url', finalUrl.href);
        // Add Referer for HubCloud CDN (pixel.hubcloud.cx → workers.dev redirect chain)
        if (/pixel\.hubcloud/.test(finalUrl.hostname)) {
          proxyUrl.searchParams.set('referer', 'https://hubcloud.cx/');
        }
        finalUrl = proxyUrl;
      }

      // Task 176: hakunaymatata Referer gate — MEASURED 2026-10-04: bcdnxw
      // answers 429 headerless but 206 video/mp4 instantly with the source's
      // Referer from a DATACENTER IP, so the gate is Referer-based, not
      // IP-based. The old /proxy wrap here (added for the 429 era) routes
      // every user through the addon's shared egress IP — which the CDN now
      // rate-limits (429/426 measured on prod for BOTH moviebox and vidlink
      // cards) — while the player's own IP + behaviorHints.proxyHeaders makes
      // exactly the request the real site's browser makes. Ship direct with
      // the source's requestHeaders (already on urlResult) — same measured
      // contract as the workers.dev direct+proxyHeaders branch above.
      if (!isAlreadyProxied && hasProxyHeaders && /hakunaymatata/.test(finalUrl.hostname)) {
        this.logger.info(`StreamResolver: hakunaymatata MP4 shipped direct+proxyHeaders (referer gate, Task 176): ${finalUrl.hostname}`);
      }

      // Task 153: VidLink's bcdn/hbcdn.hakunaymatata.com stopped accepting
      // HEADERLESS requests — measured live 2026-10-01: a freshly-minted
      // VidLink card answered 428 "Forbidden" from prod AND sandbox vantages,
      // while Referer-bearing requests moved past the gate (the old "plays
      // fine without proxy" assumption above is stale).
      // Task 176: ship DIRECT + proxyHeaders{Referer: vidlink.pro} instead of
      // the /proxy wrap — the shared addon egress IP is now 429-rate-limited
      // by the CDN (measured on prod) while the player's own IP with the
      // Referer rides past the same gate the moviebox branch above relies on.
      // Task 177 REGRESSION FIX on the Task 176 branch: the original regex
      // pinned the exact labels (bcdn|hbcdn), but the CDN rotates label
      // suffixes — bcdnxw.hakunaymatata.com is measured shipping in prod
      // (6 samples in task143/task62 audit captures) and the Task 176 commit
      // message itself names bcdnxw as the gate-active host. A vidlink card
      // landing on bcdnxw matched NEITHER this branch (label mismatch) NOR
      // the moviebox branch above (VidLink sets no requestHeaders) → shipped
      // bare headerless → the measured 429 → dead/loading cards. Any
      // *.hakunaymatata.com subdomain now gets the Referer + browser UA
      // (the moviebox branch 1750 already keys on the bare domain match).
      if (!isAlreadyProxied && !hasProxyHeaders && /(^|\.)[a-z0-9-]*hakunaymatata\.com$/i.test(finalUrl.hostname)) {
        urlResult.requestHeaders = {
          ...(urlResult.requestHeaders || {}),
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Referer': 'https://vidlink.pro/',
        };
        this.logger.info(`StreamResolver: vidlink hakunaymatata MP4 shipped direct+proxyHeaders (referer gate, Task 176/177): ${finalUrl.hostname}`);
      }

      // Task 98: custom name/description formatting + stream grouping.
      // group_by renames the card's bold first line so the player clusters
      // cards visually: 'provider' → the source label (all cards from one
      // source share a name); 'quality' → the resolution label (all cards of
      // one resolution share a name). The custom formatter templates, when
      // set, override name/description entirely (fields from urlResult.meta;
      // a REAL engine throw fail-opens below — the formatter.cjs era is gone,
      // this is the AIOStreams port in ./aioformatter).
      // Task 134: Stremio clusters cards by EXACT name equality, so grouping
      // must own the final name line: ① provider groups use the bare source
      // label (the old "Label · sub" form split one source into several
      // clusters — the tooltip promises ONE group per source); ② the grouped
      // label is re-applied AFTER the formatter runs — templates that render
      // {stream.name}/{stream.provider} stay byte-identical, while any other
      // template keeps its formatted description but yields the name line to
      // the grouping toggle (otherwise a per-card-varying template silently
      // defeats the clustering the user explicitly switched on).
      // Task 648 — the card's subtitle merge now runs BEFORE the formatter.
      // The Task-49 comment below claims the universal engine tracks ride
      // "meta.subtitles, attached above on the full path" — measured live
      // (Inception cards): that attach NEVER existed. The formatter's
      // toParsedStream read source-provided tracks only, so every card whose
      // source ships no subs rendered the owner's "No subtitles" template
      // branch ("🫣 No subtitles") while the SAME card shipped 48 engine
      // tracks on the wire (measured: 22/22 Antarctica cards, 48 tracks each,
      // all titled "No subtitles"). The tracks were always playable — the
      // card face lied about them. Restoring the documented attach: merge
      // ONCE here (source-provided tracks keep priority), stamp meta so the
      // formatter's {stream.subtitles}/{stream.subbed} see the real roster,
      // and reuse the same array at the wire-assembly site below.
      const mergedCardSubs = mergeCardSubs(urlResult.meta?.subtitles, subsState.value, ctx);
      if (mergedCardSubs.length > 0 && urlResult.meta) {
        urlResult.meta = { ...urlResult.meta, subtitles: mergedCardSubs };
      }

      let builtName = this.buildName(urlResult);
      let builtTitle = this.buildTitle(urlResult);
      if (ac && ac.hasAny) {
        const meta = urlResult.meta || {};
        let groupLabel = null;
        if (ac.groupBy === 'provider' && meta.sourceLabel) {
          groupLabel = String(meta.sourceLabel);
        } else if (ac.groupBy === 'quality') {
          const h = Number(meta.height) || 0;
          if (h > 0) groupLabel = h >= 2160 ? '4K' : h >= 1440 ? '1440p' : h >= 1080 ? '1080p' : h >= 720 ? '720p' : h >= 480 ? '480p' : 'SD';
        }
        if (groupLabel) builtName = groupLabel;
        if (ac.formatterName || ac.formatterDescription) {
          // Task 382: the REAL AIOStreams engine (src/utils/aioformatter —
          // ported byte-identically from Viren070/AIOStreams, differential-
          // proven). The card's meta becomes the reference's ParsedStream via
          // toParsedStream; the templates render through CustomFormatter —
          // the exact class the reference's createFormatter builds for a
          // custom formatter. Unknown tokens / wrong-type modifiers render
          // the reference's INLINE error markers (same-to-same error law);
          // an engine throw fail-opens to the native text exactly like the
          // reference's stream pipeline.
          try {
            const userData = toUserData({ config: ac, addonName: ADDON_LABEL });
            const formatterContext = toFormatterContext(catalogueMeta || {}, {
              userData,
              addonName: ADDON_LABEL,
              requestType: type,
              requestId: typeof id === 'object' ? (id.id || id) : id,
              requestSeason: typeof id === 'object' && id ? id.season : undefined,
              requestEpisode: typeof id === 'object' && id ? id.episode : undefined,
            });
            const parsedStream = toParsedStream(meta, {
              url: finalUrl.href,
              addonName: ADDON_LABEL,
              addon: {
                name: ADDON_LABEL,
                presetId: 'phoenix',
                manifestUrl: `${ctx.hostUrl.origin}/manifest.json`,
              },
              config: ac,
              serverIdentity: cardHelpers.deriveServerIdentity(meta, finalUrl.href),
            });
            const { CustomFormatter } = require_('./aioformatter/custom.js');
            const formatted = new CustomFormatter(ac.formatterName || '', ac.formatterDescription || '', formatterContext).format(parsedStream);
            builtName = formatted.name;
            builtTitle = formatted.description;
          } catch (e) {
            // fail-open to the native card — same contract as the reference's
            // stream pipeline when a formatter errors
            this.logger?.warn?.(`StreamResolver: formatter fail-open: ${e?.message || e}`);
          }
        }
        // Task 134: grouping owns the name line AFTER the formatter too —
        // a template that varies the name per card (anything not rendering
        // {stream.name}/{stream.provider}) would otherwise defeat the exact
        // name equality Stremio clusters by.
        if (groupLabel) builtName = groupLabel;
      }

      // Task 370: ONE derivation for the wire stamp — the same value
      // {stream.server} renders on our cards rides behaviorHints.indexer so
      // AIOStreams' {stream.indexer} (its only structured string channel fed
      // by an external addon) shows the server (FSL/Pixeldrain/Mega/…).
      const wireServer = cardHelpers.deriveServerIdentity(urlResult.meta, finalUrl.href);
      // Task 525 — the wire FILENAME channel. Nuvio's badge engine
      // (NuvioMobile features/streams/StreamBadgeRules.kt
      // badgeMatchCandidates) lists stream.behaviorHints.filename as a
      // FIRST-CLASS regex candidate — the one template-independent
      // release-text field an addon can stamp — and AIOStreams (the
      // formatter engine's own reference, transformers/stremio.ts) stamps
      // behaviorHints.filename on every wire stream for exactly this
      // reason. We never did: production census 0/77 cards carried it, so
      // badge regexes only saw the template-rendered name/title text —
      // the small-caps ★ battery (ʜʏʙʀɪᴅ) and the middle-dot separators
      // (TrueHD · 7.1) defeated every plain-ASCII release-grammar pattern
      // (hybrid / remastered / uncensored / TrueHD…7.1 / REMUX …), which
      // is why badges lit for other addons on the SAME sources (their
      // filename channel) but not ours. The stamp reuses the adapter's
      // {stream.filename} derivation byte-for-byte (meta.filename →
      // meta.releaseName, STR semantics, 300 cap) — no drift between what
      // a template renders and what badges match; cards whose release
      // channel is the honest void (hash/technical URLs — the Task 524
      // guards) invent NOTHING. Zero added latency: one sync field read
      // at card assembly. (Task 526 refines the honest-void arm below:
      // the card's OWN release text — never invented — completes the
      // chain, AIOStreams getFilename semantics.)
      const str300 = (v) => {
        if (v === undefined || v === null) return '';
        const s = String(v);
        return s.length ? s.slice(0, 300) : '';
      };
      // Task 526 — the reference's full filename chain. AIOStreams
      // getFilename (parser/streams.ts) does NOT stop at the addon-provided
      // filename: when the stream carries none, it DERIVES one from the
      // card's own text ("stream.description || stream.title", best
      // grammar-bearing line, leading emoji trimmed) and stamps THAT — so
      // every reference stream ships a grammar-bearing filename channel even
      // when the URL is a signed/grammar-void direct file. We stopped at
      // meta.releaseName (the Task 524 URL-filename guard), so the
      // uhdmovies-class cards (googleusercontent signed URLs — the honest
      // void) shipped NO filename and their only badge candidates were the
      // middle-dot rendered title — where the gist's codec-adjacent patterns
      // (ch-71: `(codec)[\s._-]*[7-8][. ][01]`, the owner's measured 7.1
      // filter) can never match (`TrueHD · 7.1` breaks adjacency at the
      // U+00B7). The card's RAW meta.title — the scraper's own release text
      // the parse consumed — preserves the site's own separators ("TrueHD
      // Atmos 7.1" matches ch-71) and every other real token; matching on it
      // lights exactly the badges the release text honestly carries, the
      // same set AIOStreams lights on the SAME sources. Nothing invented:
      // the text is the card's own parse-and-display source, and the
      // leading-emoji trim is AIOStreams' own derivation rule. Display is
      // untouched (behaviorHints.filename is match-only in Nuvio —
      // StreamBadgeRules candidates + FilenameEpisodeMatcher — never
      // rendered) and Stremio ignores the key.
      const derivedTitleFilename =
        typeof urlResult.meta?.title === 'string'
          ? urlResult.meta.title.replace(/^\p{Emoji_Presentation}+/gu, '').trim()
          : '';
      const wireFilename =
        str300(urlResult.meta?.filename) ||
        str300(urlResult.meta?.releaseName) ||
        str300(derivedTitleFilename);
      // Task 528 — the GRAMMAR LINE rides the TITLE, not the description.
      // REVERTS the Task 527 description stamp — MEASURED display regression
      // on the owner's real app (luqmanfadlli/NuvioMobile-Enhanced, the fork
      // the owner runs — verified via its own StreamParser/StreamCard):
      // StreamParser.kt:45 parses `description = obj.string("description")
      // ?: obj.string("title")` and StreamCard renders that as the card's
      // SUBTITLE body — so stamping description = filename REPLACED the
      // template-rendered multi-line format text (quality / audio / subs /
      // size / Source lines — the owner's own template face) with the raw
      // filename on EVERY filename-bearing card. The 527 rationale (badge
      // reach for app builds predating the behaviorHints.filename channel)
      // is preserved by moving the SAME honest grammar to the TITLE: the
      // fork's badgeMatchCandidates (StreamBadgeRules.kt:271, verified at the
      // owner's pinned enhanced-branch commit 93893a4) lists name, title AND
      // description individually — each string regex-searched whole — so a
      // grammar-bearing title reaches every build class, and the rendered
      // card GAINS the release-name line the reference addons show (display
      // richer, never thinner). Stremio: the description key returns to
      // absent (its rows render name + description; title is not rendered
      // for URL streams) — byte-identical to the long-standing pre-527 wire.
      // Honest-void guarded: no filename channel → no append. The append is
      // skipped when the render already carries the filename text (exact
      // substring guard — a generic template may render {stream.filename}).
      // Task 543 (owner: "remove the chip formatter engine … only use our own
      // formatter engine … make it work same to same like aio streams formatter
      // engine, which was working perfectly before implementing the chip repos
      // stream badge" + the white-circled full-filename screenshots IMG_5590/IMG_5584).
      // THE REFERENCE WIRE, read at AIOStreams HEAD this session
      // (packages/core/src/transformers/stremio.ts convertParsedStreamToStream):
      // it stamps { name: formatted.name, description: formatted.description,
      // behaviorHints: { …, videoSize, filename: stream.filename } } — the
      // formatted face is the ONLY visible text and the raw filename rides
      // behaviorHints.filename (match-only) — the reference NEVER appends the
      // filename to the visible name/description. The Task-528 append below
      // deviated exactly there: on every filename-bearing card whose template
      // does not render {stream.filename} it shipped the raw release name as a
      // visible extra line UNDER the template face (the owner's white circle —
      // the configure-UI preview never showed that line, so the real card
      // disagreed with its own preview). THE LAW NOW: a formatter-configured
      // card renders the template face ALONE — same-to-same with the reference
      // addon and with the preview. The append stays for NATIVE (unconfigured)
      // cards byte-identically (their old-build badge reach is unchanged).
      // BADGE GRAMMAR IS UNTOUCHED ON EVERY CARD: behaviorHints.filename below
      // keeps stamping the same wireFilename (the fork's StreamBadgeRules reads
      // it as a first-class candidate — the Task-525 battery B proves badges
      // light from the filename candidate ALONE), so no badge can dim. This
      // amends the Task-528 note above for the template-configured case only.
      const templateConfigured = !!(ac && (ac.formatterName || ac.formatterDescription));
      const grammarLine = templateConfigured ? '' : wireFilename;
      const titleForWire =
        grammarLine && (!builtTitle || !builtTitle.includes(grammarLine))
          ? `${builtTitle ? builtTitle + '\n' : ''}${grammarLine}`
          : builtTitle;
      // Task 526 — the SIZE channel must be an INTEGER. NuvioMobile
      // StreamParser.kt decodes behaviorHints.videoSize as a Kotlin Long
      // (`longOrNull ?: contentOrNull.toLongOrNull()`); a fractional JSON
      // number (the 2Peckle 22.45 GB → 24105503948.8 class) decodes to null
      // and StreamBadgeChip's size badge (`videoSize ?: return`) silently
      // disappears while every integer-size card renders it (owner's
      // IMG_5530: same app, same wire path, 2Peckle badgeless / UHDMovies
      // intact). The parse-side sources are rounded at their writers (Task
      // 526: Peckle parseSize, enrichMeta §7); this round at the ONE wire
      // writer covers any remaining float producer. NaN-safe: only finite
      // numbers stamp.
      const wireBytes = urlResult.meta?.bytes;
      const wireVideoSize = Number.isFinite(wireBytes) ? Math.round(wireBytes) : null;
      const stream = {
        // Task 650 — WATCH-AGAIN IDENTITY ROTATION: the /dl URL is a
        // deterministic base64 payload, so players that key playback progress
        // by URL kept resuming a fully-watched movie at its stored END position
        // forever ("fully watched, cannot watch again"). A per-boot epoch rides
        // as an IGNORED query param: the URL identity rotates on every
        // boot/redeploy (stale end-progress stops matching → the title is
        // watchable again), while within one boot the URL is stable so normal
        // resume keeps working. The /dl handler resolves from the decoded
        // payload only — the param never touches resolution or caches.
        ...(urlResult.isExternal
          ? { externalUrl: (/\/dl\//.test(String(finalUrl.href)) ? `${finalUrl.href}${finalUrl.href.includes('?') ? '&' : '?'}wb=${BOOT_EPOCH}` : finalUrl.href) }
          : { url: (/\/dl\//.test(String(finalUrl.href)) ? `${finalUrl.href}${finalUrl.href.includes('?') ? '&' : '?'}wb=${BOOT_EPOCH}` : finalUrl.href) }),
        name: builtName,
        // Task 528 — the grammar line (the SAME honest value the
        // behaviorHints.filename channel carries — see the derivation above)
        // rides the title's tail: the Nuvio forks render `description ?:
        // title` as the card body, so the template face AND the release text
        // both display, and every badge-build class gets a grammar-bearing
        // candidate. No description key is stamped (Task 528 revert — the
        // fork renders description INSTEAD of title, which replaced the
        // template face with the raw filename on 1.9.328).
        title: titleForWire,
        // Task 147: exact per-source attribution for end-to-end audits — the
        // display name/title lines are provider-formatted and often omit the
        // source label entirely, which made every per-source census
        // title-guessing. Stremio ignores unknown fields; diagnostic only.
        _src: urlResult.meta?.sourceId || null,
        behaviorHints: {
          // Task 650 — bingeGroup chains SERIES episodes (Stremio auto-next-
          // episode). Stamping ONE shared group on every stream of a MOVIE made
          // group-parsing players (the owner's app) assemble all same-group
          // streams into ONE multi-"chapter" playlist; the failed stream-cycling
          // of the stuck-loading era then stored END-of-playlist progress and
          // the movie showed fully watched (the owner's "Chapter 24" UI,
          // "cannot watch again"). Movies have nothing to binge — omit the
          // group; series keep the documented episode chain.
          ...(type === 'series' ? { bingeGroup: `phoenix-${urlResult.meta?.sourceId}-${urlResult.meta?.extractorId}` } : {}),
          ...(urlResult.format !== Format.mp4 && urlResult.notWebReady !== false && { notWebReady: true }),
          ...(urlResult.requestHeaders && {
            notWebReady: true,
            proxyHeaders: { request: urlResult.requestHeaders },
          }),
          ...(wireVideoSize && { videoSize: wireVideoSize }),
          // Task 370: the derived server identity rides behaviorHints.indexer
          // — the ONE structured string channel AIOStreams reads from an
          // external addon (parser/streams.ts getIndexer:
          // stream.behaviorHints?.indexer first, description-emoji fallback
          // second). {stream.indexer} inside AIOStreams then renders exactly
          // what {stream.server} renders here (FSL / Pixeldrain / Mega /
          // HubCloud / …), and the cross-addon export maps
          // {stream.server}→{stream.indexer} so the owner's server line stays
          // visible after import. Same derivation both surfaces
          // (formatter.deriveServerIdentity) — no drift. Stremio ignores the
          // extra key; AIOStreams' keyword matching may see it, which is the
          // same class as its native indexer labels.
          // Task 526 — suppress the indexer stamp when the derived server
          // identity IS the source's own label: the owner's IMG_5530 2Peckle
          // card rendered Nuvio's "Source {addonName} {indexer}" line as the
          // doubled "Source 2Peckle 2Peckle" (indexer "2Peckle" + addon name
          // "2Peckle"), while KatDrama's real server (FSL ≠ KatDrama) rendered
          // correctly as "Source KatDrama FSL". The stamp exists to surface a
          // DIFFERENT server identity (FSL / Pixeldrain / Mega / HubCloud);
          // when the funnel's own label won, the addon name already displays
          // the same string — the duplicate carries zero information on any
          // client. Real server identities are untouched.
          ...(wireServer
            && String(wireServer).toLowerCase() !== String(urlResult.meta?.sourceLabel || '').toLowerCase()
            && { indexer: wireServer }),
          // Task 525 — the template-independent badge channel (see the
          // derivation above): Nuvio's badge engine matches release
          // grammar straight off the real filename, no format template
          // involved. Stremio ignores the extra behaviorHints key.
          ...(wireFilename && { filename: wireFilename }),
        },
        // Subtitles pass-through — Task 49: EVERY card from EVERY source gets
        // the same subtitle providers. Source-provided tracks (NikaStream,
        // AniSuge, atlantic) keep priority; the universal keyless layer
        // (fetched in parallel at resolve start) fills in the rest — deduped
        // by base language, capped at 48. Task 648: the merge now runs ONCE
        // at card-build start (above, before the formatter) so the card face
        // and the wire agree — this site reuses that same array.
        // r19 (user): subtitles_disabled NO LONGER gates this merge — the
        // toggle only turns off the keyed provider search; keyless +
        // source-provided tracks always ship.
        ...(mergedCardSubs.length > 0 ? { subtitles: mergedCardSubs } : {}),
      };
      streams.push(stream);
    // r19: closes the per-card try — a throw inside the body drops THIS card
    // and moves to the next urlResult instead of killing the whole resolve.
    } catch (cardErr) {
      // Task 637-r2: the drop reason rides the telemetry, not just stdout.
      const reason = String(cardErr?.message || cardErr || 'unknown').slice(0, 120);
      buildStats.dropped++;
      buildStats.dropReasons[reason] = (buildStats.dropReasons[reason] || 0) + 1;
      this.logger.warn(`card build failed for ${urlResult?.url?.hostname || urlResult?.url?.href?.slice(0, 60) || 'a card'} (${reason}) — card dropped`);
    }
    }

    buildStats.streamsOut = streams.length;
    this._lastBuildStats = buildStats;

    // Task 640: the measured post-cut sample — the reserve's feedback input.
    // Recorded ONLY for late-firing gates on >15s installs (early ships finish
    // before the line and would dishonestly shrink the reserve; ≤15s budgets
    // keep the exact static semantics and never feed the window). delta = how
    // much of the pipeline ran PAST the planned line (gate lateness + phases +
    // build) — the next resolve's reserve must cover its p90. Window bounded
    // 24; garbage deltas rejected.
    if (!allSettled && lateShipFired && CLIENT_BUDGET_MS > 15000) {
      try {
        const delta640 = Date.now() - (resolveT0 + HARD_SHIP_MS);
        if (Number.isFinite(delta640) && delta640 >= 0 && delta640 < 120000) {
          const arr640 = this._hardShipPostCutMs || (this._hardShipPostCutMs = []);
          arr640.push(delta640);
          if (arr640.length > 24) arr640.splice(0, arr640.length - 24);
        }
      } catch { /* telemetry only — never block the response */ }
    }

    this.logger.info(`Returning ${streams.length} streams`);

    // Task 245: the response contract now carries the per-resolve telemetry
    // (minTtlMs for the Cache-Control decision, sourceTimings for /debug/
    // stream, partial for the starved-response cache hint) so concurrent
    // resolves of different configs can never read each other's instance
    // state. Instance stashes remain for backward compatibility.
    resolvePartial = !allSettled;
    this._lastResolveWasPartial = resolvePartial;
    // run-5 hardening (residual "timer clear"): the write-through debounce
    // timer no longer outlives the request that created it — the pending
    // buffer flushes NOW (timer cleared first), so nothing depends on a
    // later tick and a spin-down can't drop the tail writes.
    try { flushDbWrites(); } catch { /* store is fail-open */ }
    return { streams, minTtlMs, partial: resolvePartial, sourceTimings, buildStats };
  }

  buildUrl(urlResult) {
    if (urlResult.isExternal) return { externalUrl: urlResult.url.href };
    return { url: urlResult.url.href };
  }

  buildName(urlResult) {
    return buildNativeName(urlResult);
  }

  buildTitle(urlResult) {
    return buildNativeTitle(urlResult);
  }
}

// Test-only hook: mergeCardSubs is the smallest complete unit of the per-card
// subtitle merge (own passthrough + provider label/lang fills + dedupe +
// 48 cap). Exported so the unit suite can drive it directly (same precedent
// as SourceMonitor.probeSource).
export { mergeCardSubs };
