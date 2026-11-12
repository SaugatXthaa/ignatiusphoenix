// src/utils/badgeEngine.cjs — Task 460; Task 548 (owner: 'Don't hardcode the gist
// badges, and any badges, only make it adopt the users own saved and configured gist
// badge from direct nuvio app. I only want you to make our addon to adopt and use
// badge faster and quicker without latency. Don't hardcode just make it support and
// works and implement faster for all kinds of different and new badges which we don't
// have most, just make it compatible and supportable with faster and quicker without
// latency.').
//
// WHAT THE APP SOURCE PROVES (NuvioMobile-Enhanced HEAD 39c956f5, Compose Multiplatform,
// composeApp/src/commonMain/kotlin/com/nuvio/app/features/streams/StreamBadgeRules.kt +
// StreamBadgeSettingsRepository.kt): the app imports the user's OWN pack URL(s)
// (importStreamBadgeRulesFromUrl — up to 3, stored INLINE at import, never re-fetched),
// compiles the ACTIVE import's filters (Kotlin Regex) and matches them over
// badgeMatchCandidates — raw.filename FIRST, then behaviorHints.filename, name, title,
// description, the parsed fields, sourceName, addonName, PLUS the whitespace-normalized
// JOIN of all candidates. The pack payload shape is {filters:[{id, groupId, name,
// pattern, imageURL, isEnabled, tagColor, tagStyle, textColor, borderColor, type?}],
// groups:[{id, name, color, isExpanded}]} parsed with ignoreUnknownKeys — ANY new/unknown
// badge is just another filter; nothing about a pack is hardcoded anywhere in the app.
// AIOStreams (packages/core transformers/stremio.ts, read at HEAD) has no badge-pack
// channel at all — its cards are pure formatter text + behaviorHints. So the ADDON's
// only badge jobs are: (a) ship the candidate texts (done — Task 544 proven 120/120),
// and (b) power the {stream.badges}/{stream.badgeList} FORMATTER TOKENS from a pack.
// Task 548: that pack is now THE USER'S OWN — a per-user badge_pack_url in their saved
// configuration (the same URL they imported in the Nuvio app) — and the hardcoded
// owner-gist default is GONE. A deployment may still aim every user at one pack via the
// BADGE_CONFIG_URL env (deployment configuration, not a hardcode); with neither, the
// engine fail-opens to no-op and the app's own badge chips still work untouched.
//
// LATENCY LAW (owner: "faster and quicker without latency"):
//   • NOTHING on the request path dials the network. Per-user packs are fetched
//     single-flight in the background (warmUserPack) — kicked from the resolve start
//     and from the §8e stamp itself — and cached by URL with a 6h TTL (LRU 32 packs).
//     A cold pack renders THIS card badgeless (fail-open, zero cost) and lights from
//     the next resolve on; the resolve-warm means the pack is usually hot before the
//     first card is even built.
//   • Every pack compiles once per URL (shape-validated, bounded; invalid patterns are
//     DROPPED (counted), never thrown — untrusted upstream data never breaks cards).
//   • matchBadges()/matchBadgesFor() are memoized (LRU 1024 per pack) keyed by the
//     exact text — the same release name across quality variants runs the regex set
//     once per pack per process. One pass over the enabled filters in file order;
//     output bounded at 48 names. A 221-regex sweep over a 600-char string measures
//     ~0.5-2ms (0.31ms/card measured live, task461 [E]).

const REFRESH_MS = 6 * 60 * 60 * 1000; // 6h
const FETCH_TIMEOUT_MS = 12000;
const MAX_FILTERS = 512;
const MAX_TEXT_LEN = 600;
const MEMO_MAX = 1024;
const USER_PACK_MAX = 32; // LRU cap on cached per-user packs

const state = {
  compiled: null,          // { groups: [{id,name}], filters: [{name, groupId, groupName, re}] }
  loadedFrom: null,
  ts: 0,
  loading: null,           // in-flight promise (single-flight)
  fetchErroredOnce: false,
  memo: new Map(),         // text -> string[] (badge names)
};

// Task 548: the per-user pack cache — url -> { compiled, ts, loading, memo }.
const userPacks = new Map();

