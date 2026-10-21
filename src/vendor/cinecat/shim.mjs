// src/vendor/cinecat/shim.mjs
// Node shim for the vendored CineCat providers bundle (beta.cinecat.eu's own
// obfuscated @p-stream/providers build, captured from the live site bundle
// 2026-10-22, task 309).
//
// WHY VENDORED: the site's 9 stream sources (Apollo 4K / ZCDN / Nesterov /
// Velora / Vienna / Chase / Stellar / Tokyo / Shibuya — 38 named servers incl.
// anime SUB/DUB/HSUB) are client-side scrapers with per-request signing
// (_pk/X-PS-Sig SHA-256 params), rotating hosts and CDN mirrors. Porting them
// by hand would fork badly; the repo already vendors upstream engines
// verbatim (stellar engine.wasm — Task 220). The bundle is self-contained ES
// modules (~4MB) that only need browser-ish globals at import time.
//
// Load order contract (IMPORTANT):
//   this shim's module body installs the globals synchronously, and the
//   bundle itself is only reached via the LAZY dynamic import in
//   loadCinecatProviders(). A static `import './Qz09uYWU.js'` anywhere would
//   hoist the bundle evaluation BEFORE the globals exist — BpaIgoJf.js (the
//   Svelte app runtime the bundle links against) touches window/document/
//   localStorage at module scope and would crash. Keep it lazy.

// ── 1. Browser-ish globals (idempotent — safe under ESM reloads) ─────────────
function __installCinecatBrowserGlobals() {
  const g = globalThis;

  if (!g.window) g.window = g;
  if (!g.self) g.self = g;

  if (!g.document) {
    const fakeEl = () => new Proxy({
      addEventListener() { }, removeEventListener() { }, setAttribute() { }, getAttribute: () => null,
      appendChild() { }, removeChild() { }, querySelector: () => null, querySelectorAll: () => [],
      classList: { add() { }, remove() { }, toggle() { } }, style: {}, dataset: {},
      attachShadow: () => fakeEl(), closest: () => null, contains: () => false,
    }, {
      get(t, p) { if (p in t) return t[p]; if (p === 'children' || p === 'childNodes') return []; return undefined; },
    });
    g.document = {
      createElement: () => fakeEl(), createTextNode: () => fakeEl(),
      querySelector: () => null, querySelectorAll: () => [],
      addEventListener() { }, removeEventListener() { },
      documentElement: fakeEl(), head: fakeEl(), body: fakeEl(),
      cookie: '', currentScript: null, readyState: 'complete', hidden: true,
    };
  }

  if (!g.location) {
    g.location = {
      href: 'https://beta.cinecat.eu/', origin: 'https://beta.cinecat.eu',
      protocol: 'https:', host: 'beta.cinecat.eu', hostname: 'beta.cinecat.eu',
      pathname: '/', search: '', hash: '',
    };
  }

  // In-memory web storage (the bundle's prefs store round-trips through it).
  for (const name of ['localStorage', 'sessionStorage']) {
    if (g[name]) continue;
    const store = new Map();
    g[name] = {
      getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
      setItem: (k, v) => store.set(String(k), String(v)),
      removeItem: (k) => store.delete(String(k)),
      clear: () => store.clear(),
      key: (i) => [...store.keys()][i] ?? null,
      get length() { return store.size; },
    };
  }

  if (!g.matchMedia) g.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { } });
  if (!g.requestAnimationFrame) g.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16);
  if (!g.cancelAnimationFrame) g.cancelAnimationFrame = (id) => clearTimeout(id);
}
__installCinecatBrowserGlobals();

// ── 2. ZCDN host rewrite ─────────────────────────────────────────────────────
// The bundle scrapes from zcdn.<random>.workers.dev mirrors that are per-IP
// rate-limited (measured 429 from sandbox AND from the site's own default);
// the canonical origin zcdn.bluevelvet.space (VITE_ZCDN_URL default in the
// site config, same thing makeCdnAwareStandardFetcher + worker-origin-rewrite
// redirect to in the real app) answered 200 for the same /cdn payloads.
const ZCDN_WORKERS_RE = /^https:\/\/zcdn\.[a-z0-9-]+\.workers\.dev(?=\/|$)/i;
export const ZCDN_ORIGIN = 'https://zcdn.bluevelvet.space';

export function rewriteCdnUrl(u) {
  return String(u).replace(ZCDN_WORKERS_RE, ZCDN_ORIGIN);
}

export function makeCinecatFetch(fetchImpl) {
  return (...args) => {
    if (typeof args[0] === 'string') args[0] = rewriteCdnUrl(args[0]);
    else if (args[0] && typeof args[0] === 'object' && typeof args[0].url === 'string') {
      try { args[0].url = rewriteCdnUrl(args[0].url); } catch { /* leave as-is */ }
    }
    return fetchImpl(...args);
  };
}

// ── 3. Lazy bundle load + providers singleton ────────────────────────────────
let bundlePromise = null;
let providersSingleton = null;

export function loadCinecatBundle() {
  if (!bundlePromise) {
    // url-import so the vendored files resolve regardless of bundling cwd
    bundlePromise = import('./Qz09uYWU.js').then((mod) => {
      if (typeof mod.a !== 'function' || typeof mod.s !== 'function' || !mod.u?.ANY) {
        throw new Error('cinecat bundle exports missing (a/s/u) — vendored file corrupted?');
      }
      return mod;
    }).catch((e) => { bundlePromise = null; throw e; });
  }
  return bundlePromise;
}

export async function loadCinecatProviders() {
  if (providersSingleton) return providersSingleton;
  const mod = await loadCinecatBundle();
  const fetchImpl = globalThis.fetch.bind(globalThis);
  // mod.s = makeStandardFetcher(fetch) — wraps to text; mod.a = makeProviders.
  // target ANY: source scrapers are egress-agnostic; proxiedFetcher same
  // fetcher (sources that demand an external CORS proxy simply fail closed).
  providersSingleton = mod.a({
    fetcher: mod.s(makeCinecatFetch(fetchImpl)),
    proxiedFetcher: mod.s(makeCinecatFetch(fetchImpl)),
    target: mod.u.ANY,
  });
  return providersSingleton;
}

// ── 4. Public shape helpers ──────────────────────────────────────────────────
export const CINECAT_SOURCE_IDS = ['apollo', 'zcdn', 'nesterov', 'velora', 'vienna', 'chase', 'stellar', 'tokyo', 'shibuya'];

export function prettyServerName(embedId) {
  const id = String(embedId || '');
  // 'tokyo-kyoto-dub' → Kyoto (DUB); 'nesterov-moscow' → Moscow; 'amethyst-file' → Amethyst File
  const parts = id.split('-').slice(1).filter(Boolean);
  if (!parts.length) return id;
  const tail = parts[parts.length - 1].toLowerCase();
  const words = (tail === 'sub' || tail === 'dub' || tail === 'hsub')
    ? parts.slice(0, -1)
    : parts;
  const name = words.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  const tag = tail === 'hsub' ? ' (HSUB)' : tail === 'dub' ? ' (DUB)' : tail === 'sub' ? ' (SUB)' : '';
  return (name || id) + tag;
}
