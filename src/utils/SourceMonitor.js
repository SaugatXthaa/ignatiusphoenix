// src/utils/SourceMonitor.js
//
// Task 98 — REAL-TIME SOURCE STATUS MONITOR.
//
// WHY: the Task 90 /status page is PASSIVE — it only reports what real user
// traffic already produced, so an unrequested source shows "no recent
// requests" forever. The configure UI (same-to-same with the reference
// addon) shows a live up/down dot for EVERY source, and the user explicitly
// demanded "same status for all sources with real time status, not wrong and
// incorrect data". That needs an ACTIVE monitor: a background prober that
// exercises every source on a schedule and records the honest outcome.
//
// HOW (the reference /api/status contract, reimplemented on our machinery):
//   - one source probed at a time (concurrency 1) with a gap between probes,
//     so the whole 67-source sweep takes ~25 min and per-probe load is a
//     single scrape — the same weight as one user opening one title.
//   - each probe calls source.handleInternal() directly (scrape stage only —
//     the same definition the Task 78 per-source audit and the /debug/source
//     route use; extraction is downstream of a successful scrape) with a
//     35s race cap, on a rotating probe title.
//   - probe titles: a movie for movie-capable sources (rotated per sweep for
//     diversity), an anime episode for the anime-only set (rotated too).
//     Series-capable sources get the movie too (they are all movie+series
//     scrapers here). An empty FIRST probe gets ONE second-chance probe with
//     the next title in the rotation before "down" is recorded — per-title
//     catalog gaps must not paint a working source as down.
//   - verdicts: up = scrape returned >=1 result within the cap; down =
//     empty / timeout / error on both attempts. responseTimeMs = scrape
//     duration. lastCheck = ISO timestamp. error = short error string.
//   - a sweep keeps going across "sweep changed" boundaries; the monitor is
//     strictly sequential so it can never stack load.
//
// SAFETY RULES (Task 90 heritage, adapted):
//   - probes run in the BACKGROUND only; they never touch the user request
//     path. Each probe is one scrape — the addon already does dozens per
//     real user resolve.
//   - memory is bounded: one fixed-shape record per source, counters only.
//   - the monitor NEVER writes into the per-source result caches' invalidation
//     machinery — handleInternal is the cache-bypassing stage, identical to
//     /debug/source (Task 38 precedent).
//   - probes yield to playback: the Task 54 playback-priority gate is honored
//     by waiting while a stream is actively serving (checked between probes).
//   - disabled via PHOENIX_SOURCE_MONITOR=0 (off switches are load-bearing in
//     every background subsystem here — EgressWatch/cacheKeeper precedent).

import { ImdbId } from './id.js';
import playbackGate from './playbackGate.cjs';
// r34: durable snapshot store (Turso) — cold boots restore last-known statuses
// instead of serving a wall of UNKNOWN for the whole first sweep (img_5214).
import monitorStore from './monitorStore.cjs';

const PROBE_TIMEOUT_MS = 35_000;   // same per-probe cap as /debug/source (Task 38)
const GAP_BETWEEN_PROBES_MS = 25_000; // per-worker gap — avg load stays ~one scrape/8s at the default pool
const MAX_ERROR_LEN = 160;

// Task 360 (user order: "fix status page to show real and correct reports for
// all sources without making any mistakes"): the probe ctx used a fake
// `https://source-monitor.local` hostUrl — PRIVATE under the Task-253 host
// policy — so every source that wraps cards into THIS ADDON's own origin
// (atlantic's /proxy wrapArtemis, videasy's /dl cards, imdbplay's /proxy wrap,
// the katdrama/moviesmod/rogmovies gofile finals, gogo's sec-class wraps) had
// EVERY card silently dropped at the Task-343 ship boundary (non-public URL
// refused). Production evidence: atlantic read 0/51 sweeps for 13h while the
// same titles delivered 3/3 through /debug/source (real origin) from the SAME
// egress. The probe now uses the deployment's REAL public origin — identical
// to what a real /stream request carries — so wrapped cards survive the same
// boundary they pass for real users. Local/dev fallback is a public-SHAPED
// placeholder (.invalid is not in the private-host list; only ever counted,
// never fetched).
function probeHostUrl() {
  const env = String(process.env.RENDER_EXTERNAL_URL || '').trim();
  if (env) { try { return new URL(env); } catch { /* fall through */ } }
  return new URL('https://status-probe.phoenix.invalid');
}

// User 2026-10-15: the live re-check sweep took 7-8 minutes on Render and
// that rhythm is too slow to be useful. Probes are I/O-bound scrapes — a
// small worker pool cuts the wall time proportionally without stacking
// meaningful load (a real user resolve already scrapes dozens of sources
// concurrently; the pool's average is still a fraction of one resolve).
// Background: 3 workers × 25s per-worker gap. Forced re-check: 5 workers ×
// 1.2s gap and a 15s per-probe cap (a source that cannot answer the live
// check in 15s is failing it; the 35s background cap keeps its fuller
// semantics). Both env-tunable, defaults measured safe on Render free tier.
const BACKGROUND_SWEEP_CONCURRENCY = Math.max(1, Number(process.env.PHOENIX_SWEEP_CONCURRENCY) || 3);
const FORCED_SWEEP_CONCURRENCY = Math.max(1, Number(process.env.PHOENIX_FORCED_SWEEP_CONCURRENCY) || 5);
const FORCED_PROBE_TIMEOUT_MS = Math.max(5_000, Number(process.env.PHOENIX_FORCED_PROBE_TIMEOUT_MS) || 15_000);

// ── Task 299: configured-patience adoption ──
// The scheduled probe cap used to be the fixed 35s Task-38 background cap no
// matter what the user configured in the Playback tab — a source that answers
// inside the USER'S configured Load timeout (e.g. imdbplay at ~36.7s under a
// 45s "Patient" install) was painted "Probe timed out"/down on the status
// page while working in that user's app (measured on prod 2026-10-19: animo
// + imdbplay both timeout-flagged at the 35s cap under the user's 45s
// config). The /stream route reports every active install's configured
// budget here; the SCHEDULED probe cap rides at max(35s, configured) so the
// status page asks "can this source deliver within the user's patience"
// instead of a hardcoded constant. Multi-tenant honesty: the ceiling is the
// LATEST active configured budget (single-user deploys = exactly their own
// patience); a shorter-budget install still gets its own shorter response
// budget — this only widens what the monitor is willing to WAIT, never what
// the resolver serves. Forced re-checks KEEP their 15s cap (the
// user-triggered live check must stay minutes-short — the 2026-10-15
// sweep-speed order) and env overrides still win.
let configuredProbeCeilingSec = null;
export function noteConfiguredBudgetSec(sec) {
  // Round FIRST, then window-check — a fractional 45.4s report must clamp to
  // 45, not be rejected as out-of-window (45.4 > 45 before rounding).
  const n = Math.round(Number(sec));
  configuredProbeCeilingSec = Number.isFinite(n) && n >= 5 && n <= 45 ? n : null;
}
const scheduledProbeTimeoutMs = () =>
  Math.max(PROBE_TIMEOUT_MS, (configuredProbeCeilingSec | 0) * 1000);

// ── Task 188: LONG-WINDOW FLUCTUATION TRACKING ──
// The user asked for "longer tracking monitoring for the status fluctuation
// observer": the Task 98 monitor kept only the LATEST verdict per source
// (plus streak counters), so availability churn — the pixeldrain-class flip
// pattern, verhdlink's 000/200 flapping — was
// invisible beyond one sweep. Every probe outcome now appends a fixed-shape
// entry to a per-source ring; the /status page, /api/status and the new
// /debug/monitor-history dump expose uptime% + up↔down flip counts over the
// retained window.
//
// Window math: 480 entries at the ~28-min background sweep cadence ≈ 9-10
// days of continuity per boot (Render free-tier redeploys reset it — honest
// in-memory telemetry, same trade-off as every counter here; the dump
// endpoint lets a session archive snapshots externally to bridge redeploys).
// Forced-sweep probes append too, marked k:'f' so time-compressed runs are
// distinguishable in the raw dump (they do not inflate the cadence math).
// Memory bound: 69 sources × 480 × ~80B ≈ 2.6MB worst case, fixed-shape.
const HISTORY_MAX = 480;

// ── Task 316: MULTI-TITLE STATUS CHECKS (user order) ──
// "make all the sources check streams for at least 4 to 5 movies and series,
// and for animes also at least 4 to 5 movies animes, series animes. Only
// show down if none of the 4 to 5 titles get any streams or the site is
// fully down." The one-title-per-sweep probe (Task 98 heritage) painted
// honest catalog gaps as DOWN — the screenshot class: CinebyRocks "No
// results" on a Hacksaw Ridge probe while the site delivers on other
// titles. Every source is now probed with a BASKET of titles per sweep:
//   general sources        → 3 movies + 2 series episodes (5 probes)
//   anime-capable sources  → the 5 above + 2 anime series + 1 anime movie (8)
//   anime-only sources     → 3 anime series + 2 anime movies (5)
// Task 566 (user 2026-11-15, screenshots): the anime-CATALOG sources that are
// NOT in the Task-69 anime-only registry set still rode the general basket —
// the owner's status page showed AniSnatch (an anime-only site) tested against
// Shawshank/RRR/Hacksaw Ridge/Stranger Things/The Office (0/8 → down) and
// AnimeSalt's row full of movie chips. Those sources now ride the anime-only
// basket too (ANIME_STATUS_SOURCE_IDS below) — STATUS SECTION ONLY: resolver
// scheduling is deliberately untouched because their general lanes are
// measured-real (gotaku delivers hardsub live-action catalog entries —
// Hacksaw Ridge (2016) card inspected 2026-11-15; animesalt's series lane
// delivers general series — Stranger Things S1E1 card on prod). Flipping
// animeOnly=true would have cut both (the Task-69 movie skip), so the
// anime-only status basket is a monitor-internal classification.
// Probes run in parallel (I/O-bound scrapes — the same weight as one real
// user resolve, which scrapes every source concurrently). Verdict: UP if ANY
// title delivers; DOWN only when the WHOLE basket comes back empty (with the
// Task 174 two-sweep grace for previously-working sources). Per-title
// results ride testedMovies/workingMovies to the status page.