function isPublicHttpsUrl(u) {
  try {
    const url = new URL(u);
    if (url.protocol !== 'https:') return false;
    const h = url.hostname;
    // same posture as egress-guard: no private/loopback targets from this path
    if (/^(localhost|127\.|0\.|10\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|\[?::1)/.test(h)) return false;
    return true;
  } catch { return false; }
}

// Compile once — shape-validated, bounded, VENDOR-OPEN (the app's own parser ignores
// unknown keys and keeps any filter with a name + pattern; so do we — new fields ride
// harmlessly, new badges just work). Invalid patterns are DROPPED (counted), never
// thrown: a hostile upstream config must not break cards.
function compileBadgeConfig(json, loadedFrom) {
  if (!json || !Array.isArray(json.filters) || !json.filters.length) return null;
  const groups = Array.isArray(json.groups)
    ? json.groups
      .filter(g => g && typeof g.id === 'string' && typeof g.name === 'string')
      .map(g => ({ id: String(g.id).slice(0, 60), name: String(g.name).slice(0, 60) }))
      .slice(0, 32)
    : [];
  const groupName = (id) => groups.find(g => g.id === id)?.name || null;
  const filters = [];
  let dropped = 0;
  for (const f of json.filters) {
    if (filters.length >= MAX_FILTERS) break;
    if (!f || typeof f.name !== 'string' || typeof f.pattern !== 'string' || f.pattern.length > 4000) { dropped++; continue; }
    if (f.isEnabled === false) continue; // honest disabled state rides the config
    let re = null;
    // The gist's patterns are PCRE-flavoured: a leading `(?i)` inline-flag
    // group is ILLEGAL in JavaScript RegExp (it compiled 3/221 filters and
    // silently dropped the rest before this translation — Task 460).
    // Translate the leading (and any standalone-prefix) `(?i)` into the JS
    // `i` flag; the rest of each pattern (lookbehinds, \u206c invisibles,
    // possessive-free classes) is ES2018-safe as measured on the full gist.
    let p = f.pattern;
    let flags = '';
    const flagM = p.match(/^(?:\(\?([a-z]*)\))+/);
    if (flagM) {
      flags = flagM[1].replace(/[^imsu]/g, '');
      p = p.replace(/^(?:\(\?[a-z]*\))+/, '');
    }
    try { re = new RegExp(p, flags); } catch { dropped++; continue; }
    filters.push({
      name: String(f.name).slice(0, 60),
      groupId: typeof f.groupId === 'string' ? f.groupId.slice(0, 60) : null,
      groupName: groupName(f.groupId),
      re,
    });
  }
  if (!filters.length) return null;
  return { groups, filters, loadedFrom, dropped, compiledAt: Date.now() };
}

async function fetchBadgeConfig(url) {
  const r = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36', Accept: 'application/json,*/*' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`badge config HTTP ${r.status}`);
  const text = await r.text();
  if (text.length > 2 * 1024 * 1024) throw new Error('badge config too large');
  return JSON.parse(text);
}

// ── the deployment singleton (BADGE_CONFIG_URL env channel) ────────────────────
// Task 548: NO hardcoded fallback. ensureBadgeConfig() with no valid public https
// URL is an honest no-op (badges off, fail-open) — the engine never invents a pack.
// Boot/refresh path — NEVER called from the request path. Fail-open: an
// unreachable pack only means badges stay off (the same posture as the
// stream cache fail-opens).
function ensureBadgeConfig(url) {
  const now = Date.now();
  if (state.compiled && now - state.ts < REFRESH_MS) return state.compiled;
  if (state.loading) return state.loading;
  if (!isPublicHttpsUrl(url)) {
    // no env pack configured (or an invalid one) — honest fail-open, no fetch
    return state.compiled ? Promise.resolve(state.compiled) : Promise.resolve(null);
  }
  state.loading = (async () => {
    try {
      const json = await fetchBadgeConfig(url);
      const compiled = compileBadgeConfig(json, url);
      if (compiled) {
        state.compiled = compiled;
        state.ts = Date.now();
        state.fetchErroredOnce = false;
        state.memo.clear();
        console.log(`[badges] config loaded: ${compiled.filters.length} filters / ${compiled.groups.length} groups from ${compiled.loadedFrom}`);
      }
    } catch (e) {
      // keep a previously-good config serving past TTL rather than dropping
      // badges because one refresh failed
      if (!state.compiled) state.fetchErroredOnce = true;
      console.error(`[badges] config load failed (${e?.message || e}) — ${state.compiled ? 'keeping previous config' : 'badges off (fail-open)'}`);
    } finally {
      state.loading = null;
    }
    return state.compiled;
  })();
  return state.loading;
}

// ── the per-user pack cache (badge_pack_url channel, Task 548) ─────────────────
// Background single-flight fetch+compile per URL, LRU-cached. warmUserPack NEVER
// blocks; getUserPack never fetches — it only reads what a previous warm landed.
function loadUserPack(url) {
  const cached = userPacks.get(url);
  if (cached && Date.now() - cached.ts < REFRESH_MS) {
    // LRU touch: re-insert so the freshest packs evict last
    userPacks.delete(url); userPacks.set(url, cached);
    return cached.loading || Promise.resolve(cached.compiled);
  }
  if (cached && cached.loading) return cached.loading;
  const entry = cached || { compiled: null, ts: 0, loading: null, memo: new Map() };
  entry.loading = (async () => {
    try {
      const json = await fetchBadgeConfig(url);
      const compiled = compileBadgeConfig(json, url);
      if (compiled) {
        entry.compiled = compiled;
        entry.ts = Date.now();
        entry.memo.clear();
        console.log(`[badges] user pack loaded: ${compiled.filters.length} filters / ${compiled.groups.length} groups from ${compiled.loadedFrom}`);
      }
    } catch (e) {
      // keep a previously-good pack serving past TTL (same posture as the singleton)
      console.error(`[badges] user pack load failed (${e?.message || e}) — ${entry.compiled ? 'keeping previous pack' : 'pack unavailable (fail-open)'}`);
    } finally {
      entry.loading = null;
      if (entry.compiled) {
        userPacks.delete(url); userPacks.set(url, entry); // LRU insert
        while (userPacks.size > USER_PACK_MAX) {
          const oldest = userPacks.keys().next().value;
          if (oldest === undefined || oldest === url) break;
          userPacks.delete(oldest);
        }
      }
    }
    return entry.compiled;
  })();
  if (!cached) userPacks.set(url, entry);
  return entry.loading;
}

// Fire-and-forget warm — safe to call on EVERY resolve (a fresh cache hit is a
// map lookup + TTL compare; a cold URL kicks exactly one background fetch).
function warmUserPack(url) {
  if (typeof url !== 'string' || !isPublicHttpsUrl(url)) return;
  const cached = userPacks.get(url);
  if (cached && Date.now() - cached.ts < REFRESH_MS) return;
  loadUserPack(url);
}

// The shared matcher body — one pass over the pack's filters, memoized per pack.
function matchWithPack(pack, memo, text) {
  if (!pack || typeof text !== 'string' || !text.trim()) return null;
  const t = text.length > MAX_TEXT_LEN ? text.slice(0, MAX_TEXT_LEN) : text;
  const hit = memo.get(t);
  if (hit) return hit;
  const out = [];
  const seen = new Set();
  for (const f of pack.filters) {
    try {
      if (f.re.test(t) && !seen.has(f.name)) { seen.add(f.name); out.push(f.name); }
    } catch { /* compiled-once regexes cannot throw on test; belt+braces */ }
    if (out.length >= 48) break; // bounded output — a bad config cannot flood a card
  }
  if (memo.size >= MEMO_MAX) {
    const first = memo.keys().next().value;
    if (first !== undefined) memo.delete(first); // FIFO eviction (insertion-ordered Map)
  }
  memo.set(t, out);
  return out;
}

