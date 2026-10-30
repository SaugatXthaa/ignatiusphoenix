// src/utils/SourceStatus.js
//
// Task 90 — SOURCE STATUS: passive per-source outcome recorder + the data
// model behind the non-technical /status live page.
//
// WHERE THE DATA COMES FROM (two sources, zero extra upstream load):
//   1. PASSIVE — StreamResolver already measures every source on every real
//      resolve (status ok/timeout/error, result count, duration). One Map
//      update per settled source (recordSourceOutcome) captures it. Cache
//      hits included: what a user would actually get is what gets recorded.
//   2. ACTIVE — the Task 89 EgressWatch probes (kmmovies/acer) are merged at
//      read time; they are the only visibility into sources whose upstream
//      gate blocks real traffic anyway.
//
// SAFETY RULES:
//   - PASSIVE ONLY on user paths: recordSourceOutcome is a synchronous Map
//     write of primitives (~microseconds); no I/O, no locks, no fetches.
//   - BOUNDED memory: 69 sources × fixed-shape entries, counters only.
//   - READ-ONLY page: /status and /status/data never trigger resolves or
//     probes; they only render what already happened.
//   - Honest staleness: sources nobody requested recently show as "no
//     recent requests" rather than a fake verdict.

const MAX_ENTRIES = 200; // hard cap, defense against registry surprises
const state = new Map(); // sourceId -> entry

// Task 91: classification window. cls used to mirror the LATEST outcome
// forever — one cold-boot round of zeros/timeouts pinned healthy sources as
// "waiting"/"issue" until the next real request for that exact source (which
// can be hours away on sparse traffic). Now a small ring of recent outcomes
// drives the class, and everything older than STALE_MS decays back to idle
// ("no recent requests") so the page always describes the recent past.
const RING = 4;
const STALE_MS = 3 * 60 * 60 * 1000; // 3h

function entry(id) {
  let e = state.get(id);
  if (!e && state.size < MAX_ENTRIES) {
    e = { firstAt: Date.now(), last: null, recent: [], totals: { ok: 0, zero: 0, err: 0 } };
    state.set(id, e);
  }
  return e;
}

// Called from StreamResolver's per-source finally — the single hottest loop in
// the addon. Keep it allocation-light: primitives only.
export function recordSourceOutcome(id, type, status, count, durationMs) {
  const e = entry(id);
  if (!e) return; // over cap — skip silently, telemetry must never throw
  const o = { at: Date.now(), type: String(type || ''), status: String(status || ''), count: count | 0, ms: durationMs | 0 };
  e.last = o;
  e.recent.push(o);
  if (e.recent.length > RING) e.recent.shift();
  if (o.status === 'ok') { if (o.count > 0) e.totals.ok++; else e.totals.zero++; }
  else e.totals.err++;
}

// Task 225 — LEARNED WAVE-0. Which sources PROVED productive for this
// content type recently? Feeds the resolver's cold-round ordering: a source
// that delivered cards for series requests within the freshness window
// starts in the first wave, so the budget-limited first response carries
// the sources most likely to be rich for THIS kind of title (the One Piece
// class: primeshows/cinewave/stellar/anichan instead of whichever static
// wave-0 list happened to include fast-but-poor sources).
//
// PASSIVE + FREE: reads the same Map recordSourceOutcome already fills —
// no I/O, no probes, microseconds. A source counts when ANY recent outcome
// for the type is status=ok with count>0 within the window. The ring is 4
// outcomes deep per source; a single movie request between series rounds
// does not erase the series evidence (per-type filtering), but 24h of
// silence does (stale learning must not pin ordering forever).
const PRODUCTIVE_WINDOW_MS = 24 * 60 * 60 * 1000;

export function productiveSourceIds(type) {
  const now = Date.now();
  const out = new Set();
  for (const [id, e] of state) {
    for (const o of e.recent) {
      if (o.type === type && o.status === 'ok' && o.count > 0 && now - o.at < PRODUCTIVE_WINDOW_MS) {
        out.add(id);
        break;
      }
    }
  }
  return out;
}