// Probe titles (movie) — rotated every sweep for diversity. These are the
// same titles the Task 78 audit used, chosen because nearly every source in
// the registry carries them (mainstream + a regional + a classic).
const MOVIE_PROBES = [
  { raw: 'tt15239678', label: 'Dune 2' },
  { raw: 'tt1375666', label: 'Inception' },
  { raw: 'tt0111161', label: 'Shawshank' },
  { raw: 'tt8178634', label: 'RRR' },
  // Task 174: wider rotation — multi-hop scrapers with narrow catalogs
  // (e.g. multishows carries neither Inception nor Dune 2) were painted
  // "down" by the 4-title rotation despite delivering on titles they DO
  // carry. All additions delivery-proven mainstream movies (TMDB-verified
  // external ids).
  { raw: 'tt2119532', label: 'Hacksaw Ridge' },
  { raw: 'tt10872600', label: 'Spider-Man NWH' },
];
// Anime-only sources are episode scrapers (Task 61 resolver truth) — they
// get an anime episode. ROTATED per sweep (same policy as the movie probes):
// a single fixed title painted sources with honest catalog gaps as "down"
// (production-measured: animeflix returns 0 on the JJK probe but delivers
// Frieren — a catalog gap, not an outage). Both ids are delivery-proven:
// 127532 = 17/19 anime-only sources delivered on the Task 98 boot sweep;
// 209867 (Frieren S2E1) = Task 61/78 audit probe.
// User 2026-10-15 ("Start gogoanime Frieren-S1"): gogoanime.by has PRUNED
// all Frieren pages (S1 AND S2 — episode URLs 301-home or serve the generic
// 142KB no-player shell; measured live), so the old rotation zeroed on gogo
// every sweep and the healthy source read "down". Rebuilt the rotation from
// measured prod deliveries (2026-10-15 /debug/source through the full chain):
//   Sword S2E2 (134667:2:2) — gogoanime 1 card @8.0s, hianime 2, animekai 1
//   Solo Leveling S1E1 (127532:1:1) — hianime 2, animekai 2, anipm 3 (label
//     fixed: the id was mislabeled "JJK S1E1" since Task 98)
//   Frieren S2E1 (209867:2:1) — animeflix/animesuge 2 cards; gogo pruned it,
//     kept for source diversity (Task 174 fallback covers gogo)
const ANIME_PROBES = [
  { raw: 'tmdb:134667:2:2', label: 'Sword S2E2', type: 'series', tmdb: 134667 },
  { raw: 'tmdb:127532:1:1', label: 'Solo Leveling S1E1', type: 'series', tmdb: 127532 },
  { raw: 'tmdb:209867:2:1', label: 'Frieren S2E1', type: 'series', tmdb: 209867 },
  // Task 569b (measured 2026-11-15): gogoanime.by re-branded its series
  // slugs (…-gogoanime-online) + AJAX-episode-list theme and PRUNED its
  // S1-era pages — Solo Leveling S1E1 / Sword S2E2 / Frieren S2E1 all
  // honestly zero on gogo (the domain did NOT change; the adapter fix rides
  // in Gogo.js). The S2 page (Arise from the Shadow) is live and DELIVERY-
  // PROVEN through the full fixed chain: tmdb:127532:2:1 → 3 direct cards
  // (:7331 e2e, search → new slug → category bridge → episode page →
  // blogger 720p). Pin follows the Task-174 doctrine (delivery-proven only)
  // and the Task-301 per-class precedent — the anime-only basket regains a
  // title the rebranded gogo catalog actually carries.
  { raw: 'tmdb:127532:2:1', label: 'Solo Leveling S2E1', type: 'series', tmdb: 127532 },
  // Task 301: the rotation above is ALL Japanese anime — donghua sources
  // (animecube.live: 59-title Chinese catalog) could NEVER deliver on any of
  // them, so the monitor structurally painted animecube "down" regardless of
  // its real health (measured: it delivers The Demon Hunter S1E1 end-to-end).
  { raw: 'tmdb:229192:1:1', label: 'Demon Hunter S1E1', type: 'series', tmdb: 229192 },
  // Task 304: Demon Hunter currently zeroes upstream (the DM005-era removals;
  // measured honest-zero with the hardened source) while Swallowed Star
  // S1E1 delivers 2160p end-to-end (2026-10-21) — a real-catalog probe so
  // the monitor reflects animecube's actual health.
  { raw: 'tmdb:101172:1:1', label: 'Swallowed Star S1E1', type: 'series', tmdb: 101172 },
];

// Task 416: ASIAN probes — asiantv1.lol serves Asian dramas/movies ONLY
// (HK TVB / K-drama / C-drama — the registry comment), so the general
// western basket (Dune 2/Inception/Shawshank + Breaking Bad/GoT) zeroed
// EVERY sweep and painted a delivering source DOWN: prod 2026-10-31 showed
// status "down" while /debug/source delivered 1 card each on THREE asian
// titles through the real chain. The same class-gap the Task 301 donghua
// fix closed for animecube. All three ids delivery-proven on prod asiantv
// this window; Alchemy of Souls/Vincenzo measured honest-zero — NOT pinned
// (the Task-174 doctrine: never pin an unproven title).
const ASIAN_PROBES = [
  { raw: 'tmdb:93405:1:1', label: 'Squid Game S1E1', type: 'series', tmdb: 93405 },
  { raw: 'tmdb:93405:3:1', label: 'Squid Game S3E1', type: 'series', tmdb: 93405 },
  { raw: 'tmdb:154825:1:1', label: 'Business Proposal S1E1', type: 'series', tmdb: 154825 },
];

// Task 598: KATDRAMA probes — katdrama is a DUAL-catalog source (kdrama series
// on new.katdrama.my + Hindi dual-audio movies on new.katmoviehd.top), so the
// general basket (Dune 2/Inception/Shawshank + Breaking Bad/GoT) structurally
// zeroed every sweep and painted a DELIVERING source down: production
// 2026-11-19 showed status down while /debug/source delivered 3 cards on Iron
// Man and 6 on Squid Game S1E1 through the real chain (the Task-416 asian-pool
// class). All four ids delivery-proven on prod katdrama THIS window (Squid
// Game S1E1 6 cards, Squid Game S3E1 1 card, Iron Man 3, Dune 2 3); Business
// Proposal measured honest-zero (episodeRef parse gap on that page class) —
// NOT pinned (the Task-174 doctrine: never pin an unproven title). The pool
// probes BOTH catalog lanes (2 kdrama series + 2 dual-audio movies).
const KATDRAMA_PROBES = [
  { raw: 'tmdb:93405:1:1', label: 'Squid Game S1E1', type: 'series', tmdb: 93405 },
  { raw: 'tmdb:93405:3:1', label: 'Squid Game S3E1', type: 'series', tmdb: 93405 },
  { raw: 'tmdb:1726', label: 'Iron Man', type: 'movie', tmdb: 1726 },
  { raw: 'tmdb:438695', label: 'Dune 2', type: 'movie', tmdb: 438695 },
];

// Task 490: ONE PACE probes — Antarctica is a content-scoped source: it
// carries ONLY the One Pace (One Piece fan recut) pixeldrain direct files,
// so the general/anime baskets structurally zeroed on every sweep (measured
// 2026-11-08: monitor "No results across 8 titles", status down, uptime 0%
// while the SAME ids delivered 4 and 5 cards through /debug/source). The
// /stream monitor-down gate then skipped the source in EVERY real round —
// One Pace cards could never ship to a real user. Same class-gap as the
// Task 416 asian pool. Both ids delivery-proven on prod antarctica TODAY
// (tmdb:37854:1:1 → 4 cards, tmdb:37854:22:3 → 5 cards); the seed's TMDB
// season-offset law covers S1-S22, so these two rows also gate-recover the
// source the moment either lane answers.
const ONEPACE_PROBES = [
  { raw: 'tmdb:37854:1:1', label: 'One Pace S1E1', type: 'series', tmdb: 37854 },
  { raw: 'tmdb:37854:22:3', label: 'One Pace S22E3', type: 'series', tmdb: 37854 },
];

