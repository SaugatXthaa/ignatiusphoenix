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

async function probeSource(source, probe, { timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  const t0 = Date.now();
  const rec = record(source.id, source.label || source.id);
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
      parsedId = { id: probe.tmdb, season: 1, episode: 1 };
    } else {
      parsedId = ImdbId.fromString(probe.raw); // tt ids parse directly; anime probe uses tmdb
    }
    const ctx = {
      hostUrl: new URL('https://source-monitor.local'),
      id: 'monitor',
      ip: '',
      config: { multi: 'on', en: 'on' },
    };
    const results = await Promise.race([
      source.handleInternal(ctx, tested.type, parsedId),
      new Promise(resolve => setTimeout(() => resolve({ __timeout: true }), timeoutMs)),
    ]);
    const dt = Date.now() - t0;
    tested.responseTimeMs = dt;
    if (results?.__timeout) {
      tested.error = 'timeout';
      rec.status = 'down';
      rec.error = 'Probe timed out';
      rec.downStreak++; rec.upStreak = 0;
    } else {
      const n = Array.isArray(results) ? results.length : 0;
      tested.streamCount = n;
      tested.success = n > 0;
      rec.totalStreamsFound = n;
      rec.responseTimeMs = dt;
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
          rec.staticContent = true;
          rec.status = 'down';
          rec.error = 'Same content returned for different titles — results filtered';
          rec.downStreak++; rec.upStreak = 0;
          tested.success = false;
          tested.error = 'static-content (same result set for two titles)';
        } else {
          rec.staticContent = false;
          rec.error = null;
          rec.status = 'up';
          rec.upStreak++; rec.downStreak = 0;
        }
      } else {
        rec.downStreak++; rec.upStreak = 0;
        // Task 174: ONE empty sweep = 2 probe titles tried. A catalog gap
        // (the source simply does not carry either title) must not repaint a
        // previously-working source as "down" — the user-visible symptom was
        // sources that play fine on the website showing down in the config
        // UI. Require TWO consecutive empty sweeps (4 titles) for "down";
        // keep the last known-good verdict with an honest annotation
        // otherwise. Never-probed sources still record 'down' immediately.
        if (rec.status === 'up' && rec.downStreak < 2) {
          rec.status = 'up';
          rec.error = null;
        } else {
          rec.status = 'down';
          rec.error = 'No results';
        }
      }
    }
  } catch (e) {
    const dt = Date.now() - t0;
    tested.responseTimeMs = dt;
    tested.error = String(e?.message || e).slice(0, MAX_ERROR_LEN);
    rec.status = 'down';
    rec.error = tested.error;
    rec.downStreak++; rec.upStreak = 0;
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

// Second-chance probe for accuracy: an empty first probe can be a per-title
// catalog gap rather than an outage (the same false-negative class the probe
// rotation above addresses — production-measured on animeflix/animezey).
// Before recording "down", retry ONCE with the next probe title in the same
// rotation class. Bounded: at most 2 scrapes per source per sweep, and the
// empty path is the fast path (dead sources fail in seconds, not at the cap).
async function probeWithFallback(source, primary, secondary, opts = {}) {
  const ok = await probeSource(source, primary, opts);
  if (ok || !started || !secondary) return ok;
  await waitWhilePlayback();
  if (!started) return false;
  return probeSource(source, secondary, opts);
}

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
async function waitWhilePlayback(maxWaitMs = 60_000) {
  await playbackGate.quiet(maxWaitMs, 1_500);
}

async function runSweep(sources, animeOnlyIds, isAborted = () => false) {
  sweepCount++;
  lastSweepStartedAt = new Date().toISOString();
  await runPool(sources, BACKGROUND_SWEEP_CONCURRENCY, async (source, hasMore) => {
    if (!started || isAborted()) return; // shut down mid-sweep / yield to a forced sweep
    const isAnimeOnly = animeOnlyIds.has(source.id);
    let primary, secondary;
    if (isAnimeOnly) {
      primary = ANIME_PROBES[sweepCount % ANIME_PROBES.length];
      secondary = ANIME_PROBES[(sweepCount + 1) % ANIME_PROBES.length];
    } else {
      primary = MOVIE_PROBES[sweepCount % MOVIE_PROBES.length];
      secondary = MOVIE_PROBES[(sweepCount + 1) % MOVIE_PROBES.length];
    }
    // Task 174: sticky preference — a source that delivered on a probe title
    // in a PREVIOUS sweep gets that title probed as the FALLBACK (it is
    // known-carried; a 0 there is a strong signal) while the diversity rotation
    // always probes first. run-5 security-audit rework: the old primary-pin
    // (sticky.type === primary.type) pinned anime primaries to ONE title for the
    // boot — the static-content gate's cross-title comparison could never run —
    // and the movie-side demotion re-probed the stored title right after the
    // flag was raised, auto-clearing it in the same sweep. Secondary-only for
    // every class preserves the Task-174 fallback value and guarantees the
    // rotation title (cross-title diversity) leads every sweep.
    const rec0 = state.get(source.id);
    if (rec0?.workingMovies?.length) {
      const stickyId = rec0.workingMovies[0].id;
      const sticky = [...MOVIE_PROBES, ...ANIME_PROBES].find(pr => pr.raw === stickyId);
      if (sticky) secondary = sticky;
    }
    try {
      await waitWhilePlayback();
      if (!started || isAborted()) return;
      // Task 299: scheduled probes adopt the configured Load timeout
      // (max(35s, configured)) — see the noteConfiguredBudgetSec block above.
      await probeWithFallback(source, primary, secondary, { timeoutMs: scheduledProbeTimeoutMs() });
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
  }, 20_000);
  if (monitorTimer.unref) monitorTimer.unref();
}

export function stopSourceMonitor() {
  started = false;
  if (monitorTimer) { clearTimeout(monitorTimer); monitorTimer = null; }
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
        const probes = isAnimeOnly ? ANIME_PROBES : MOVIE_PROBES;
        const primary = probes[sweepCount % probes.length];
        const secondary = probes[(sweepCount + 1) % probes.length];
        try {
          await waitWhilePlayback(10_000);
          if (!started) return;
          await probeWithFallback(source, primary, secondary, { timeoutMs: FORCED_PROBE_TIMEOUT_MS });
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
export function isForcedSweepRunning() { return forcedRunning; }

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
      wm: Array.isArray(r.workingMovies) ? r.workingMovies.slice(0, 3) : [],
      tm: Array.isArray(r.testedMovies) ? r.testedMovies.slice(0, 2) : [],
      us: r.upStreak | 0,
      ds: r.downStreak | 0,
      sc: r.staticContent ? 1 : 0,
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
    rec.workingMovies = Array.isArray(row.wm) ? row.wm.slice(0, 3) : [];
    rec.testedMovies = Array.isArray(row.tm) ? row.tm.slice(0, 2) : [];
    rec.upStreak = row.us | 0;
    rec.downStreak = row.ds | 0;
    rec.staticContent = row.sc === 1;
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
      // r24: static-content flag (same result set across different titles) —
      // surfaced to /api/status + the resolver gate.
      staticContent: !!r.staticContent,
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
// re-implementing the bookkeeping.
export { probeSource };