// Classification for the page. status: delivering | waiting | issue | idle
export function getSourceStatus() {
  const now = Date.now();
  const out = {};
  for (const [id, e] of state) {
    const fresh = e.recent.filter(o => now - o.at < STALE_MS);
    let cls = 'idle';
    if (fresh.length > 0) {
      // Any delivery inside the freshness window wins — a catalog-gap zero on
      // the latest title must not bury the fact the source works.
      if (fresh.some(o => o.status === 'ok' && o.count > 0)) cls = 'delivering';
      else if (e.last.status === 'ok') cls = 'waiting';
      else cls = 'issue';
    }
    const last = e.last;
    // Task 359 (user: "status page must show real and correct reports"): the
    // most recent DELIVERING real outcome (status ok, count>0) from the ring.
    // The probe's totalStreamsFound can read 0 inside a transient down-flip
    // window while real user traffic delivered minutes ago — the merged row
    // must carry that evidence so the report describes reality, not just the
    // last synthetic probe. Ring-bounded: null when the last 4 real requests
    // carried no delivery (honest — "no delivery in the last 4 real requests").
    const lastDel = [...e.recent].reverse().find(o => o.status === 'ok' && o.count > 0) || null;
    out[id] = {
      cls,
      count: last?.count || 0,
      ms: last?.ms || 0,
      type: last?.type || '',
      agoMs: last ? now - last.at : 0,
      totals: { ...e.totals },
      recentOk: fresh.filter(o => o.status === 'ok' && o.count > 0).length,
      recentN: fresh.length,
      firstAt: e.firstAt,
      lastDelivery: lastDel ? { count: lastDel.count, ms: lastDel.ms, type: lastDel.type, at: lastDel.at, agoMs: now - lastDel.at } : null,
    };
  }
  return out;
}