// Task 566: ANIME-CATALOG sources whose status check must test ANIME
// movie/series ONLY (the anime-only basket above), while their resolver
// scheduling stays untouched (they are NOT anime-only in the Task-69 sense —
// measured general-content lanes listed in the Task 566 block above). All
// five were added in Tasks 120/275/446/448/455 without the anime-only
// classification, so the Task-316 anime-capable mixed basket tested them
// against mainstream movies/series they can structurally never deliver —
// production 2026-11-15: animesalt 0/3 on the movie probes, anisnatch
// 0/4, nekowatch 0/4, toonworld4all 0/4 (their anime titles delivered:
// animesalt Frieren+Demon Hunter, gotaku Frieren+Demon Hunter+Suzume,
// toonworld4all Frieren+Demon Hunter). The general aggregators that merely
// carry an anime LANE (dexter, nexa, tenies, cinecat, castle,
// onetouchtv) are deliberately NOT here — their general lanes are their
// primary delivery and the mixed Task-316 basket is the honest probe for
// them (the Task-416 asiantv / Task-490 OnePace pool-class precedent:
// per-class pools for per-class catalogs). (vidly/vidy REMOVED Task 570 —
// sources removed per user order; they rode the mixed basket too.)
const ANIME_STATUS_SOURCE_IDS = new Set([
  'animesalt',   // Task 446 — animesalt.cx (anime/toon, Torofilm stack)
  'anisnatch',   // Task 120 — anisnatch.top (anime-only site, own header)
  'gotaku',      // Task 448 — gotaku.to (anime site)
  'nekowatch',   // Task 455 — nekowatch.xyz (anime aggregator)
  'toonworld4all', // Task 275 — toonworld4all.me (toon/anime multi-audio)
]);

// Task 316: SERIES probes — the general basket previously tested movies
// ONLY ("series-capable sources get the movie too" — they are all movie+
// series scrapers), so a source whose TV catalog works but whose movie
// catalog rotted was structurally painted down. All ids delivery-proven
// mainstream TV (TMDB ids: Breaking Bad 1396, Game of Thrones 1399,
// Stranger Things 66732, The Office (US) 2316).
const SERIES_PROBES = [
  { raw: 'tmdb:1396:1:1', label: 'Breaking Bad S1E1', type: 'series', tmdb: 1396 },
  { raw: 'tmdb:1399:1:1', label: 'Game of Thrones S1E1', type: 'series', tmdb: 1399 },
  { raw: 'tmdb:66732:1:1', label: 'Stranger Things S1E1', type: 'series', tmdb: 66732 },
  { raw: 'tmdb:2316:1:1', label: 'The Office S1E1', type: 'series', tmdb: 2316 },
];
// Task 316: ANIME MOVIE probes — the anime basket previously tested series
// episodes ONLY, so an anime source carrying movies but with a stale series
// catalog (or vice versa) read down. All ids delivery-proven anime films
// (Your Name 372058, Spirited Away 129, Suzume 994631).
const ANIME_MOVIE_PROBES = [
  { raw: 'tmdb:372058', label: 'Your Name', type: 'movie', tmdb: 372058 },
  { raw: 'tmdb:129', label: 'Spirited Away', type: 'movie', tmdb: 129 },
  { raw: 'tmdb:994631', label: 'Suzume', type: 'movie', tmdb: 994631 },
];

// Basket builder — rotation offsets ride sweepCount so consecutive sweeps
// walk each pool (catalog diversity across sweeps; the whole pool is
// covered every ceil(pool/basketSlice) sweeps). Sizes per the Task 316
// user contract: 5 general / 5 anime / 8 mixed (5 general + 3 anime).
function basketFor(source, isAnimeOnly, sweepN) {
  const tags = Array.isArray(source.tags) ? source.tags : [];
  const animeCapable = !isAnimeOnly && tags.includes('Anime');
  const pick = (pool, n, off) => Array.from({ length: Math.min(n, pool.length) },
    (_, i) => pool[(off + i) % pool.length]);
  // Task 566: anime-only registry sources AND the anime-catalog set above
  // probe the ANIME-ONLY basket (3 anime series + 2 anime movies, rotated —
  // real-time up/down rides the same verdict rules). STATUS SECTION ONLY:
  // this branch never touches scheduling (see the Task 566 block above).
  if (isAnimeOnly || ANIME_STATUS_SOURCE_IDS.has(source.id)) {
    return [
      ...pick(ANIME_PROBES, 3, sweepN),
      ...pick(ANIME_MOVIE_PROBES, 2, sweepN),
    ];
  }
  // Task 416: asian-class sources (the 'Asian' tag) probe the asian pool —
  // the general basket structurally zeroes on asian-only catalogs, exactly
  // like the donghua sources did before the Task 301 pool. The pool is 3,
  // so pick(3) covers it fully every sweep.
  if (tags.includes('Asian')) {
    return [...pick(ASIAN_PROBES, 3, sweepN)];
  }
  // Task 490: content-scoped One Pace sources (the 'OnePace' tag) probe the
  // One Pace pool — same class as the Asian pool above.
  if (tags.includes('OnePace')) {
    return [...pick(ONEPACE_PROBES, 2, sweepN)];
  }
  // Task 598: the katdrama dual-catalog pool rides before the general
  // assembly (same per-class precedent as the Asian/OnePace pools above).
  if (source.id === 'katdrama') {
    return [...pick(KATDRAMA_PROBES, 4, sweepN)];
  }
  const basket = [
    ...pick(MOVIE_PROBES, 3, sweepN),
    ...pick(SERIES_PROBES, 2, sweepN),
  ];
  if (animeCapable) basket.push(...pick(ANIME_PROBES, 2, sweepN), ...pick(ANIME_MOVIE_PROBES, 1, sweepN));
  return basket;
}

// Bounded basket probe — all titles in parallel (I/O-bound; the per-probe
// timeout caps the wall). Never throws.
async function probeBasket(source, basket, opts = {}) {
  // Task 635c — SEQUENTIAL BACKGROUND BASKETS (measured, not guessed: the
  // 1.9.447 /health stall captures show 9.8s/5.3s/16.9s stalls with
  // activeProbes=4→10 while a foreground /subtitles request was in flight
  // (fgInFlight=1) and the fetch-boundary pause had fired a total of 1ms —
  // probeBasket's Promise.all runs 5-8 titles PER SOURCE at once × 3 sweep
  // workers = up to ~24 concurrent extraction chains, and most adapter
  // traffic rides got-scraping (88 files, grep-counted) which never reaches
  // the Fetcher pause boundary. THE FIX: background baskets walk their
  // titles ONE AT A TIME (3 workers × 1 title = ≤3 chains — an ~8x churn
  // cut), with a small gap between titles. Forced probes keep the parallel
  // walk: they are rare, latency-sensitive (the Task 360 15s-cap contract),
  // and their per-probe cap bounds the churn by itself.
  if (opts.timeoutMs === FORCED_PROBE_TIMEOUT_MS) {
    const tested = await Promise.all(basket.map((p) =>
      probeSource(source, p, { ...opts, silent: true }).catch((e) => ({
        id: p.raw, label: p.label, type: p.type || 'movie', success: false,
        streamCount: 0, responseTimeMs: 0, error: String(e?.message || e).slice(0, MAX_ERROR_LEN),
      }))));
    return tested;
  }
  const tested = [];
  for (let i = 0; i < basket.length; i++) {
    const p = basket[i];
    try {
      tested.push(await probeSource(source, p, { ...opts, silent: true }));
    } catch (e) {
      tested.push({ id: p.raw, label: p.label, type: p.type || 'movie', success: false, streamCount: 0, responseTimeMs: 0, error: String(e?.message || e).slice(0, MAX_ERROR_LEN) });
    }
    // Task 656 — the title-boundary air is now a bounded foreground pause,
    // not a fixed 1500ms sleep. During active user rounds each boundary
    // waits up to 20s for a 5s foreground quiet (then proceeds anyway —
    // bounded, sweeps still finish), so a sequential basket idles THROUGH
    // the user's session instead of feeding a chain every 1.5s. With no
    // foreground pressure it resolves immediately (the gate's settle window
    // is already satisfied) — idle sweeps keep their old pace. In-flight
    // chain fetch boundaries keep their own Task-635 pause inside the Fetcher.
    if (i < basket.length - 1) await playbackGate.pauseForFg(20_000, 5_000);
  }
  return tested;
}

// Probe a source with its full Task 316 basket + finalize the record once.
async function probeSourceBasket(source, isAnimeOnly, sweepN, opts = {}) {
  const basket = basketFor(source, isAnimeOnly, sweepN);
  const rec = record(source.id, source.label || source.id);
  const testedList = await probeBasket(source, basket, opts);
  // Task 416: sources that diagnose their own failures (vidy's sweep-failure
  // note) explain an honest zero on the /status row — the verdict math below
  // is untouched; the note only carries the real cause (measured: vidy's API
  // IP-gates the server egress with Cloudflare 403s while browsers work).
  const upstreamNote = typeof source.probeNote === 'function' ? source.probeNote() : null;
  finalizeBasket(rec, testedList, opts.timeoutMs === FORCED_PROBE_TIMEOUT_MS ? 'f' : 'b', upstreamNote);
  return testedList.some((t) => t.success);
}