// The deployment-singleton matcher (env channel) — unchanged shape for callers.
function matchBadges(text) {
  return matchWithPack(state.compiled, state.memo, text);
}

// The per-user matcher (Task 548). Cold pack → kick the background warm and
// fail-open badgeless for THIS text; the pack lights from the next resolve on.
function matchBadgesFor(url, text) {
  if (typeof url !== 'string' || !url) return null;
  const entry = userPacks.get(url);
  if (!entry || !entry.compiled || Date.now() - entry.ts >= REFRESH_MS) {
    warmUserPack(url);
    return null;
  }
  // LRU touch
  userPacks.delete(url); userPacks.set(url, entry);
  return matchWithPack(entry.compiled, entry.memo, text);
}

// Seed/replace the deployment singleton from an in-memory pack object (no network).
// Serves the test floor (task461/task506 load the verified fixture pack directly —
// zero network, deterministic) and any future channel that already HOLDS a pack.
function loadBadgeConfig(json, loadedFrom) {
  const compiled = compileBadgeConfig(json, loadedFrom || 'inline');
  if (compiled) {
    state.compiled = compiled;
    state.ts = Date.now();
    state.fetchErroredOnce = false;
    state.memo.clear();
  }
  return compiled;
}

// Boot hook — call once at server start (fire-and-forget; badges arrive
// whenever the fetch lands, cards never wait on it). Task 548: no URL env →
// honest no-op (the singleton stays empty until a deployment configures one).
function startBadgeEngine(configUrl) {
  return ensureBadgeConfig(configUrl);
}

// Diagnostic/diagnose surfacing (no identifiers — counts only).
function badgeEngineInfo() {
  return {
    loaded: !!state.compiled,
    from: state.compiled ? state.compiled.loadedFrom : null,
    filters: state.compiled ? state.compiled.filters.length : 0,
    groups: state.compiled ? state.compiled.groups.length : 0,
    dropped: state.compiled ? state.compiled.dropped : 0,
    ageMs: state.compiled ? Date.now() - state.ts : null,
    fetchErroredOnce: state.fetchErroredOnce,
    userPacks: userPacks.size,
    userPacksLoaded: [...userPacks.values()].filter((e) => e.compiled).length,
  };
}

module.exports = {
  startBadgeEngine,
  ensureBadgeConfig,
  matchBadges,
  matchBadgesFor,
  warmUserPack,
  loadBadgeConfig,
  compileBadgeConfig,
  badgeEngineInfo,
};