// ── Task 359: the per-source /api/status row merge, extracted as a PURE
// function (the /api/status handler in src/index.js + task359 fixtures share
// it — one merge, one truth).
//
// What "correct and real" means here (user order): the report must describe
// the source's REAL delivery ability, not just the newest synthetic probe
// window. Two evidence channels, zero extra upstream load:
//   1. ACTIVE  — the monitor's probe basket (fresh, real probes, multi-title).
//   2. PASSIVE — recordSourceOutcome's ring of REAL user-traffic outcomes.
// Doctrine (Task 90, extended): any REAL delivery inside the 3h freshness
// window wins over a probe-window zero/down — a catalog-gap or flap window
// must not repaint a source that just delivered to a real request. The probe
// number itself is never faked: totalStreamsFound stays probe-derived, and
// the real delivery ships as lastRealDelivery (+ probeZero note) for the UI.
// staticContent-flagged sources NEVER upgrade (wrong-content is broken
// regardless of any earlier delivery); the egress-watch override is applied
// by the caller exactly as before, reading the RAW monitor status.
export function mergedProviderRow({ id, label }, m, t, w) {
  let status = m?.status || 'unknown';
  let streamsFound = m?.totalStreamsFound || 0;
  let responseTimeMs = m?.responseTimeMs || null;
  let lastCheck = m?.lastCheck || null;
  let error = m?.error || null;
  let probeZero = false;
  let statusNote = null;
  if (t) {
    if (status === 'unknown' && t.agoMs && t.agoMs < 3 * 60 * 60 * 1000) {
      if (t.cls === 'delivering') { status = 'up'; lastCheck = new Date(Date.now() - t.agoMs).toISOString(); streamsFound = t.count; responseTimeMs = t.ms; }
      else if (t.cls === 'issue') { status = 'down'; lastCheck = new Date(Date.now() - t.agoMs).toISOString(); error = error || 'Last real request failed'; }
      // 'waiting' (responded, zero streams) does NOT upgrade to up — the
      // monitor's own probe will classify it honestly; only annotate timing.
      else if (t.cls === 'waiting') { lastCheck = lastCheck || new Date(Date.now() - t.agoMs).toISOString(); responseTimeMs = responseTimeMs || t.ms; }
    }
  }
  // Task 359: the down-flip class — monitor says down/zero but a REAL user
  // request delivered inside the freshness window. The honest merged verdict
  // is up (probe window empty), with the real evidence surfaced for the UI.
  const real = t?.lastDelivery || null;
  if (real && real.agoMs < 3 * 60 * 60 * 1000 && !(m && m.staticContent)) {
    if (status === 'down' || (status === 'up' && !streamsFound)) {
      status = 'up';
      probeZero = true;
      const mins = Math.max(1, Math.round(real.agoMs / 60000));
      statusNote = `Probe window empty — delivered ${real.count} stream${real.count === 1 ? '' : 's'} to a real request ${mins}m ago`;
      error = null; // an upgraded-up row must not carry the stale down-error text
      if (!lastCheck) lastCheck = new Date(Date.now() - real.agoMs).toISOString();
    }
  }
  // egress-watch verdicts override for the two actively-watched gates
  // (reads the RAW monitor status exactly like the pre-359 inline merge).
  if (w) status = w.cls === 'delivering' ? 'up' : (m?.status === 'down' ? 'down' : status);
  return {
    id,
    name: label || id,
    status,
    lastCheck,
    workingMovies: m?.workingMovies || [],
    testedMovies: m?.testedMovies || [],
    titlesTested: m?.titlesTested ?? (m?.testedMovies ? m.testedMovies.length : 0),
    titlesDelivered: m?.titlesDelivered ?? (m?.workingMovies ? m.workingMovies.length : 0),
    error,
    totalStreamsFound: streamsFound,
    responseTimeMs,
    monitorError: m?.monitorError || null,
    lastMonitorAttempt: m?.lastMonitorAttempt || null,
    staticContent: !!(m && m.staticContent),
    stability: m?.stability || null,
    lastRealDelivery: real && real.agoMs < 3 * 60 * 60 * 1000
      ? { count: real.count, ms: real.ms, type: real.type, at: new Date(Date.now() - real.agoMs).toISOString(), agoMs: real.agoMs }
      : null,
    realTotals: t?.totals || null,
    probeZero,
    // Task 360: the monitor's own row note (forced-cap retained-evidence
    // class) rides through — the probeZero upgrade note below takes
    // precedence when both exist (a real-request upgrade is the stronger
    // evidence channel).
    statusNote: statusNote || m?.statusNote || null,
  };
}

// Plain-language verdicts for the actively-watched source, driven by the
// Task 89 watch vocabulary. Returns {cls, note} or null when no watch data.
// (acermovies arm REMOVED — source removed by user request.)
export function watchVerdictFor(id, watchSummary) {
  if (!watchSummary || id !== 'kmmovies') return null;
  const w = watchSummary[id];
  if (!w) return { cls: 'waiting', note: 'Auto-probe scheduled — first check still warming up' };
  const v = String(w.verdict || '');
  const cadence = 'every 1.5 h';
  if (/delivering|HEALED/.test(v)) {
    return { cls: 'delivering', note: `Recovered — auto-check ${cadence} confirmed it` };
  }
  if (/429-cooldown/.test(v)) {
    return { cls: 'waiting', note: `The site is rate-limiting the server — auto-checked ${cadence}, recovers on its own` };
  }
  if (/backend-cache-empty/.test(v)) {
    return { cls: 'waiting', note: `The site itself can't provide links right now (affects everyone) — auto-checked ${cadence}` };
  }
  if (/negative-cached/.test(v)) {
    return { cls: 'waiting', note: `Recently checked — nothing yet — auto-rechecks ${cadence}` };
  }
  if (/relay/.test(v)) {
    return { cls: 'waiting', note: `Site's direct API unreachable — probing via backup route ${cadence.replace('every', 'every')}` };
  }
  return { cls: 'waiting', note: `Waiting on the site — auto-checked ${cadence}` };
}