// Verdict from a settled basket — the Task 316 rules. Returns the final
// tested row list; mutates the record once (verdict + history + events).
// rec.status is untouched by silent probes, so at finalize time it still
// holds the PRE-basket value — that is the health-shift baseline.
function finalizeBasket(rec, testedList, kind, upstreamNote = null) {
  const t0 = rec._basketT0 || Date.now();
  delete rec._basketT0;
  const successes = testedList.filter((t) => t.success);
  const anyCollision = testedList.some((t) => t.staticContent);
  const wallMs = Date.now() - t0;
  const now = Date.now();
  const statusBefore = rec.status;
  // Task 360: true ONLY for the forced-cap retained-evidence class below —
  // the one zero-basket shape where the verdict (and the ring row) is up
  // because the empty window is a measurement artifact, not a real outcome.
  let retainedEvidence = false;

  // Task 360: the evidence this basket is about to overwrite — the last FULL
  // check's delivery data. Retained for the forced-cap blind-spot class below.
  const prevEvidence = {
    streams: rec.totalStreamsFound | 0,
    working: Array.isArray(rec.workingMovies) ? rec.workingMovies : [],
    tested: Array.isArray(rec.testedMovies) ? rec.testedMovies : [],
    lastCheck: rec.lastCheck,
  };
  // The source's last BACKGROUND (fuller-cap) verdict — the authoritative
  // fullness signal for the forced-cap class. kind 'f' rows are marked, so the
  // last non-'f' entry is the most recent background basket.
  const lastBackground = [...(rec.history || [])].reverse().find((h) => h && h.k !== 'f') || null;

  rec.responseTimeMs = wallMs;
  rec.lastCheck = new Date(now).toISOString();
  rec.sweep = sweepCount;
  rec.monitorError = null;

  if (successes.length > 0) {
    // Any delivery wins (catalog-gap zeros on the rest must not bury it).
    // The static-content flag clears when ANY title returned genuine
    // per-title results (run-5 doctrine: the flag must not stick over real
    // variety) — a colliding title among delivering ones stays a per-title
    // failure via testedMovies, not a source-wide kill.
    rec.staticContent = false;
    rec.error = anyCollision ? 'One title returned the same content as another — filtered' : null;
    rec.status = 'up';
    rec.upStreak++; rec.downStreak = 0;
    rec.totalStreamsFound = successes.reduce((s, t) => s + (t.streamCount | 0), 0);
    rec.testedMovies = testedList.slice(0, 12);
    rec.workingMovies = successes.slice(0, 6).map((t) => ({
      id: t.id, label: t.label, type: t.type, streams: t.streamCount, lastWorking: rec.lastCheck,
    }));
    rec.statusNote = null;
    retainedEvidence = false;
  } else {
    const allTimeout = testedList.length > 0 && testedList.every((t) => t.error === 'timeout');
    // Task 360: FORCED-CAP BLIND SPOT. The forced live re-check races every
    // probe at 15s (the 2026-10-15 "minutes-short" contract) while slow
    // multi-hop sources answer in 17-30s at the scheduled max(35s, configured)
    // cap — cineby's scheduled probes measured 17-30s delivering 3-35 streams
    // and can NEVER pass a forced sweep. A forced all-timeout on a source
    // whose last BACKGROUND verdict was up is a measurement-window artifact,
    // not an outage signal: keep the last full check's evidence (streams +
    // workingMovies + its timestamp), hold status up, and carry an honest
    // cap-note. The very next background sweep re-verifies at the full cap.
    if (
      kind === 'f' && allTimeout && rec.status === 'up' &&
      lastBackground && lastBackground.v === 'up' && prevEvidence.streams > 0
    ) {
      rec.totalStreamsFound = prevEvidence.streams;
      rec.workingMovies = prevEvidence.working;
      rec.testedMovies = prevEvidence.tested;
      rec.lastCheck = prevEvidence.lastCheck || rec.lastCheck;
      rec.error = `Live re-check hit the ${Math.round(FORCED_PROBE_TIMEOUT_MS / 1000)}s cap — last full check delivered ${prevEvidence.streams} streams`;
      rec.statusNote = `The quick live check timed out before this source's servers answered (they need up to ~30s). The last full check delivered ${prevEvidence.streams} streams — the next full check re-verifies.`;
      rec.upStreak++; rec.downStreak = 0;
      retainedEvidence = true;
    } else {
      rec.totalStreamsFound = 0;
      rec.workingMovies = [];
      rec.testedMovies = testedList.slice(0, 12);
      rec.statusNote = null;
      rec.downStreak++; rec.upStreak = 0;
      if (anyCollision) {
        rec.staticContent = true;
        rec.status = 'down';
        rec.error = 'Same content returned for different titles — results filtered';
      } else if (rec.status === 'up' && rec.downStreak < 2) {
        // Task 174 grace, basket-scaled: a whole empty basket on a working
        // source gets ONE grace sweep before the down verdict — transient
        // upstream contention must not repaint a working source.
        rec.status = 'up';
        rec.error = `No results across ${testedList.length} titles — re-checking next sweep`;
        // Task 416: the grace row must explain itself — a green UP dot over
        // a probe-derived "0 streams" read as wrong data (user report; 14 of
        // 15 grace rows re-measured DELIVERING through /debug/source the same
        // day). statusNote is the field the /status page renders as a visible
        // explainer; the streams number stays probe-derived truth (this
        // basket found zero). Cleared by the next basket in every branch.
        rec.statusNote = prevEvidence.streams > 0
          ? `Basket came back empty — the previous full check delivered ${prevEvidence.streams} streams; re-checking next sweep`
          : 'Basket came back empty — re-checking next sweep';
      } else {
        rec.status = 'down';
        rec.error = allTimeout
          ? `Probe timed out (${testedList.length} titles)`
          : `No results across ${testedList.length} titles`;
        // Task 416: when the source itself diagnosed the failure (vidy's
        // seed-403/timeout note), the row shows the real cause as its visible
        // statusNote — the verdict stays an honest down; the note only
        // explains WHY (measured: vidy's API IP-gates the server egress;
        // browsers on other networks work, so the user sees "site fine,
        // status down" and deserves that explanation).
        if (upstreamNote) rec.statusNote = upstreamNote;
      }
    }
  }

  // Task 188 ring: ONE aggregate entry per sweep (basket wall time, summed
  // streams) — per-probe rows would burn the ring 5-8× faster and the
  // fluctuation signal lives at the sweep level anyway. Task 360: the ring
  // rides the VERDICT (like every basket row) — the forced-cap retained-
  // evidence class holds status up, so its row is up with the retained
  // count (a cap artifact must not paint a red stripe on a healthy strip).
  const verdictUp = successes.length > 0 || retainedEvidence;
  rec.history.push({
    s: sweepCount, v: verdictUp ? 'up' : 'down',
    n: rec.totalStreamsFound | 0, ms: wallMs | 0, at: rec.lastCheck, k: kind,
  });
  if (rec.history.length > HISTORY_MAX) rec.history.shift();
  emitSourceEvents(rec, statusBefore, {
    success: verdictUp,
    streamCount: rec.totalStreamsFound,
    responseTimeMs: wallMs,
    label: successes[0]?.label || testedList[0]?.label || '',
    error: rec.error,
  }, null);
  return testedList;
}

const state = new Map(); // sourceId -> record
let monitorTimer = null;
let started = false;
let sweepCount = 0;
let lastSweepStartedAt = null;
let lastSweepFinishedAt = null;

function record(id, name) {
  let r = state.get(id);
  if (!r) {
    r = {
      id,
      name,
      status: null,            // 'up' | 'down' | null (not probed yet)
      lastCheck: null,         // ISO string
      responseTimeMs: null,
      totalStreamsFound: 0,    // last probe's result count
      error: null,
      workingMovies: [],       // [{id,label,type,streams,lastWorking}]
      testedMovies: [],        // [{id,label,type,success,streamCount,responseTimeMs,error}]
      monitorError: null,
      lastMonitorAttempt: null,
      upStreak: 0,
      downStreak: 0,
      sweep: 0,
      statusNote: null,        // Task 360: human note for cap-artifact classes
      history: [],             // Task 188: [{s,v,n,ms,at,k}] — bounded ring
    };
    state.set(id, r);
  }
  return r;
}

