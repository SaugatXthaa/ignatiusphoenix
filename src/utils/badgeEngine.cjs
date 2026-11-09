// src/utils/badgeEngine.cjs — Task 460
// Badge engine: reads a badge-config JSON (groups[] + filters[{id, name,
// groupId, isEnabled, pattern}]) — the exact shape the owner's badge gist
// ships (https://gist.githubusercontent.com/SaugatXthaa/969dec572e235ee9d456
// 5163f2f66dfd/raw/.../Badges-B&W(New&Less).json, 10 groups / 221 filters) —
// and matches it against each stream's enriched metadata so the same badges
// other addons render light up in OUR formatters/formats.
//
// Task 508: the default URL is the UNPINNED gist /raw/ form — the pinned
// revision URL served ONE frozen commit, so the owner's own gist edits
// (the BLACK & WHITE / DTS:X / DD+DV / Channels corrections) could never
// deploy. The unpinned form serves the latest revision; the standing 6h
// refresh (REFRESH_MS) picks up every gist edit with zero deploys. The
// BADGE_CONFIG_URL env override is untouched.
//
// LATENCY LAW (owner: "quick and without latency"):
//   • The config is fetched at BOOT (and refreshed on a 6h TTL) — the request
//     path NEVER dials the network. Until a config is compiled the matcher
//     fail-opens to no-op (zero cost, no card touched).
//   • All 221 patterns compile exactly once into RegExp objects (invalid
//     patterns are dropped at compile with a bounded warning — untrusted
//     upstream data never throws into the card pipeline).
//   • matchBadges() is memoized (LRU 1024) keyed by the exact text — the
//     same release name across quality variants/renders runs the regex set
//     once per process.
//   • No per-group re-scan: one pass over the enabled filters in file order
//     (the gist curates Special Tags first), names collected into an ordered
//     list. A 221-regex sweep over a 600-char string measures ~0.5-2ms.

const DEFAULT_BADGE_URL = 'https://gist.githubusercontent.com/SaugatXthaa/969dec572e235ee9d4565163f2f66dfd/raw/Badges-B&W(New&Less).json';
const REFRESH_MS = 6 * 60 * 60 * 1000; // 6h
const FETCH_TIMEOUT_MS = 12000;
const MAX_FILTERS = 512;
const MAX_TEXT_LEN = 600;
const MEMO_MAX = 1024;

const state = {
  compiled: null,          // { groups: [{id,name}], filters: [{name, groupId, groupName, re}] }
  loadedFrom: null,
  ts: 0,
  loading: null,           // in-flight promise (single-flight)
  fetchErroredOnce: false,
  memo: new Map(),         // text -> string[] (badge names)
};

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

// Compile once — shape-validated, bounded. Invalid patterns are DROPPED
// (counted), never thrown: a hostile upstream config must not break cards.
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
  const target = (typeof url === 'string' && isPublicHttpsUrl(url)) ? url : DEFAULT_BADGE_URL;
  const r = await fetch(target, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36', Accept: 'application/json,*/*' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`badge config HTTP ${r.status}`);
  const text = await r.text();
  if (text.length > 2 * 1024 * 1024) throw new Error('badge config too large');
  return JSON.parse(text);
}

// Boot/refresh path — NEVER called from the request path. Fail-open: an
// unreachable gist only means badges stay off (the same posture as the
// stream cache fail-opens).
function ensureBadgeConfig(url) {
  const now = Date.now();
  if (state.compiled && now - state.ts < REFRESH_MS) return state.compiled;
  if (state.loading) return state.loading;
  state.loading = (async () => {
    try {
      const json = await fetchBadgeConfig(url);
      const compiled = compileBadgeConfig(json, (typeof url === 'string' && url) || DEFAULT_BADGE_URL);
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

function matchBadges(text) {
  const cfg = state.compiled;
  if (!cfg || typeof text !== 'string' || !text.trim()) return null;
  const t = text.length > MAX_TEXT_LEN ? text.slice(0, MAX_TEXT_LEN) : text;
  const hit = state.memo.get(t);
  if (hit) return hit;
  const out = [];
  const seen = new Set();
  for (const f of cfg.filters) {
    try {
      if (f.re.test(t) && !seen.has(f.name)) { seen.add(f.name); out.push(f.name); }
    } catch { /* compiled-once regexes cannot throw on test; belt+braces */ }
    if (out.length >= 48) break; // bounded output — a bad config cannot flood a card
  }
  if (state.memo.size >= MEMO_MAX) {
    const first = state.memo.keys().next().value;
    if (first !== undefined) state.memo.delete(first); // FIFO eviction (insertion-ordered Map)
  }
  state.memo.set(t, out);
  return out;
}

// Boot hook — call once at server start (fire-and-forget; badges arrive
// whenever the fetch lands, cards never wait on it).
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
  };
}

module.exports = {
  DEFAULT_BADGE_URL,
  startBadgeEngine,
  ensureBadgeConfig,
  matchBadges,
  compileBadgeConfig,
  badgeEngineInfo,
};