// r24 (user order: "every source check with multiple movies/series/animes to
// confirm some doesn't have same specific content, before returning results"):
// STATIC-CONTENT fingerprint. A source that returns the SAME set of streams
// no matter which title is requested (the Castle wrong-content class) is
// worthless and must never reach the player. Each successful probe computes a
// content-identity fingerprint over the result set:
//   • name-fp — the sorted, normalized set of card titles/descriptions
//     (signed/dynamic URLs rotate per request, but a wrong source always
//     labels its cards with the SAME movie's name);
//   • url-fp — the sorted URL IDENTITIES: host + path + normalized query
//     (rotating token/expires/sig params stripped, our own /proxy wrappers
//     unwrapped to the inner url). Genuine per-title results carry per-title
//     payloads; a wrong/static source re-serves byte-identical URLs.
// When the fingerprint equals the one recorded for a DIFFERENT probe title,
// the source is flagged staticContent: the probe counts as a failure (down,
// honest error text) and the flag rides /api/status + the resolver gate so
// the player-facing rounds skip it until a later probe proves per-title
// variety again (the flag auto-clears on the next differing fingerprint).
// run-5 security-audit rework (confirmed medium sourcemonitor-sticky-…-bypass +
// confirmed low sourcemonitor-name-only-…-flag): the r24 single-slot contentFp had
// two defects — (1) the Task-174 sticky selection pinned/re-probed the STORED title
// (anime: primary pinned → cross-title comparison never ran; movies: the flag-raising
// probe was followed by the sticky fallback probing the stored title → auto-cleared
// in the same sweep), and (2) the name-OR-path component match flagged healthy
// generic-label providers whose URL identities differ per title, and the frozen slot
// killed the documented auto-clear for that class. NOW: a bounded per-title map
// (LRU 8) refreshed on EVERY successful probe — flag when the current fingerprint
// equals a DIFFERENT stored title's fingerprint (whole-set equality: name AND path
// when both sides carry both components, component fallback when one side lacks
// one), clear when it collides with nothing. Sticky is SECONDARY-only for every
// source class (the rotation primary always probes first — cross-title diversity
// is guaranteed every sweep; the sticky fallback keeps its Task-174 value).
// URL identity = host + path + NORMALIZED QUERY (rotating params stripped),
// and our own /proxy?±wrappers are unwrapped to the INNER url first — the
// r24 audit measured the false-positive class (stellar/atlantic/animelover
// all serve per-title payloads through a generic gateway PATH; path-only
// matching flagged them wrongly), so the payload travels with the identity
// while tokens/expires/sig rotate away.
const FP_STRIP_PARAMS = new Set(['token', 'expires', 'expire', 'sig', 'signature', 'key', 'auth', 'authorization', 'ts', 'time', 'nonce', 'e', 'exp', 'hdnts']);
function fpUrlIdentity(u) {
  try {
    let uu = (u instanceof URL) ? u : new URL(String(u));
    if (!/^https?:$/.test(uu.protocol)) return null;
    // unwrap OUR OWN proxy wrappers — the inner url is the content identity
    if ((uu.pathname === '/proxy' || uu.pathname === '/range-proxy' || uu.pathname.startsWith('/reanime-proxy')) && uu.searchParams.get('url')) {
      uu = new URL(uu.searchParams.get('url'));
    }
    const params = [...uu.searchParams.entries()]
      .filter(([k]) => !FP_STRIP_PARAMS.has(k.toLowerCase()))
      .map(([k, v]) => `${k}=${v}`)
      .sort();
    return uu.host + uu.pathname.replace(/\/+$/, '') + (params.length ? `?${params.join('&')}` : '');
  } catch { return null; }
}
function contentFingerprint(results) {
  if (!Array.isArray(results) || !results.length) return null;
  const names = [];
  const paths = [];
  for (const r of results.slice(0, 60)) {
    const nm = String(r?.name || r?.title || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const ds = String(r?.description || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (nm) names.push(nm);
    if (nm && ds && ds !== nm) names.push(ds);
    const id = fpUrlIdentity(r?.url || r?.externalUrl || null);
    if (id) paths.push(id);
  }
  if (!names.length && !paths.length) return null;
  const hash = (arr) => {
    const s = [...new Set(arr)].sort().join('\u0001');
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return 'h' + (h >>> 0).toString(36);
  };
  return { name: names.length ? hash(names) : null, path: paths.length ? hash(paths) : null };
}

async function probeSource(source, probe, { timeoutMs = PROBE_TIMEOUT_MS, silent = false } = {}) {
  const t0 = Date.now();
  const rec = record(source.id, source.label || source.id);
  if (silent) rec._basketT0 = rec._basketT0 || t0;
  rec.lastMonitorAttempt = new Date().toISOString();
  const statusBefore = rec.status; // r26: for the health-shift event below
  const tested = {
    id: probe.raw,
    label: probe.label,
    type: probe.type || 'movie',
    success: false,
    streamCount: 0,
    responseTimeMs: 0,
    error: null,
  };
  try {
    let parsedId;
    if (probe.tmdb) {
      // Task 360: honor the raw id's season/episode when present — the
      // ANIME_PROBES raws carry 'tmdb:<id>:<s>:<e>' (Sword S2E2 probed S1E1
      // since Task 316 — the wrong episode zeroes catalog-gap-prone anime
      // sources and mislabels the testedMovies chips).
      const rawParts = String(probe.raw || '').split(':');
      const sFromRaw = rawParts.length > 2 ? parseInt(rawParts[2], 10) : NaN;
      const eFromRaw = rawParts.length > 3 ? parseInt(rawParts[3], 10) : NaN;
      parsedId = {
        id: probe.tmdb,
        season: probe.type === 'movie' ? undefined : (Number.isFinite(sFromRaw) ? sFromRaw : 1),
        episode: probe.type === 'movie' ? undefined : (Number.isFinite(eFromRaw) ? eFromRaw : 1),
      };
    } else {
      parsedId = ImdbId.fromString(probe.raw); // tt ids parse directly; anime probe uses tmdb
    }
    const ctx = {
      hostUrl: probeHostUrl(),
      id: 'monitor',
      ip: '',
      config: { multi: 'on', en: 'on' },
    };
    // Task 635 — PAUSE-AWARE probe budget. The probe chain now cooperatively
    // pauses at fetch boundaries while a foreground request is in flight
    // (playbackGate.pauseForFg inside the Fetcher, ctx.id==='monitor' only).
    // The old fixed setTimeout race would record every paused probe as a
    // false 'timeout' down (a 10s user session adds up to tens of seconds of
    // bounded pause per chain). The budget here counts ONLY UNPAUSED wall
    // time: effective = wall - fgPausedMsBetween(t0, now), sampled on a 1s
    // tick, bounded by the same timeoutMs. The interval is always cleared on
    // settle; a chain rejection re-throws exactly like the old Promise.race
    // did, so the existing catch below keeps its error classes. Cost: one 1s
    // timer per active probe (≤4 incl forced) — noise.
    // Task 635b: the stall recorder reads activeProbes at the spike instant —
    // a 15s stall with 3 probes in flight indicts the sweep's chains; a stall
    // with 0 in flight indicts something else entirely (the evidence decides).
    activeProbes++;
    let results;
    try {
      results = await new Promise((resolve, reject) => {
        const tick = setInterval(() => {
          const wall = Date.now() - t0;
          const paused = Math.min(wall, playbackGate.fgPausedMsBetween(t0, Date.now()));
          if (wall - paused >= timeoutMs) {
            clearInterval(tick);
            resolve({ __timeout: true });
          }
        }, 1000);
        source.handleInternal(ctx, tested.type, parsedId).then(
          (v) => { clearInterval(tick); resolve(v); },
          (e) => { clearInterval(tick); reject(e); },
        );
      });
    } finally {
      activeProbes--;
    }
    const dt = Date.now() - t0;
    tested.responseTimeMs = dt;
    if (results?.__timeout) {
      tested.error = 'timeout';
      // Task 614: grace-aligned TIMEOUT verdict. The probe timeout is a
      // measurement-window fact (the 0.1-CPU loop shares 6-9 chains with the
      // race + tail; a probe scheduled during a busy window can starve past
      // its cap even on a healthy source — the Task-360 forced-cap class in
      // miniature), not a proof the source is down. The empty-basket path and
      // the single-probe EMPTY path both already hold a previously-working
      // source up for one streak (Task 174); a bare timeout flipping straight
      // to down benched 93%-uptime sources on a single bad window (measured
      // 2026-11-23: movies4u/dexter/anichan/anivibe/animesuge/animekai/
      // onetouchtv/animotvslash each carried downStreak=1 while their previous
      // sweep delivered 2-28 streams). Same law, same shape as line ~742:
      // one grace sweep, then the honest down.
      if (!silent) {
        rec.downStreak++; rec.upStreak = 0;
        if (rec.status === 'up' && rec.downStreak < 2) {
          rec.status = 'up';
          rec.error = 'Probe timed out — re-checking next sweep';
        } else {
          rec.status = 'down';
          rec.error = 'Probe timed out';
        }
      }
    } else {
      const n = Array.isArray(results) ? results.length : 0;
      tested.streamCount = n;
      tested.success = n > 0;
      if (!silent) { rec.totalStreamsFound = n; rec.responseTimeMs = dt; }
      if (n > 0) {
        // r24 STATIC-CONTENT GATE (user order — see contentFingerprint above):
        // the same result set for a DIFFERENT probe title means the source is
        // serving title-unrelated content — record it as a failure, flag the
        // record, and let the resolver/status gate on the flag. run-5: per-title
        // map (see the block comment at contentFingerprint) — every successful
        // probe refreshes its own entry, so a sticky-pinned or fallback probe can
        // neither freeze the comparison nor erase a just-raised flag.
        const fp = contentFingerprint(results);
        const map = rec.fpByTitle || (rec.fpByTitle = new Map());
        if (fp) {
          map.set(tested.label, fp);
          if (map.size > 8) { // LRU beyond the cap (this title always stays — just set)
            for (const k of map.keys()) { if (k !== tested.label) { map.delete(k); break; } }
          }
        }
        // whole-set equality per pair: name AND path when both sides carry both
        // components (the documented whole-identity match), component fallback
        // when one side lacks one. A generic-label provider whose URL identities
        // differ per title never collides; a byte-identical wrong-content source
        // collides on the first cross-title pair.
        const sameSet = (a, b) => {
          const nameEq = Boolean(a.name && b.name && a.name === b.name);
          const pathEq = Boolean(a.path && b.path && a.path === b.path);
          if (a.name && a.path && b.name && b.path) return nameEq && pathEq;
          return nameEq || pathEq;
        };
        let collides = false;
        if (fp) {
          for (const [title, other] of map) {
            if (title !== tested.label && sameSet(fp, other)) { collides = true; break; }
          }
        }
        if (collides) {
          tested.staticContent = true;
          tested.success = false;
          tested.error = 'static-content (same result set for two titles)';
          if (!silent) {
            rec.staticContent = true;
            rec.status = 'down';
            rec.error = 'Same content returned for different titles — results filtered';
            rec.downStreak++; rec.upStreak = 0;
          }
        } else {
          if (!silent) { rec.staticContent = false; rec.error = null; rec.status = 'up'; rec.upStreak++; rec.downStreak = 0; }
        }
      } else {
        // Task 174 grace (single-probe path): two consecutive empty sweeps
        // for "down"; previously-working sources keep their verdict with no
        // annotation until then. Basket probes run silent — the basket
        // verdict (finalizeBasket) owns the record.
        if (!silent) {
          rec.downStreak++; rec.upStreak = 0;
          if (rec.status === 'up' && rec.downStreak < 2) {
            rec.status = 'up';
            rec.error = null;
          } else {
            rec.status = 'down';
            rec.error = 'No results';
          }
        }
      }
    }
  } catch (e) {
    const dt = Date.now() - t0;
    tested.responseTimeMs = dt;
    tested.error = String(e?.message || e).slice(0, MAX_ERROR_LEN);
    // Task 614: same grace law for the THROW path — a transport error (DNS
    // blip, one bad TLS handshake under load) is not proof of an outage; the
    // empty-basket and timeout paths both grant one sweep, so the catch path
    // must too. Second consecutive error still flips down honestly.
    if (!silent) {
      rec.downStreak++; rec.upStreak = 0;
      if (rec.status === 'up' && rec.downStreak < 2) {
        rec.status = 'up';
        rec.error = `${tested.error} — re-checking next sweep`;
      } else {
        rec.status = 'down';
        rec.error = tested.error;
      }
    }
  }
  if (silent) {
    // Basket mode: the probe is a per-title data point only — verdict,
    // history, events and the testedMovies/workingMovies surfaces belong to
    // finalizeBasket (one aggregate write, no per-probe clobber races).
    // Returns the full tested ROW (the basket verdict needs per-title data).
    return tested;
  }
  rec.lastCheck = new Date().toISOString();
  rec.sweep = sweepCount;
  rec.monitorError = null;
  // r26: provider-event emission for the Recent changes card (stream-count
  // changes + provider-health shifts). Deliberately AFTER the record is
  // finalized (status/streaks/history) and strictly fire-and-forget — the
  // sink never blocks a probe, and its errors are swallowed inside emit().
  emitSourceEvents(rec, statusBefore, tested, source);
  // Task 188: append to the long-window ring BEFORE testedMovies is rebuilt.
  // SEMANTICS SPLIT (deliberate): the ring records the RAW per-probe outcome
  // (tested.success = this probe found streams), while rec.status keeps the
  // Task 174 grace rule (one empty sweep on a working source stays 'up').
  // Fluctuation tracking needs the raw churn — a source flipping between
  // empty and delivering IS the pixeldrain-class signal — without
  // corrupting the user-facing up dot.
  rec.history.push({
    s: sweepCount,
    v: tested.success ? 'up' : 'down',
    n: tested.streamCount | 0,
    ms: tested.responseTimeMs | 0,
    at: rec.lastCheck,
    k: forcedRunning ? 'f' : 'b',
  });
  if (rec.history.length > HISTORY_MAX) rec.history.shift(); // bounded
  rec.testedMovies = [tested];
  rec.workingMovies = tested.success
    ? [{ id: tested.id, label: tested.label, type: tested.type, streams: tested.streamCount, lastWorking: rec.lastCheck }]
    : [];
  return tested.success;
}

// ── r26: PROVIDER EVENTS for the Recent changes card ─────────────────────
// The user: "want the card to also log stream-count changes or provider-
// health shifts (not just settings)". The monitor is the one vantage that
// sees every source on a fixed rhythm with a stable verdict rule, so its
// probe boundary is where the events are born. index.js registers a sink
// that appends to the userStore activity ledger (global rows — these events
// are the ADDON's health, not one account's).
//   HEALTH SHIFT — a REAL up↔down transition (the first probe after boot
//     has statusBefore null and can never emit; restart-safe). Throttled to
//     one entry per source per 30 min so a flapper cannot flood the feed.
//   STREAM-COUNT SHIFT — a successful probe whose count deviates from the
//     source's recent successful-probe median by >=35% AND >=3 streams.
//     The median filters the per-sweep probe-title rotation noise (counts
//     naturally vary per title); the deviation catches real degradation/
//     recovery. Throttled to one entry per source per 6 h.
let sourceEventSink = null;
export function setSourceEventSink(fn) {
  sourceEventSink = typeof fn === 'function' ? fn : null;
}
const HEALTH_EMIT_GAP_MS = 30 * 60 * 1000;
const STREAMS_EMIT_GAP_MS = 6 * 60 * 60 * 1000;
const healthEmitAt = new Map();   // sourceId -> last health entry epoch ms
const streamsEmitAt = new Map();  // sourceId -> last streams entry epoch ms
const streamsLastLogged = new Map(); // sourceId -> last logged count
function shortHealthReason(rec) {
  const e = String(rec.error || '');
  if (rec.staticContent) return 'filtered — static content';
  if (/timeout/i.test(e)) return 'timeout';
  if (!e || /no results/i.test(e)) return 'no streams';
  return e.length > 48 ? e.slice(0, 48) + '…' : e;
}
function median(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}
function emitSourceEvents(rec, statusBefore, tested, source) {
  try {
    if (!sourceEventSink || !rec) return;
    const name = source?.label || rec.name || rec.id;
    const now = Date.now();
    // health shift (up↔down only; null transitions are boot/first-probe)
    if ((statusBefore === 'up' || statusBefore === 'down') && (rec.status === 'up' || rec.status === 'down') && rec.status !== statusBefore) {
      const last = healthEmitAt.get(rec.id) || 0;
      if (now - last >= HEALTH_EMIT_GAP_MS) {
        healthEmitAt.set(rec.id, now);
        sourceEventSink({
          kind: 'health', sourceId: rec.id,
          m: rec.status === 'down'
            ? `${name} is down — ${shortHealthReason(rec)}`
            : `${name} recovered`,
        });
      }
    }
    // stream-count shift (successful, non-static probes only — the 0↔N
    // flips already speak through the health entries). emitSourceEvents
    // runs BEFORE this probe lands in rec.history, so the ring holds only
    // PRIOR samples — no slice-off of the current entry needed.
    if (tested && tested.success && tested.streamCount > 0 && !rec.staticContent) {
      const prior = (rec.history || []).filter((h) => h && h.v === 'up' && h.n > 0).slice(-8).map((h) => h.n);
      const base = median(prior);
      const n = tested.streamCount | 0;
      const last = streamsEmitAt.get(rec.id) || 0;
      const lastLogged = streamsLastLogged.get(rec.id);
      if (base != null && n !== lastLogged && (now - last) >= STREAMS_EMIT_GAP_MS) {
        const delta = Math.abs(n - base);
        if (delta >= 3 && delta >= Math.ceil(base * 0.35)) {
          streamsEmitAt.set(rec.id, now);
          streamsLastLogged.set(rec.id, n);
          sourceEventSink({
            kind: 'streams', sourceId: rec.id,
            m: `${name}: ${base} → ${n} streams${tested.label ? ` (${tested.label})` : ''}`,
          });
        }
      }
    }
  } catch { /* events must never break a probe */ }
}

// Second-chance probing is RETIRED in Task 316: the multi-title basket
// probes 5-8 titles per source every sweep (parallel), so the "empty first
// probe → retry with another title" ladder is structurally superseded —
// per-title catalog gaps no longer reach the verdict at all.

// Bounded worker pool — runs worker(list[i], hasMore) over ALL indices with
// at most `concurrency` live at once, preserving the sequential safety rule
// (each worker still yields to playback between probes) while cutting sweep
// wall time ~concurrency-fold. hasMore() tells the worker whether another
// item remains (lets it skip the idle tail gap on its final probe). Errors
// never kill a worker.
async function runPool(list, concurrency, worker) {
  let i = 0;
  const n = Math.max(1, Math.min(concurrency, list.length));
  const runners = Array.from({ length: n }, async () => {
    while (started) {
      const idx = i++;
      if (idx >= list.length) return;
      try { await worker(list[idx], () => i < list.length); } catch { /* recorded by probeSource */ }
    }
  });
  await Promise.all(runners);
}

// Yield to playback: while a stream is actively serving through /proxy or
// /range-proxy, the Task 54 gate says background work must wait. Probes are
// background work. playbackGate.quient() resolves once playback has been idle
// for its settle window (bounded by maxMs, so sweeps still progress during
// very long continuous playback).
// Task 656 — THE SWEEP IS NOW GENUINELY SUBMISSIVE TO ACTIVE USER SESSIONS.
// Measured A/B on prod 1.9.474 (scripts/task656_sweep_ab.mjs, this session):
// during a live sweep, cold user-path rounds collapsed to 0→3→3→5 cards from
// 1-2 sources (six >=5s loop stalls, 5.4-13.4s in one window) while the SAME
// pipeline answered 105 cards from 25 sources with the sweep idle — the
// owner's "refreshed 4-5 times and only 5-6 streams from 2-3 sources" class
// is sweep-concurrent starvation, not source death. The old gate capped its
// wait at 60s (background) / 10s (forced) and the answer was never honored —
// probes started into ANY session longer than the cap (every real 4-5-
// refresh picker session spans 3-4 minutes), and each user round then rode
// minutes of extraction-chain CPU on the 0.1-CPU tier. The wait is now
// HONORED up to a generous bounded cap (default 10 min background / 5 min
// forced, env-tunable): probes start only after a genuine 10s foreground
// quiet; at cap expiry they start anyway so sweeps still finish — the
// Task-635 fetch-boundary pauses (Fetcher, ctx.id==='monitor') plus the
// Task-656 title-boundary pauses below keep in-flight chains mostly idle
// during playback. The monitor's probe budget already counts only unpaused
// time (Task 635), so a deferred probe can never be recorded as a false
// 'timeout' down. Sweeps run less often during heavy usage — that is the
// intended trade: playback beats freshness, exactly the Task-54 doctrine.
const SWEEP_USER_YIELD_MS = Math.max(60_000, Number(process.env.PHOENIX_SWEEP_USER_YIELD_MS) || 10 * 60_000);
const FORCED_USER_YIELD_MS = Math.max(30_000, Number(process.env.PHOENIX_FORCED_USER_YIELD_MS) || 5 * 60_000);
async function waitWhilePlayback(maxWaitMs = SWEEP_USER_YIELD_MS) {
  // Task 632 round-2: the probe pool's settle after the last foreground
  // request is 10s (was 1.5s — the playback-serving hysteresis). MEASURED on
  // production 1.9.441: the first sweep started at 150s and four sequential
  // /subtitles rounds around it still produced a 18.2s loop stall (5 spikes)
  // — the 1.5s settle let probes start in the ~1.5s gaps BETWEEN the
  // user's sequential resource queries, so the sweep's extraction-chain CPU
  // kept interleaving with the user's window. 10s means: while the user is
  // actively browsing (queries within 10s of each other — every real
  // picker/play session), probes NEVER start; the sweep resumes only after
  // a genuine 10s quiet. Task 656: the settle is unchanged — what changed is
  // that the bounded wait now spans whole user sessions (10 min default)
  // instead of giving up after 60s/10s, and the sweep STARTS only after the
  // quiet actually arrives. Playback serving keeps its own 1.5s hysteresis
  // via the StreamResolver's gate calls — only the MONITOR's wait is widened.
  await playbackGate.quiet(maxWaitMs, 10_000);
}

async function runSweep(sources, animeOnlyIds, isAborted = () => false) {
  sweepCount++;
  lastSweepStartedAt = new Date().toISOString();
  await runPool(sources, BACKGROUND_SWEEP_CONCURRENCY, async (source, hasMore) => {
    if (!started || isAborted()) return; // shut down mid-sweep / yield to a forced sweep
    const isAnimeOnly = animeOnlyIds.has(source.id);
    // Task 316: the whole multi-title basket replaces the primary/secondary
    // pair. Cross-title diversity is inherent (5-8 titles probed every
    // sweep — the static-content gate compares across them in the same
    // sweep), so the Task 174 sticky fallback is retired: every pool title
    // is already walked by the rotation inside basketFor.
    try {
      await waitWhilePlayback();
      if (!started || isAborted()) return;
      // Task 299: scheduled probes adopt the configured Load timeout
      // (max(35s, configured)) — see the noteConfiguredBudgetSec block above.
      await probeSourceBasket(source, isAnimeOnly, sweepCount, { timeoutMs: scheduledProbeTimeoutMs() });
    } catch {
      // probeSource already records errors; a throw here must never kill the loop
    }
    // per-worker gap between probes — keeps average load bounded (skipped on
    // a worker's final item so the sweep tail never idles a full gap)
    for (let waited = 0; started && !isAborted() && hasMore() && waited < GAP_BETWEEN_PROBES_MS; waited += 2_500) {
      await new Promise(r => setTimeout(r, 2_500));
    }
  });
  lastSweepFinishedAt = new Date().toISOString();
  persistSnapshot('background-sweep');
}

export function startSourceMonitor(sources, animeOnlyIds) {
  if (started) return;
  if (String(process.env.PHOENIX_SOURCE_MONITOR || '') === '0') return;
  if (!Array.isArray(sources) || sources.length === 0) return;
  started = true;
  const set = animeOnlyIds instanceof Set ? animeOnlyIds : new Set(animeOnlyIds || []);
  for (const s of sources) record(s.id, s.label || s.id);
  // First sweep starts after a short settle (let boot finish allocating).
  // Task 632 (production-measured 2026-11-26): 20s was MID-BOOT-STORM —
  // the fresh 1.9.437 boot showed 20 event-loop stalls ≥9.5s inside the
  // first 5 minutes (Turso warms, the sync-store rehydrate burst, the
  // antarctica vendor-seed guard scans, the boot self-pings), and a sweep
  // starting into that window (82 sources × 5-8 titles × the real extraction
  // chains, 3 workers) kept the loop saturated exactly when a user's
  // /stream + /subtitles queries landed — the subtitle answer stretched to
  // 17.5-45s, past every player's query window, and the picker shipped ZERO
  // PhoeniX rows. The first sweep now waits 150s: boot work has drained,
  // the foreground gate (playbackGate quiet, Task 632) is armed, and the
  // ~20-minute sweep cadence is untouched — a probe set delayed 2 minutes
  // costs the status page nothing, while the user's first open after a
  // deploy/wake stops racing the prober. PHOENIX_SWEEP_FIRST_DELAY_MS
  // env-overrides the delay (a set, numeric value always wins; unset or
  // garbage keeps the 150s default).
  const envFirstDelay = Number(process.env.PHOENIX_SWEEP_FIRST_DELAY_MS);
  const firstSweepDelayMs = Number.isFinite(envFirstDelay) && envFirstDelay >= 0
    ? envFirstDelay
    : 150_000;
  monitorTimer = setTimeout(() => {
    (async () => {
      while (started) {
        // Task 130: a user-forced sweep has priority — defer to it entirely
        // so two probers can never run at once (sequential-load safety rule).
        if (forcedRunning) { await sleep(2_000); continue; }
        await runSweep(sources, set, () => forcedRunning);
        if (forcedRunning) continue; // forced sweep started mid-run — skip the rest
        // inter-sweep rest
        for (let waited = 0; started && waited < 60_000 && !forcedRunning; waited += 5_000) {
          await new Promise(r => setTimeout(r, 5_000));
        }
      }
    })().catch(() => {});
  }, firstSweepDelayMs);
  if (monitorTimer.unref) monitorTimer.unref();
}

// ── Task 130: user-forced sweep ──
// The configure UI's refresh button must do a REAL live re-check of every
// source, not just re-render cached telemetry. requestForcedSweep probes all
// sources through a bounded worker pool (5 workers, 1.2s per-worker gap,
// 15s per-probe cap — user 2026-10-15: the sequential rhythm took 7-8 min
// on Render; the pool lands the same full sweep in ~1.5-2.5 min), yielding
// to playback as always. The background loop defers while a forced sweep
// runs (see startSourceMonitor), preserving the bounded-load rule. Statuses
// update per-source as each probe lands; the UI polls /api/status meanwhile.
let forcedRunning = false;
let lastForcedSweepStartedAt = null;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
export function requestForcedSweep(sources, animeOnlyIds) {
  if (!started) return { ok: false, started: false, reason: 'monitor-disabled' };
  if (forcedRunning) return { ok: true, started: false, reason: 'already-running' };
  const list = Array.isArray(sources) ? sources : [];
  if (!list.length) return { ok: false, started: false, reason: 'no-sources' };
  const set = animeOnlyIds instanceof Set ? animeOnlyIds : new Set(animeOnlyIds || []);
  forcedRunning = true;
  lastForcedSweepStartedAt = new Date().toISOString();
  (async () => {
    try {
      sweepCount++;
      await runPool(list, FORCED_SWEEP_CONCURRENCY, async (source, hasMore) => {
        if (!started) return;
        const isAnimeOnly = set.has(source.id);
        // Task 316: forced live re-check runs the same multi-title basket —
        // probes are parallel under the 15s per-probe cap, so the wall per
        // source stays ≈ one probe while the verdict covers 5-8 titles.
        try {
          // Task 656: forced sweeps no longer start 10s into an active user
          // session — the wait is honored up to FORCED_USER_YIELD_MS (5 min
          // default): the A/B measured a forced sweep collapsing concurrent
          // cold user rounds to 0 cards (44s, zero delivered) while the same
          // title answered 105 cards once the sweep ended. The forced sweep
          // is operator-triggered, so it still runs — but never INTO an
          // ongoing picker/play session when a quiet window arrives within
          // the cap; the parallel walk + 15s per-probe cap stay as-is
          // (Task 635c law: rare, latency-sensitive, self-bounding).
          await waitWhilePlayback(FORCED_USER_YIELD_MS);
          if (!started) return;
          await probeSourceBasket(source, isAnimeOnly, sweepCount, { timeoutMs: FORCED_PROBE_TIMEOUT_MS });
        } catch { /* recorded by probeSource */ }
        if (hasMore()) await sleep(1_200); // short per-worker gap — forced sweeps should finish in minutes
      });
      lastSweepFinishedAt = new Date().toISOString();
      persistSnapshot('forced-sweep', true); // user-triggered — freshest data always persists
    } finally {
      forcedRunning = false;
    }
  })().catch(() => { forcedRunning = false; });
  return { ok: true, started: true };
}

// ── r34: durable snapshot (save at sweep end, restore at boot) ──────────────
// The monitor's state is in-memory only; Render free-tier spin-downs erased it
// on every cold boot, so the Status surfaces opened as a wall of
// UNKNOWN/"Checking…" until the first sweep finished (~2 min for 75 sources).
// The snapshot persists the last-known per-source truth; timestamps ride along
// UNCHANGED so restored rows show their honest age ("3h ago"), never a fake
// freshness. Save cadence: once per finished sweep, throttled — one tiny row.
// Every path fails soft: a store hiccup can never touch probing or /api/status.
const SNAPSHOT_SAVE_MIN_GAP_MS = 60_000;
let lastSnapshotSaveAt = 0;

function snapshotMonitor() {
  const rows = [];
  for (const [id, r] of state) {
    if (!r) continue;
    rows.push({
      i: id,
      n: r.name,
      s: r.status || null,
      lc: r.lastCheck || null,
      ms: r.responseTimeMs ?? null,
      c: r.totalStreamsFound | 0,
      e: r.error || null,
      wm: Array.isArray(r.workingMovies) ? r.workingMovies.slice(0, 6) : [],
      tm: Array.isArray(r.testedMovies) ? r.testedMovies.slice(0, 8) : [],
      us: r.upStreak | 0,
      ds: r.downStreak | 0,
      sc: r.staticContent ? 1 : 0,
      sn: r.statusNote || null,
      h: Array.isArray(r.history) ? r.history.slice(-24) : [],
      lma: r.lastMonitorAttempt || null,
    });
  }
  return { v: 1, at: new Date().toISOString(), rows };
}

function persistSnapshot(reason, force = false) {
  const now = Date.now();
  if (!force && now - lastSnapshotSaveAt < SNAPSHOT_SAVE_MIN_GAP_MS) return;
  lastSnapshotSaveAt = now;
  monitorStore.saveSnapshot(snapshotMonitor()).catch(() => {});
}

export function restoreMonitorSnapshot(data) {
  if (!data || data.v !== 1 || !Array.isArray(data.rows)) return { ok: false, restored: 0 };
  let restored = 0;
  for (const row of data.rows) {
    if (!row || typeof row.i !== 'string' || !row.i) continue;
    const rec = record(row.i, typeof row.n === 'string' && row.n ? row.n : row.i);
    // Only fill fields the record has never probed this boot — a fresh probe
    // always wins, restored data is strictly the pre-probe baseline.
    if (rec.lastCheck || rec.status) continue;
    rec.status = row.s === 'up' || row.s === 'down' ? row.s : null;
    rec.lastCheck = typeof row.lc === 'string' ? row.lc : null;
    rec.responseTimeMs = Number.isFinite(row.ms) ? row.ms : null;
    rec.totalStreamsFound = row.c | 0;
    rec.error = typeof row.e === 'string' ? row.e.slice(0, MAX_ERROR_LEN) : null;
    rec.workingMovies = Array.isArray(row.wm) ? row.wm.slice(0, 6) : [];
    rec.testedMovies = Array.isArray(row.tm) ? row.tm.slice(0, 8) : [];
    rec.upStreak = row.us | 0;
    rec.downStreak = row.ds | 0;
    rec.staticContent = row.sc === 1;
    rec.statusNote = typeof row.sn === 'string' ? row.sn.slice(0, 300) : null;
    rec.lastMonitorAttempt = typeof row.lma === 'string' ? row.lma : null;
    if (Array.isArray(row.h) && row.h.length) rec.history = row.h.slice(-HISTORY_MAX);
    restored++;
  }
  if (restored && !lastSweepFinishedAt) lastSweepFinishedAt = typeof data.at === 'string' ? data.at : null;
  return { ok: restored > 0, restored };
}

export async function restoreMonitorFromStore() {
  try {
    const out = await monitorStore.loadSnapshot();
    if (!out.ok) return { ok: false, restored: 0, reason: out.reason };
    return restoreMonitorSnapshot(out.data);
  } catch {
    return { ok: false, restored: 0, reason: 'error' };
  }
}

export function monitorStoreHealth() {
  return monitorStore.health();
}

// Task 635b — STALL TELEMETRY. The 1.9.445-class loop stalls (max10min 14-15s,
// spikes ~985/14h) push every /subtitles first-open past the player's window;
// the 1.9.446 fetch-boundary pause cut the wave but fresh-boot rounds still
// measured 19-48s. Before touching anything else the stall's ACTUAL owner
// must be measured (no guessing): activeProbes counts chains in flight, and
// getSweepTelemetry() hands the /health spike recorder the sweep state at the
// stall instant (sweepRunning = startedAt newer than finishedAt).
let activeProbes = 0;
export function getSweepTelemetry() {
  const running = !!lastSweepStartedAt && (!lastSweepFinishedAt || String(lastSweepStartedAt) > String(lastSweepFinishedAt));
  return {
    sweepRunning: running,
    sweepCount,
    lastSweepStartedAt,
    lastSweepFinishedAt,
    activeProbes,
  };
}

// Reference-compatible /api/status payload. Sources not yet probed this boot have
// status:null → served as "unknown" (amber) — honest, never guessed.
export function getMonitorStatus() {
  const providers = {};
  for (const [id, r] of state) {
    providers[id] = {
      id: r.id,
      name: r.name,
      status: r.status || 'unknown',
      lastCheck: r.lastCheck,
      workingMovies: r.workingMovies,
      testedMovies: r.testedMovies,
      error: r.error,
      totalStreamsFound: r.totalStreamsFound,
      responseTimeMs: r.responseTimeMs,
      monitorError: r.monitorError,
      lastMonitorAttempt: r.lastMonitorAttempt,
      upStreak: r.upStreak,
      downStreak: r.downStreak,
      // Task 316: per-title check coverage — how many titles the latest
      // basket probed and how many delivered (the status page renders the
      // "X/Y titles" honesty line from these).
      titlesTested: Array.isArray(r.testedMovies) ? r.testedMovies.length : 0,
      titlesDelivered: Array.isArray(r.workingMovies) ? r.workingMovies.length : 0,
      // r24: static-content flag (same result set across different titles) —
      // surfaced to /api/status + the resolver gate.
      staticContent: !!r.staticContent,
      // Task 360: cap-artifact note (forced live-check blind spot class) —
      // rides the row so the status page can explain a retained-evidence row.
      statusNote: r.statusNote || null,
      stability: summarizeHistory(r.history),
    };
  }
  return {
    providers,
    lastUpdated: lastSweepFinishedAt || lastSweepStartedAt,
    sweepCount,
    monitoring: started,
    sweeping: forcedRunning,
  };
}

export function getMonitorInfo() {
  return {
    started,
    sweepCount,
    lastSweepStartedAt,
    lastSweepFinishedAt,
    tracked: state.size,
    probeTimeoutMs: PROBE_TIMEOUT_MS,
    // Task 299: the effective scheduled cap (config adoption) + the raw
    // configured value, so /debug and status surfaces can prove adoption.
    scheduledProbeTimeoutMs: scheduledProbeTimeoutMs(),
    configuredProbeCeilingSec,
    gapMs: GAP_BETWEEN_PROBES_MS,
    backgroundConcurrency: BACKGROUND_SWEEP_CONCURRENCY,
    forcedConcurrency: FORCED_SWEEP_CONCURRENCY,
    forcedProbeTimeoutMs: FORCED_PROBE_TIMEOUT_MS,
    historyMax: HISTORY_MAX,
  };
}

// ── Task 188: stability summary over the retained ring ──
// Pure function (exported for unit tests). uptimePct = share of 'up' samples;
// flips = up↔down transitions; window = first→last sample timestamps. No
// history yet → nulls (honest "not enough data", never a guessed 100%).
export function summarizeHistory(history) {
  if (!Array.isArray(history) || history.length === 0) {
    return { uptimePct: null, flips: null, samples: 0, windowFrom: null, windowTo: null };
  }
  let up = 0;
  let flips = 0;
  for (let i = 0; i < history.length; i++) {
    if (history[i].v === 'up') up++;
    if (i > 0 && history[i].v !== history[i - 1].v) flips++;
  }
  return {
    uptimePct: Math.round((1000 * up) / history.length) / 10,
    flips,
    samples: history.length,
    windowFrom: history[0].at,
    windowTo: history[history.length - 1].at,
  };
}

// Task 188: full long-window dump — the external archiving hook. ?id= filters
// to one source. Used by /debug/monitor-history (index.js) so a session can
// snapshot days of fluctuation history and bridge Render redeploys.
export function getMonitorHistory(sourceId) {
  if (sourceId) {
    const r = state.get(String(sourceId));
    if (!r) return null;
    return { id: r.id, name: r.name, stability: summarizeHistory(r.history), history: r.history };
  }
  const providers = {};
  for (const [id, r] of state) {
    providers[id] = { id: r.id, name: r.name, stability: summarizeHistory(r.history), history: r.history };
  }
  return {
    generatedAt: new Date().toISOString(),
    historyMax: HISTORY_MAX,
    sweepCount,
    lastSweepStartedAt,
    lastSweepFinishedAt,
    providers,
  };
}

// Test-only hook: probeSource is the smallest complete probe unit (verdict +
// history append + streaks) but reads module globals; exporting it lets the
// unit suite drive real probeSource calls against fake sources instead of
// re-implementing the bookkeeping. waitWhilePlayback is exported for the same
// reason (Task 656): the suite drives the REAL playbackGate (beginFg/endFg)
// and proves the sweep's start-gate defers under pressure and starts on quiet.
export { probeSource, probeSourceBasket, waitWhilePlayback, SWEEP_USER_YIELD_MS, FORCED_USER_YIELD_MS };
