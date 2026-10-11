// src/nuvio/multishows.cjs
// multishows.top — movies / TV / anime provider (Task 173)
//
// CHAIN (fully reverse-engineered from the live site, measured end-to-end):
//
//   1. WAF JS challenge ("One moment, please…", wsidchk family, openresty):
//        GET / → challenge page embeds an obfuscated script that builds a form
//        (action = /<sha1>, method GET, fields wsidchk/pdata/id/ts/cttl).
//        We run that script in a Node `vm` sandbox with DOM stubs, capture the
//        constructed form fields, replay the GET, and receive the clearance
//        cookie `wssplashchk` (Max-Age 3600). The cookie is fingerprint-bound,
//        so EVERY multishows.top request in this module uses the same client
//        (got) + identical headers. Session cached ~50min; re-solved on any
//        challenge-page response (one automatic retry per request).
//
//   2. Title mapping: TMDB name+year → GET /search/<name> (server-rendered
//      Laravel/Livewire page) → result cards carry
//        href="https://multishows.top/(movie|tv-show)/<slug>", alt="<title>",
//        <span>YYYY</span> year + runtime spans. Best-match by normalized
//      title + type + year (±1).
//
//   3. Server list: detail pages (movie/<slug>, tv-show/<slug>) and EPISODE
//      pages (episode/<slug>/<s>-<e> — works for arbitrary S/E) embed a
//      Livewire "watch-component" whose wire:snapshot JSON carries
//      data.videos = [[{label, type, link}, …], …] — link = /embed/<id>.
//
//   4. Embed pages (/embed/<id>) wrap one of:
//        - gdmirrorbot.nl/embed/<sid> (site JS swaps domain → filesforever.link)
//        - strmup.to/<code>           (dead — parked domain, skipped)
//        - pixeldrain.dev/api/file/…  (Tryl server; observed dead on live
//          titles — skipped, our other pixeldrain sources cover pd files)
//      For gdmirrorbot: POST https://filesforever.link/embedhelper2.php
//        (sid, UserFavSite, currentDomain) → { sources: {<key>: {siteUrl,
//        friendlyName}}, mresult: base64(JSON) } → per-host file codes.
//
//   5. Host resolution — upnshare (multishows.upns.ink) + streamp2p
//      (multishows.strp2p.com) share the Vite player API family:
//        GET <host>/api/v1/video?id=<code>&w=1280&h=720&r=multishows.top
//      → hex body → AES-128-CBC (WebCrypto in the site bundle; we use node
//        crypto) with the STATIC key "kiemtienmua911ca" / IV
//        "1234567890oiuytr" (verified identical across every embed code —
//        the bundle derives both from location.protocol + a fixed table
//        entry, never from the hash) → JSON:
//          { title: "<release filename>",
//            source: "https://<ip>/v4/<token>/…/master.m3u8?v=…",
//            cfNative: "https://<host>/v4/pl/<cfDomain>/…/master.m3u8?k=…&kx=…",
//            subtitle: { "<lang>": "/path/<lang>.vtt#<lang>" }, … }
//      cfNative (host = the player domain itself, k/kx tokened ≈ 3.5h) is the
//      preferred URL — the raw `source` sits on a bare IP that 403s without
//      Origin/Referer; both are emitted with the host as Referer+Origin so
//      /proxy rewrites every variant/segment correctly.
//
//   6. Quality + audio enrichment: the master playlist is probed once
//      (#EXT-X-STREAM-INF RESOLUTION + #EXT-X-MEDIA AUDIO LANGUAGE codes),
//      giving exact tier (up to 4K — the site uploads 2160p files) and the
//      multi-audio track list (Hindi/English/Tamil/…, anime sub+dub files
//      carry both audios; the player switches tracks in-band).
//
//   Rate/latency: challenge (cold ≈2-3s) + search + detail + per-embed
//   chains (embedhelper + upns + p2p in parallel) — internal deadline 22s,
//   well under the source-level 25s race.

'use strict';

const vm = require('vm');
const crypto = require('crypto');

const SITE = 'https://multishows.top';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
// Identical headers on EVERY request — the WAF binds the clearance cookie to
// the client fingerprint, so the solver and the fetchers must not diverge.
const BASE_HEADERS = {
  'user-agent': UA,
  'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
};

// AES-128-CBC for the /api/v1/* payloads (static across all codes — verified
// on cf5b8a/ast5lp/skznje/6porhv/j3f8nc/t8mdl/yowmj8; derived in the site
// bundle from location.protocol + fixed table entries, not the embed hash).
const AES_KEY = 'kiemtienmua911ca';
const AES_IV = '1234567890oiuytr';

const INTERNAL_DEADLINE_MS = 28000;
const PAGE_TIMEOUT_MS = 10000;
const HOST_TIMEOUT_MS = 9000;
const MASTER_PROBE_TIMEOUT_MS = 5000;
const MAX_EMBEDS = 3;        // first N multishows embeds resolved (per title)
const MAX_SUBTITLES = 6;
const SEARCH_CACHE_TTL = 15 * 60 * 1000;
const DETAIL_CACHE_TTL = 10 * 60 * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Task 175: transport ring buffer — the debug route exposes the last N
// transport events so prod relay/direct behavior is observable end to end
// (the console capture closes too early for background pass logs).
const _trace = [];
const TRACE_MAX = 60;
function trace(msg) {
  const line = `${new Date().toISOString().slice(11, 19)} ${msg}`;
  _trace.push(line);
  if (_trace.length > TRACE_MAX) _trace.shift();
}

// ── got loader (got v14 is ESM; dynamic import works on Node 20) ────────────
let _gotPromise = null;
function getGot() {
  if (!_gotPromise) {
    _gotPromise = import('got').then((m) => m.got).catch(() => null);
  }
  return _gotPromise;
}

// ── AES hex decrypt ──────────────────────────────────────────────────────────
function decryptHexPayload(hex) {
  const clean = String(hex || '').trim();
  if (!clean || /[^0-9a-f]/i.test(clean) || clean.length % 2 !== 0) return null;
  try {
    const d = crypto.createDecipheriv('aes-128-cbc', AES_KEY, AES_IV);
    const out = Buffer.concat([d.update(Buffer.from(clean, 'hex')), d.final()]);
    const json = JSON.parse(out.toString('utf8'));
    return (json && typeof json === 'object') ? json : null;
  } catch {
    return null;
  }
}

// ── WAF challenge session ──────────────────────────────────────────────────
const SESSION_TTL_MS = 50 * 60 * 1000; // cookie Max-Age 3600 — refresh early
let _session = { cookie: '', at: 0 };
let _solveInFlight = null; // cold-start dedupe: a merged burst waits on ONE solve

function isChallengePage(body) {
  return typeof body === 'string' && (body.includes('wsidchk') || body.includes('One moment, please'));
}

// Run the challenge page's obfuscated script in a sandbox with DOM stubs and
// capture the form it submits (rotation-proof — never parse the obfuscation).
// Task 252 security-audit (CONFIRMED CRITICAL): the challenge script used to
// run against HOST-realm shims (document recorder, setTimeout, XMLHttpRequest,
// navigator, location, URLSearchParams) — any function/object from the host
// realm exposes .constructor.constructor == host Function, so a hostile
// bundle reached host `process`/`require` (fixture-proven). The shim is now
// built INSIDE the context by a bootstrap, so every constructor the bundle
// can reach belongs to the sandbox realm. Only realm-neutral strings
// (__ua/__site) cross the boundary, and the host reads results back through
// the contextified global after the run.
const SANDBOX_BOOTSTRAP = [
  "'use strict';",
  "var created = [];",
  "var byId = Object.create(null);",
  "var recorder = function (tag) {",
  "  var el = { _tag: tag, _children: [], style: {}, id: '', name: '', value: '', type: '', action: '', method: '', submitted: false };",
  "  el.appendChild = function (c) { el._children.push(c); return c; };",
  "  el.setAttribute = function (k, v) { el[k] = v; };",
  "  el.submit = function () { el.submitted = true; };",
  "  return el;",
  "};",
  "this.document = {",
  "  documentElement: recorder('html'),",
  "  body: recorder('body'),",
  "  getElementById: function (id) { if (!byId[id]) byId[id] = recorder('div#' + id); return byId[id]; },",
  "  createElement: function (tag) { var el = recorder(tag); created.push(el); return el; },",
  "  addEventListener: function (_e, fn) { try { if (fn) fn(); } catch (e) { /* self-defense noise */ } },",
  "  attachEvent: function (_e, fn) { try { if (fn) fn(); } catch (e) { /* noop */ } },",
  "  readyState: 'complete',",
  "  cookie: '',",
  "};",
  "this.window = this;",
  "this.globalThis = this;",
  "this.setTimeout = function (fn) { try { fn(); } catch (e) { /* noop */ } return 0; };",
  "this.clearTimeout = function () {};",
  "this.XMLHttpRequest = function XMLHttpRequest() {};",
  "this.XMLHttpRequest.prototype.open = function () {};",
  "this.XMLHttpRequest.prototype.send = function () {};",
  "this.XMLHttpRequest.prototype.setRequestHeader = function () {};",
  "this.navigator = {",
  "  userAgent: String(this.__ua || ''),",
  "  appVersion: '5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',",
  "  languages: ['en-US', 'en'],",
  "  language: 'en-US',",
  "  plugins: { length: 0 },",
  "  mimeTypes: { length: 0 },",
  "  webdriver: false,",
  "};",
  "this.location = { href: String(this.__site || ''), reload: function () {} };",
  "this.URLSearchParams = function URLSearchParams(init) { this._m = new Map();",
  "  if (typeof init === 'string') {",
  "    var parts = init.replace(/^\\?/, '').split('&');",
  "    for (var i = 0; i < parts.length; i++) {",
  "      if (!parts[i]) continue;",
  "      var eq = parts[i].indexOf('=');",
  "      var k = eq < 0 ? parts[i] : parts[i].slice(0, eq);",
  "      var v = eq < 0 ? '' : parts[i].slice(eq + 1);",
  "      try { k = decodeURIComponent(k); } catch (e) {}",
  "      try { v = decodeURIComponent(v); } catch (e) {}",
  "      this.append(k, v);",
  "    }",
  "  } else if (init && typeof init === 'object') {",
  "    var it = init[Symbol.iterator];",
  "    if (typeof it === 'function') { for (var kv of init) this.append(kv[0], kv[1]); }",
  "    else { for (var p in init) if (Object.prototype.hasOwnProperty.call(init, p)) this.append(p, init[p]); }",
  "  }",
  "};",
  "this.URLSearchParams.prototype.append = function (k, v) { var a = this._m.get(k) || []; a.push(String(v)); this._m.set(k, a); };",
  "this.URLSearchParams.prototype.set = function (k, v) { this._m.set(k, [String(v)]); };",
  "this.URLSearchParams.prototype.get = function (k) { var a = this._m.get(k); return a ? a[0] : null; };",
  "this.URLSearchParams.prototype.getAll = function (k) { return (this._m.get(k) || []).slice(); };",
  "this.URLSearchParams.prototype.has = function (k) { return this._m.has(k); };",
  "this.URLSearchParams.prototype.delete = function (k) { this._m.delete(k); };",
  "this.URLSearchParams.prototype.forEach = function (fn, self) { for (var e of this._m) for (var v of e[1]) fn.call(self, v, e[0], this); };",
  "this.URLSearchParams.prototype.entries = function* () { for (var e of this._m) for (var v of e[1]) yield [e[0], v]; };",
  "this.URLSearchParams.prototype.keys = function* () { for (var e of this._m) yield e[0]; };",
  "this.URLSearchParams.prototype.values = function* () { for (var e of this._m) for (var v of e[1]) yield v; };",
  "this.URLSearchParams.prototype.toString = function () {",
  "  var out = [];",
  "  for (var e of this._m) for (var v of e[1]) out.push(encodeURIComponent(e[0]) + '=' + encodeURIComponent(v));",
  "  return out.join('&');",
  "};",
].join('\n');

function buildChallengeQuery(challengeHtml) {
  const scripts = [...challengeHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const script = scripts.find((s) => s.includes('wsidchk') && s.length > 800);
  if (!script) throw new Error('challenge script not found');

  // Task 253 security-audit run-2 (CRITICAL reval: scraper-vm-host-realm-leak):
  // vm.createContext(sandbox) contextifies through a global-proxy interceptor
  // whose property lookup walks the sandbox object's FULL prototype chain — a
  // plain host-realm object therefore leaks host Object.prototype.constructor
  // (host Function) into unqualified global resolution inside the context, so
  // `constructor.constructor('return process')()` reached the HOST process even
  // with the 1.8.7 in-context shims (they only covered the shim-object paths).
  // A null-prototype sandbox cuts that chain; both fix shapes were validated
  // against the real bootstrap (escape blocked, shims functionally unchanged).
  const sandbox = Object.assign(Object.create(null), { __ua: UA, __site: SITE });
  const ctx = vm.createContext(sandbox);
  vm.runInContext(SANDBOX_BOOTSTRAP, ctx, { timeout: 1000 });
  vm.runInContext(script, ctx, { timeout: 5000 });

  const created = vm.runInContext('created', ctx, { timeout: 1000 });
  const form = created.find((e) => e._tag === 'form' && e.submitted);
  if (!form) throw new Error('no submitted form captured');
  const fields = {};
  // Task 253 run-2 (confirmed low: vm-readback-host-stack-timeout-bypass):
  // String() on a sandbox-realm value invokes its toString/valueOf on the HOST
  // stack, outside any vm timeout — a hostile challenge page can block the
  // event loop from a planted field value. Accept primitives only; anything
  // else is dropped (real WAF forms use string field values).
  for (const c of form._children) {
    if (!c.name) continue;
    const v = c.value;
    if (typeof v === 'string') fields[c.name] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') fields[c.name] = String(v);
  }
  return { action: new URL(form.action, SITE).toString(), fields, method: String(form.method || 'GET').toUpperCase() };
}

async function solveChallenge() {
  const got = await getGot();
  if (!got) throw new Error('got unavailable');
  const first = await got(SITE, {
    headers: BASE_HEADERS,
    throwHttpErrors: false,
    followRedirect: true,
    timeout: { connect: DIRECT_CONNECT_TIMEOUT_MS, request: DIRECT_REQUEST_TIMEOUT_MS },
  });
  const body = typeof first.body === 'string' ? first.body : '';
  if (!isChallengePage(body)) return ''; // no challenge — nothing to clear
  const { action, fields, method } = buildChallengeQuery(body);
  const target = method === 'GET'
    ? action + '?' + new URLSearchParams(fields).toString()
    : action;
  const res = await got(target, {
    method,
    ...(method === 'POST' ? { form: fields } : {}),
    headers: { ...BASE_HEADERS, referer: SITE + '/', origin: new URL(SITE).origin },
    throwHttpErrors: false,
    followRedirect: false,
    timeout: { connect: DIRECT_CONNECT_TIMEOUT_MS, request: DIRECT_REQUEST_TIMEOUT_MS },
  });
  const cookies = (res.headers['set-cookie'] || [])
    .map((c) => String(c).split(';')[0])
    .filter(Boolean);
  if (!cookies.length) throw new Error('challenge solved but no clearance cookie');
  return cookies.join('; ');
}

async function ensureSession() {
  if (_session.cookie && Date.now() - _session.at < SESSION_TTL_MS) return _session.cookie;
  // Task 173: merged sweeps fire the source from multiple waves at once on a
  // cold boot — solve ONCE and share the clearance (parallel solves would
  // hammer the WAF and each mint its own cookie).
  if (!_solveInFlight) {
    _solveInFlight = solveChallenge()
      .then((cookie) => {
        if (cookie) _session = { cookie, at: Date.now() };
        return _session.cookie;
      })
      .finally(() => { _solveInFlight = null; });
  }
  return _solveInFlight;
}

function invalidateSession() { _session = { cookie: '', at: 0 }; }

// ── transport ladder for multishows.top pages ─────────────────────────────
// The site's host (103.161.46.28) TCP-blocks Render's datacenter IP range
// entirely (measured 2026-10-04: connection dies on 443 AND 80 from prod
// egress while filesforever/upns/p2p stay reachable). The same pages fetch
// cleanly through the allorigins text-relay (their egress passes the WAF —
// the real page arrives challenge-free), so page fetches fall back to it
// automatically. The relay is sticky for a while after a direct failure so
// we don't pay the connect-timeout penalty on every request, and direct
// stays preferred (cookie-solver path) in case the block is lifted.
const RELAY_BASE = 'https://api.allorigins.win/raw?url=';
const RELAY_JSON_BASE = 'https://api.allorigins.win/get?url=';
const RELAY_TIMEOUT_MS = 12000;
const DIRECT_CONNECT_TIMEOUT_MS = 3500; // TCP-block class dies here, fast
const DIRECT_REQUEST_TIMEOUT_MS = 6000;
let _directBlockedUntil = 0;
const _pageInFlight = new Map(); // page url → Promise<html> (Task 175 single-flight)

// Task 175 (measured live): allorigins 522/500-storms return FAST (0.3-19s)
// and per-URL success is probabilistic — single attempts failed 6+ times in a
// row while the retry loop landed a 200 on attempt 2-5. But the relay is ALSO
// rate-limited at its own edge (the AcerMovies Task 84b lesson, and measured
// here: "[acermovies] relay rate-limited" from the shared egress) — hammering
// it with retries makes everything worse. So: a shared pacing gate (min gap
// between relay STARTS) + a 90s cooldown on rate-limit signatures + at most 3
// attempts per page (allorigins raw → allorigins /get → codetabs, whose bad
// minutes are uncorrelated with allorigins').
let _relayCooldownUntil = 0;
let _lastRelayStart = 0;
const RELAY_MIN_GAP_MS = 600;
const RELAY_RATE_LIMIT_COOLDOWN_MS = 90 * 1000;

async function relayOnce(got, target, isJson) {
  const now = Date.now();
  if (now < _relayCooldownUntil) return null;
  const gap = now - _lastRelayStart;
  if (gap < RELAY_MIN_GAP_MS) await sleep(RELAY_MIN_GAP_MS - gap);
  _lastRelayStart = Date.now();
  const svc = target.includes('allorigins') ? 'allorigins' : 'codetabs';
  let res;
  try {
    res = await got(target, {
      headers: { 'user-agent': UA, accept: 'text/html,*/*' },
      throwHttpErrors: false,
      followRedirect: true,
      timeout: { request: RELAY_TIMEOUT_MS },
    });
  } catch (e) {
    trace(`relay ${svc} NETERR ${String(e?.message || e).slice(0, 60)}`);
    throw e;
  }
  trace(`relay ${svc} ${res.statusCode} len=${String(res.body || '').length}`);
  if (res.statusCode === 429 || (res.statusCode === 403 && String(res.body || '').length < 500)) {
    _relayCooldownUntil = Date.now() + RELAY_RATE_LIMIT_COOLDOWN_MS;
    console.log(`[MultiShows] relay rate-limited (${res.statusCode}) — pausing ${RELAY_RATE_LIMIT_COOLDOWN_MS / 1000}s`);
    return null;
  }
  if (res.statusCode !== 200) return null;
  if (!isJson) {
    const body = typeof res.body === 'string' ? res.body : '';
    return body.length > 500 ? body : null;
  }
  try {
    const j = JSON.parse(typeof res.body === 'string' ? res.body : '{}');
    const contents = j && typeof j.contents === 'string' ? j.contents : '';
    return contents.length > 500 ? contents : null;
  } catch { return null; }
}

async function fetchViaRelay(pathOrUrl) {
  const got = await getGot();
  if (!got) return '';
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : SITE + pathOrUrl;
  const enc = encodeURIComponent(url);
  // each entry: [target, isJsonWrapper] — raw endpoints answer with the page
  // body itself, the /get endpoint wraps it as {contents}
  const targets = [
    [RELAY_BASE + enc, false],
    [RELAY_JSON_BASE + enc, true],
    ['https://api.codetabs.com/v1/proxy?quest=' + enc, false],
    // Task 190: cors.lol — the one relay that stayed fast-alive during the
    // 2026-10 allorigins/codetabs tarpit window (429-quota'd; the shared
    // rate-limit cooldown below absorbs its bad minutes, same discipline
    // the nxsha mirror ladder uses).
    ['https://api.cors.lol/?url=' + enc, false],
  ];
  for (let attempt = 0; attempt < targets.length; attempt++) {
    if (Date.now() < _relayCooldownUntil) return '';
    try {
      const html = await relayOnce(got, targets[attempt][0], targets[attempt][1]);
      if (html) return html;
    } catch { /* next attempt */ }
    if (attempt < targets.length - 1) await sleep(900);
  }
  return '';
}

// GET a multishows.top page: direct (challenge session) → relay fallback.
// One automatic re-solve when the WAF re-challenges a direct response.
// Task 175: single-flight per URL — the parallel azona fallback resolves the
// same paths in the same tick; one direct/relay fetch serves both callers.
// PLUS a 5min TTL page cache (bounded): a relayed page costs up to 4 relay
// attempts, and the provider + fallback passes (and repeated probes) hit the
// SAME embed/detail/search URLs — the second reader must never re-relay.
const PAGE_CACHE_TTL_MS = 5 * 60 * 1000;
const _pageCache = new Map(); // url → { at, html }

async function fetchSitePage(pathOrUrl, { referer } = {}) {
  const got = await getGot();
  if (!got) return '';
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : SITE + pathOrUrl;
  const hit = _pageCache.get(url);
  if (hit && Date.now() - hit.at < PAGE_CACHE_TTL_MS) return hit.html;
  const inflight = _pageInFlight.get(url);
  if (inflight) return inflight;
  const p = (async () => {
    const directDead = Date.now() < _directBlockedUntil;
    trace(`page ${pathOrUrl.slice(0, 60)} ${directDead ? 'direct-blocked -> relay' : 'direct first'}`);
    if (!directDead) {
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          const cookie = await ensureSession();
          const res = await got(url, {
            headers: { ...BASE_HEADERS, ...(cookie && { cookie }), ...(referer && { referer }) },
            throwHttpErrors: false,
            followRedirect: true,
            timeout: { connect: DIRECT_CONNECT_TIMEOUT_MS, request: DIRECT_REQUEST_TIMEOUT_MS },
          });
          const body = typeof res.body === 'string' ? res.body : '';
          if (res.statusCode === 200 && !isChallengePage(body)) {
            // Task 210: persist any clearance/session cookies the PASSING
            // response set — the Livewire POST in livewireSearch() needs the
            // same session the page GET used (cookieless POST → wait-gated).
            const setc = res.headers['set-cookie'] || [];
            if (setc.length) {
              const fresh = setc.map((c) => String(c).split(';')[0]).filter(Boolean).join('; ');
              if (fresh) _session = { cookie: fresh, at: Date.now() };
            }
            return body;
          }
          if (res.statusCode === 404 || res.statusCode >= 500) return body;
          invalidateSession();
        }
      } catch {
        // network-level failure (TCP block class) → mark + fall through to relay
      }
      // Task 175: the Render TCP block is PERMANENT (site host 103.161.46.28
      // drops datacenter ranges — Task 173b measurement), and re-probing it
      // every 10min burned 7-14s of direct connect-timeouts per window. The
      // failure class here is a network-level throw (SYN drop), not an HTTP
      // answer — remember it for 45min; the sticky direct-first path still
      // returns automatically in case the site lifts the block.
      _directBlockedUntil = Date.now() + 45 * 60 * 1000;
    }
    const rel = await fetchViaRelay(pathOrUrl);
    // Task 230: relay responses are NEVER challenge-checked today — the relay
    // fetches cookieless, so a WAF-protected path ALWAYS answers the relay
    // with the "One moment, please…" challenge page. That page then (a) got
    // CACHED as a real page below (length > 500) and (b) parsed as a real
    // detail page → "no server embeds on page" for the whole TTL — the
    // chronic zero. A relay page that carries the challenge marker is a
    // FAILED fetch: do not cache it, do not parse it, report empty honestly.
    if (rel && isChallengePage(rel)) {
      trace(`page ${pathOrUrl.slice(0, 60)} relay → CHALLENGE PAGE (rejected, not cached)`);
      return '';
    }
    trace(`page ${pathOrUrl.slice(0, 60)} relay ${rel ? 'OK ' + rel.length + 'B' : 'EMPTY'}`);
    return rel;
  })();
  _pageInFlight.set(url, p);
  try {
    const html = await p;
    // cache only real pages; a bounded map keeps runaway varieties in check
    if (html && html.length > 500) {
      if (_pageCache.size > 120) _pageCache.clear();
      _pageCache.set(url, { at: Date.now(), html });
    }
    return html;
  } finally { _pageInFlight.delete(url); }
}

// ── text helpers ─────────────────────────────────────────────────────────────
const normTitle = (s) => String(s || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

function decodeEntities(s) {
  return String(s || '')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

// ── search + match ───────────────────────────────────────────────────────────
const _searchCache = new Map(); // normName → { at, cards }

function parseSearchCards(html) {
  const out = [];
  const re = /href="https:\/\/multishows\.top\/(movie|tv-show)\/([a-z0-9-]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const type = m[1] === 'movie' ? 'movie' : 'series';
    const slug = m[2];
    // Card tail: title in <img alt>, year in the first <span>YYYY</span> before
    // the next result anchor (nav/footer links carry no alt/year — filtered by
    // requiring the alt text).
    const chunk = html.slice(m.index, m.index + 2200);
    const alt = chunk.match(/alt="([^"]{2,120})"/);
    const yearM = chunk.match(/<span>((?:19|20)\d{2})<\/span>/);
    if (!alt) continue;
    out.push({ type, slug, title: decodeEntities(alt[1]), year: yearM ? Number(yearM[1]) : null });
  }
  // dedupe (same slug can repeat across grid sections)
  const seen = new Set();
  return out.filter((c) => (seen.has(c.type + '/' + c.slug) ? false : (seen.add(c.type + '/' + c.slug), true)));
}

// Task 210: the search page STOPPED server-rendering results (measured
// 2026-10-08: /search/<q> ships the component shell with data.q="" and zero
// result anchors) — the grid now populates via a Livewire update round-trip.
// This mirrors the browser: extract the search-component snapshot + CSRF from
// the page, POST /livewire/update with updates.q=<name>, parse effects.html
// with the same parseSearchCards. Direct-egress ONLY (the POST cannot ride
// the GET-only allorigins relay that Render's TCP-blocked egress needs) — on
// a relay-latched egress we return [] and the slug-fallback stays the path.
const _lwCache = new Map(); // normName → { at, cards }
const LW_CACHE_TTL = 10 * 60 * 1000;

function decodeHtmlAttr(s) {
  return String(s || '')
    .replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

async function livewireSearch(name) {
  const key = normTitle(name);
  if (!key) return [];
  const hit = _lwCache.get(key);
  if (hit && Date.now() - hit.at < LW_CACHE_TTL) return hit.cards;
  if (Date.now() < _directBlockedUntil) return []; // relay-mode: POST unreachable
  try {
    // Task 210: page GET via the shared ladder (both gate classes handled,
    // session cookies now persisted by fetchSitePage on pass). The Livewire
    // CSRF is session-bound — the POST must ride the SAME session.
    const got = await getGot();
    if (!got) return [];
    const pageHtml = await fetchSitePage('/search/' + encodeURIComponent(name));
    if (!pageHtml || !pageHtml.includes('livewireScriptConfig')) return [];
    const pageCookies = (await ensureSession() || '').split('; ').filter(Boolean);
    // Livewire's CSRF comes from window.livewireScriptConfig (NOT the meta
    // csrf-token — measured 419 when the meta value was used: the meta token
    // is session-render-bound, the scriptconfig one is the update-endpoint's).
    let csrf = (pageHtml.match(/livewireScriptConfig\s*=\s*\{[^}]*"csrf":"([^"]+)"/) || [])[1];
    if (!csrf) csrf = (pageHtml.match(/csrf-token" content="([^"]+)"/) || [])[1];
    let qSnap = null;
    for (const m of pageHtml.matchAll(/wire:snapshot="([^"]+)"/g)) {
      try {
        const s = JSON.parse(decodeHtmlAttr(m[1]));
        if (s && s.data && 'q' in s.data) { qSnap = s; break; }
      } catch { }
    }
    if (!qSnap || !csrf) { trace('livewire: no q-snapshot/csrf on page'); return []; }

    const payload = {
      _token: csrf,
      components: [{
        snapshot: JSON.stringify(qSnap),
        updates: { q: String(name) },
        calls: [],
      }],
    };
    const res = await got(SITE + '/livewire/update', {
      method: 'POST',
      headers: {
        ...BASE_HEADERS,
        ...(pageCookies.length && { cookie: pageCookies.join('; ') }),
        'content-type': 'application/json',
        'x-csrf-token': csrf,
        'x-livewire': '3',
        referer: SITE + '/search/' + encodeURIComponent(name),
        origin: new URL(SITE).origin,
      },
      body: JSON.stringify(payload),
      throwHttpErrors: false,
      followRedirect: false,
      timeout: { connect: DIRECT_CONNECT_TIMEOUT_MS, request: DIRECT_REQUEST_TIMEOUT_MS },
    });
    // Task 210: one wait-gate retry — the "One moment, please…" gate can arm
    // on the POST even with a good session (it re-arms per request window);
    // the browser contract is wait ~5s and replay, so mirror that once.
    let r = res;
    let bodyText = typeof res.body === 'string' ? res.body : '';
    if (isChallengePage(bodyText) || (r.statusCode === 200 && !bodyText.startsWith('{'))) {
      const setc = res.headers['set-cookie'] || [];
      const fresh = setc.map((c) => String(c).split(';')[0]).filter(Boolean).join('; ');
      if (fresh) _session = { cookie: fresh, at: Date.now() };
      await new Promise((resolve) => setTimeout(resolve, 5500));
      r = await got(SITE + '/livewire/update', {
        method: 'POST',
        headers: {
          ...BASE_HEADERS,
          ...((fresh || pageCookies.join('; ')) && { cookie: fresh || pageCookies.join('; ') }),
          'content-type': 'application/json',
          'x-csrf-token': csrf,
          'x-livewire': '3',
          referer: SITE + '/search/' + encodeURIComponent(name),
          origin: new URL(SITE).origin,
        },
        body: JSON.stringify(payload),
        throwHttpErrors: false,
        followRedirect: false,
        timeout: { connect: DIRECT_CONNECT_TIMEOUT_MS, request: DIRECT_REQUEST_TIMEOUT_MS },
      });
      bodyText = typeof r.body === 'string' ? r.body : '';
    }
    if (r.statusCode !== 200 || !bodyText.startsWith('{')) {
      trace(`livewire update → HTTP ${r.statusCode} (non-JSON: ${bodyText.slice(0, 48).replace(/\s+/g, ' ')})`);
      if (isChallengePage(bodyText)) { invalidateSession(); }
      return [];
    }
    const j = JSON.parse(bodyText);
    const html = j && j.components && j.components[0] && j.components[0].effects && j.components[0].effects.html;
    if (!html) { trace('livewire: no effects.html in response'); return []; }
    const cards = parseSearchCards(html);
    trace(`livewire search "${String(name).slice(0, 24)}" → ${cards.length} card(s)`);
    if (_lwCache.size > 120) _lwCache.clear();
    _lwCache.set(key, { at: Date.now(), cards });
    return cards;
  } catch (e) {
    trace('livewire search failed: ' + String(e.message || e).slice(0, 60));
    return [];
  }
}

async function searchTitle(name) {
  const key = normTitle(name);
  if (!key) return [];
  const hit = _searchCache.get(key);
  if (hit && Date.now() - hit.at < SEARCH_CACHE_TTL) return hit.cards;
  const body = await fetchSitePage('/search/' + encodeURIComponent(name));
  let cards = body ? parseSearchCards(body) : [];
  // Task 210: the static page no longer server-renders results (q="" shell)
  // — drive the Livewire update round-trip when the shell yields nothing.
  if (!cards.length) cards = await livewireSearch(name);
  // bounded cache — a runaway title variety must not grow the map forever
  if (_searchCache.size > 200) _searchCache.clear();
  _searchCache.set(key, { at: Date.now(), cards });
  return cards;
}

function scoreCandidate(card, { name, year, type }) {
  if (card.type !== type) return 0; // type is authoritative from TMDB
  const a = normTitle(name);
  const b = normTitle(card.title);
  const slugB = normTitle(card.slug.replace(/-/g, ' '));
  let score = 0;
  if (b === a || slugB === a) score = 100;
  else if (b.includes(a) || a.includes(b)) score = 82 * Math.min(a.length, b.length) / Math.max(a.length, b.length);
  else {
    // token overlap (handles subtitle ordering differences)
    const at = new Set(a.split(' '));
    const bt = b.split(' ');
    const overlap = bt.filter((t) => at.has(t)).length;
    if (bt.length > 0) score = Math.round(70 * overlap / Math.max(bt.length, at.size));
  }
  if (score <= 0) return 0;
  if (year && card.year && Math.abs(card.year - Number(year)) > 1) score -= 30;
  return score;
}

// Task 210: sitemap-driven catalog index — the /search page stopped
// server-rendering results and the Livewire POST is wait-gated from this
// egress class, but sitemap_post_{1..3}.xml carry the WHOLE catalog
// (movie/<slug> + tv-show/<slug>, 1000/shard, measured 2026-10-08) and ride
// the same GET-only ladder (relay included) as every other page. Matching
// runs locally on slug tokens — no per-request site hit at all.
const _smCache = { at: 0, cards: [] };
const SITEMAP_TTL_MS = 30 * 60 * 1000;

function slugToCard(url) {
  const m = String(url || '').match(/multishows\.top\/(movie|tv-show)\/([a-z0-9-]+)\/?$/);
  if (!m) return null;
  return { type: m[1] === 'movie' ? 'movie' : 'series', slug: m[2], title: (m[2] || '').replace(/-/g, ' '), year: null };
}

async function sitemapCards() {
  if (_smCache.cards.length && Date.now() - _smCache.at < SITEMAP_TTL_MS) return _smCache.cards;
  const seen = new Set();
  const out = [];
  // Task 210: fetch all shards in PARALLEL — sequential + slow-relay rounds
  // blew the 28s sweep deadline before shard 1 even landed (measured prod 0
  // for catalog titles); parallel cuts the wall time 3× and the 30-min cache
  // makes later rounds free.
  const xmls = await Promise.all([1, 2, 3].map((shard) => fetchSitePage(`/sitemap_post_${shard}.xml`)));
  for (const xml of xmls) {
    if (!xml || xml.includes('One moment')) continue;
    for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const c = slugToCard(m[1]);
      if (!c || seen.has(c.type + '/' + c.slug)) continue;
      seen.add(c.type + '/' + c.slug);
      out.push(c);
    }
  }
  trace(`sitemap index → ${out.length} catalog entries`);
  if (out.length) { _smCache.cards = out; _smCache.at = Date.now(); }
  return out;
}

// Task 210b: on a relay-latched egress (Render) the sitemap shards tarpit —
// but they're a ONE-TIME warm cost. Kick the fetch in the BACKGROUND on the
// first request; once cached (30min TTL) every later findTitle matches for
// free. Returns immediately; never blocks the request.
let _smWarm = null;
function warmSitemapInBackground() {
  if (_smCache.cards.length && Date.now() - _smCache.at < SITEMAP_TTL_MS) return;
  if (!_smWarm) {
    _smWarm = sitemapCards().catch(() => []).finally(() => { _smWarm = null; });
  }
}

// Task 210b: trending/listing pages — relay-sized (~40-100KB via allorigins,
// measured vs 130KB+ sitemap shards that tarpit) discovery source carrying
// proper movie/tv-show anchors. Cached 30min like the sitemap index.
const _trendingCache = { at: 0, cards: [] };
async function trendingCards() {
  if (_trendingCache.cards.length && Date.now() - _trendingCache.at < SITEMAP_TTL_MS) return _trendingCache.cards;
  const seen = new Set();
  const out = [];
  const pages = await Promise.all([fetchSitePage('/trending'), fetchSitePage('/movies')]);
  for (const html of pages) {
    if (!html || html.includes('One moment')) continue;
    for (const c of parseSearchCards(html)) {
      if (seen.has(c.type + '/' + c.slug)) continue;
      seen.add(c.type + '/' + c.slug);
      out.push(c);
    }
  }
  trace(`trending/listing index → ${out.length} entries`);
  if (out.length) { _trendingCache.cards = out; _trendingCache.at = Date.now(); }
  return out;
}

async function findTitle(name, year, type, deadlineAt) {
  // Task 210c: deadline guard — the discovery layers run on slow relays on
  // Render; without a cap the trending fetch + probes ate 77s (measured) while
  // the sweep deadline is 28s. min(12s) per network layer, skip when cold.
  const remainingMs = () => (deadlineAt ? deadlineAt - Date.now() : 12000);
  const raceCap = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), Math.max(1, ms)))]);
  const cards = await searchTitle(name);
  let best = null;
  let bestScore = 0;
  for (const c of cards) {
    const s = scoreCandidate(c, { name, year, type });
    if (s > bestScore) { best = c; bestScore = s; }
  }
  if (best && bestScore >= 55) return best;
  // Task 210: sitemap-catalog match (GET-only, relay-compatible — supersedes
  // the single-slug guess below, which it includes as a special case).
  warmSitemapInBackground(); // one-time warm; never blocks this request
  const _t0 = Date.now();
  const _layers = ['search:0'];
  const probeCandidate = async (c) => {
    const detailPath = (c.type === 'series' ? 'tv-show/' : 'movie/') + c.slug;
    const detail = await getDetailEmbeds(detailPath, { probeOnly: true });
    if (detail && detail.embeds.length > 0) {
      return { type: c.type, slug: c.slug, title: name, year: Number(year) || null };
    }
    return null;
  };
  if (_smCache.cards.length && Date.now() - _smCache.at < SITEMAP_TTL_MS) {
    _layers.push(`sitemap:${_smCache.cards.length}`);
    let smBest = null;
    let smScore = 0;
    for (const c of _smCache.cards) {
      const s = scoreCandidate(c, { name, year: null, type });
      if (s > smScore) { smBest = c; smScore = s; }
    }
    if (smBest && smScore >= 55) {
      _layers.push(`sm-match:${smBest.slug.slice(0, 24)}`);
      const hit = await probeCandidate(smBest);
      if (hit) return hit;
      _layers.push('sm-probe:0');
    }
  } else {
    _layers.push('sitemap:cold');
  }
  // Task 210b: trending/listing pages — relay-sized discovery (the sitemap
  // shards tarpit through the relay on Render; /trending + /movies don't).
  const tr = await raceCap(trendingCards(), Math.min(12000, Math.max(2000, remainingMs() - 4000)));
  if (tr === null) _layers.push('trending:timeout');
  else if (tr.length) {
    _layers.push(`trending:${tr.length}`);
    let trBest = null;
    let trScore = 0;
    for (const c of tr) {
      const s = scoreCandidate(c, { name, year: null, type });
      if (s > trScore) { trBest = c; trScore = s; }
    }
    if (trBest && trScore >= 55) {
      _layers.push(`tr-match:${trBest.slug.slice(0, 24)}`);
      const hit = await probeCandidate(trBest);
      if (hit) return hit;
      _layers.push('tr-probe:0');
    }
  } else {
    _layers.push('trending:0');
  }
  // Fallback: slugified direct hit (search index sometimes lags fresh uploads)
  const slug = normTitle(name).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug) {
    _layers.push('slug-guess');
    const detailPath = (type === 'series' ? 'tv-show/' : 'movie/') + slug;
    const detail = await raceCap(getDetailEmbeds(detailPath, { probeOnly: true }), Math.min(8000, Math.max(1000, remainingMs())));
    if (detail && detail.embeds.length > 0) return { type, slug, title: name, year: Number(year) || null };
  }
  console.log(`[MultiShows] discovery miss [${_layers.join(' → ')}] ${(Date.now() - _t0) / 1000}s`);
  return null;
}

// ── detail / episode page → server list ──────────────────────────────────────
const _detailCache = new Map(); // path → { at, embeds }

function parseWatchEmbeds(detailHtml) {
  const decoded = detailHtml
    .match(/wire:snapshot="([^"]+)"/g)
    ?.map((m) => decodeEntities(m.slice('wire:snapshot="'.length, -1))) || [];
  const wc = decoded.find((s) => s.includes('watch-component'));
  if (!wc) return [];
  try {
    const j = JSON.parse(wc);
    const groups = (j.data && j.data.videos && j.data.videos[0]) || [];
    return groups
      .map((g) => (Array.isArray(g) ? g[0] : g))
      .filter((v) => v && v.link && typeof v.link === 'string')
      .map((v) => ({ label: String(v.label || 'Server'), type: String(v.type || 'embed'), link: v.link }));
  } catch {
    return [];
  }
}

async function getDetailEmbeds(detailPath, { probeOnly = false } = {}) {
  // Task 230: EMPTY parses (relay-WAF window) cache for 1/10th the TTL — a
  // recovered page or lifted block is picked up in ~1min, not 10.
  const hit = _detailCache.get(detailPath);
  if (hit && Date.now() - hit.at < (hit.embeds.length ? DETAIL_CACHE_TTL : DETAIL_CACHE_TTL / 10)) return hit;
  const html = await fetchSitePage('/' + detailPath, { referer: SITE + '/' });
  const embeds = html && !isChallengePage(html) ? parseWatchEmbeds(html) : [];
  const found = { embeds };
  if (!probeOnly) {
    // Task 189: cap — this Map had read-side TTL only, so distinct episode
    // paths accumulated forever while sibling _pageCache/_searchCache are
    // capped. Evict-oldest keeps the same shape the sibling caches use.
    if (_detailCache.size >= 200) _detailCache.delete(_detailCache.keys().next().value);
    _detailCache.set(detailPath, { at: Date.now(), ...found });
  }
  return found;
}

// ── embed page → inner player ────────────────────────────────────────────────
async function resolveMultishowsEmbed(embedUrl) {
  const html = await fetchSitePage(embedUrl, { referer: SITE + '/' });
  if (!html) { trace(`embed ${embedUrl.slice(-20)} no page`); return null; }
  const iframe = html.match(/<iframe[^>]*src="(https?:\/\/[^"]+)"/)?.[1];
  const source = html.match(/<source[^>]*src="(https?:\/\/[^"]+)"/)?.[1];
  if (iframe && /gdmirrorbot\.nl|filesforever\.link/i.test(iframe)) {
    const sid = iframe.match(/\/embed\/([a-z0-9]+)/i)?.[1];
    trace(`embed ${embedUrl.slice(-20)} mirrorbot sid=${sid || 'none'}`);
    return sid ? { kind: 'mirrorbot', sid } : null;
  }
  // strmup.to (parked/dead) and pixeldrain Tryl (observed dead) skipped —
  // documented in the Task 173 worklog entry.
  trace(`embed ${embedUrl.slice(-20)} unwired (${(iframe || source || 'no player').slice(0, 50)})`);
  return null;
}

// ── gdmirrorbot embedhelper ──────────────────────────────────────────────────
async function mirrorbotHostCodes(sid) {
  const got = await getGot();
  if (!got) return null;
  let res;
  try {
    res = await got('https://filesforever.link/embedhelper2.php', {
      method: 'POST',
      form: { sid, UserFavSite: 'multishows.top', currentDomain: 'multishows.top' },
      headers: {
        'user-agent': UA,
        referer: 'https://filesforever.link/embed/' + sid,
        origin: 'https://filesforever.link',
      },
      throwHttpErrors: false,
      timeout: { request: HOST_TIMEOUT_MS },
    });
  } catch (e) {
    console.log(`[MultiShows] embedhelper ${sid}: network error ${e?.message || e}`);
    return null;
  }
  const rawBody = typeof res.body === 'string' ? res.body : '';
  if (res.statusCode !== 200) {
    console.log(`[MultiShows] embedhelper ${sid}: HTTP ${res.statusCode} len=${rawBody.length}`);
    return null;
  }
  try {
    const data = JSON.parse(rawBody);
    if (!data || !data.mresult) { console.log(`[MultiShows] embedhelper ${sid}: no mresult`); return null; }
    const codes = JSON.parse(Buffer.from(data.mresult, 'base64').toString('utf8'));
    const hosts = [];
    for (const [key, info] of Object.entries(data.sources || {})) {
      const code = codes[key];
      const base = info && info.siteUrl ? String(info.siteUrl).replace(/\/#$/, '').replace(/\/$/, '') : '';
      // Only the two hosts sharing the /api/v1 decrypt family are wired;
      // earnvids/abyss/azonahub need separate pipelines (see module header).
      if (!code || !base || !/upns\.ink|strp2p\.com/i.test(base)) continue;
      const hostName = /upns\.ink/i.test(base) ? 'UpnShare' : 'StreamP2P';
      hosts.push({ key, code, base, hostName });
    }
    console.log(`[MultiShows] embedhelper ${sid}: hosts=${hosts.map((h) => h.hostName + ':' + h.code).join(',') || 'none'}`);
    return hosts;
  } catch {
    console.log(`[MultiShows] embedhelper ${sid}: unparsable body len=${rawBody.length}`);
    return null;
  }
}

// ── upnshare / streamp2p API resolve ─────────────────────────────────────────
async function resolveP2PHost(base, code, referrerDomain) {
  const got = await getGot();
  if (!got) return null;
  const url = `${base}/api/v1/video?id=${encodeURIComponent(code)}&w=1280&h=720&r=${encodeURIComponent(referrerDomain)}`;
  let res;
  try {
    res = await got(url, {
      headers: { 'user-agent': UA, accept: 'application/json,text/plain,*/*', referer: base + '/' },
      throwHttpErrors: false,
      timeout: { request: HOST_TIMEOUT_MS },
    });
  } catch (e) {
    console.log(`[MultiShows] ${base} ${code}: network error ${e?.message || e}`);
    return null;
  }
  const body = typeof res.body === 'string' ? res.body : '';
  if (res.statusCode !== 200 || !body) {
    console.log(`[MultiShows] ${base} ${code}: HTTP ${res.statusCode} ${body.slice(0, 60)}`);
    return null;
  }
  const video = decryptHexPayload(body);
  if (!video || (!video.cfNative && !video.source)) {
    console.log(`[MultiShows] ${base} ${code}: undecryptable (len=${body.length})`);
    return null;
  }
  return video;
}

// Probe the master playlist for exact tier + audio languages.
async function probeMaster(url, base) {
  const got = await getGot();
  if (!got) return null;
  const res = await got(url, {
    headers: { 'user-agent': UA, referer: base + '/', origin: base },
    throwHttpErrors: false,
    timeout: { request: MASTER_PROBE_TIMEOUT_MS },
  });
  const text = typeof res.body === 'string' ? res.body : '';
  if (res.statusCode !== 200 || !text.trim().startsWith('#EXTM3U')) return null;
  // Capture width AND height — scope-format films are 1920x816 etc.; the
  // tier label follows the WIDTH (the site/scene convention: a 1920-wide
  // file is "1080p" even though the visible height is 816).
  let maxWidth = 0;
  let maxHeight = 0;
  for (const m of text.matchAll(/RESOLUTION=(\d+)x(\d+)/g)) {
    const w = Number(m[1]);
    const h = Number(m[2]);
    if (w > maxWidth) maxWidth = w;
    if (h > maxHeight) maxHeight = h;
  }
  const audioLangs = [];
  for (const m of text.matchAll(/#EXT-X-MEDIA:TYPE=AUDIO[^\n]*/g)) {
    const lang = (m[0].match(/LANGUAGE="([^"]+)"/) || [])[1];
    const name = (m[0].match(/NAME="([^"]+)"/) || [])[1];
    if (lang && !audioLangs.includes(lang)) audioLangs.push(lang);
    else if (!lang && name && !audioLangs.includes(name)) audioLangs.push(name);
  }
  return { maxWidth, maxHeight, audioLangs, isMaster: /#EXT-X-STREAM-INF/.test(text) };
}

const LANG_NAMES = { en: 'English', hi: 'Hindi', ta: 'Tamil', te: 'Telugu', ml: 'Malayalam', kn: 'Kannada', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', es: 'Spanish', fr: 'French', de: 'German', ru: 'Russian', ar: 'Arabic', pt: 'Portuguese', tr: 'Turkish', bn: 'Bengali', mr: 'Marathi', pa: 'Punjabi', gu: 'Gujarati', th: 'Thai', vi: 'Vietnamese', id: 'Indonesian', ms: 'Malay', fa: 'Persian', uk: 'Ukrainian', it: 'Italian', pl: 'Polish', nl: 'Dutch' };
function langCodeToName(code) {
  const c = String(code || '').toLowerCase().slice(0, 2);
  return LANG_NAMES[c] || String(code || '').slice(0, 12);
}

function qualityFromHeight(h) {
  if (!h) return null;
  if (h >= 2160) return '4K';
  if (h >= 1440) return '1440p';
  if (h >= 1080) return '1080p';
  if (h >= 720) return '720p';
  if (h >= 480) return '480p';
  if (h >= 360) return '360p';
  return null;
}

// Tier from the master's real pixel dimensions — width-driven (1920x816
// scope files are "1080p", 3840x1600 4K, etc.).
function qualityFromDimensions(w, h) {
  if (!w && !h) return null;
  if (w >= 3800 || h >= 2100) return '4K';
  if (w >= 2500 || h >= 1400) return '1440p';
  if (w >= 1900 || h >= 1040) return '1080p';
  if (w >= 1260 || h >= 700) return '720p';
  if (w >= 840 || h >= 460) return '480p';
  return null;
}

// ── main ─────────────────────────────────────────────────────────────────────
// getStreams(payload, type, season, episode)
//   payload: JSON string { name, year } (the source wrapper serializes TMDB
//   metadata; the nuvio provider signature passes it as the first arg).
async function getStreams(payload, type, season, episode) {
  let name = '';
  let year = '';
  try {
    const parsed = typeof payload === 'string' && payload.startsWith('{') ? JSON.parse(payload) : null;
    if (parsed) { name = String(parsed.name || ''); year = String(parsed.year || ''); }
    else name = String(payload || '');
  } catch { name = String(payload || ''); }
  const isTv = type === 'tv' || type === 'series' || type === 'anime';
  if (!name) return [];
  const startedAt = Date.now();
  const remaining = () => INTERNAL_DEADLINE_MS - (Date.now() - startedAt);
  console.log(`[MultiShows] Request: name="${name}" year=${year} type=${type}` +
    (isTv ? ` S${season || '?'}E${episode || '?'}` : ''));

  try {
    // 1) title match
    const match = await findTitle(name, year, isTv ? 'series' : 'movie', startedAt + INTERNAL_DEADLINE_MS);
    if (!match) { console.log('[MultiShows] no title match'); return []; }
    if (remaining() < 6000) { console.log('[MultiShows] deadline after match'); return []; }
    console.log(`[MultiShows] matched ${match.type}/${match.slug} (${match.title})`);

    // 2) server list — episode pages for series, detail page for movies
    const detailPath = isTv
      ? `episode/${match.slug}/${season || 1}-${episode || 1}`
      : `movie/${match.slug}`;
    const { embeds } = await getDetailEmbeds(detailPath);
    if (!embeds.length) { console.log('[MultiShows] no server embeds on page'); return []; }
    console.log(`[MultiShows] ${embeds.length} server embed(s): ${embeds.map((e) => e.label).slice(0, 3).join(' | ')}`);

    // 3) resolve each embed chain in parallel (embed page → mirrorbot sid →
    //    host codes → upns/p2p video decrypt)
    const embedResults = await Promise.allSettled(embeds.slice(0, MAX_EMBEDS).map(async (embed) => {
      const inner = await resolveMultishowsEmbed(embed.link);
      if (!inner || inner.kind !== 'mirrorbot') return [];
      const hosts = await mirrorbotHostCodes(inner.sid);
      if (!hosts || !hosts.length) return [];
      const videos = await Promise.allSettled(hosts.map(async (h) => ({
        host: h,
        video: await resolveP2PHost(h.base, h.code, 'multishows.top'),
      })));
      const out = [];
      for (const r of videos) {
        if (r.status !== 'fulfilled' || !r.value || !r.value.video) continue;
        out.push({ embed, ...r.value });
      }
      return out;
    }));

    const streams = [];
    const seenUrls = new Set();
    for (const er of embedResults) {
      if (er.status !== 'fulfilled' || !Array.isArray(er.value)) continue;
      for (const { embed, host, video } of er.value) {
        // Prefer the host-domain tokened master (cfNative); fall back to the
        // raw IP source (needs Origin/Referer, which we carry anyway).
        const masterUrl = String(video.cfNative || video.source || '');
        if (!masterUrl || !masterUrl.startsWith('http')) continue;
        if (seenUrls.has(masterUrl)) continue;
        seenUrls.add(masterUrl);

        const filename = String(video.title || '');
        // 4) probe the master for exact tier + audio languages (best effort)
        let probe = null;
        if (remaining() > 4000) {
          try { probe = await probeMaster(masterUrl, host.base); } catch { probe = null; }
        }
        const quality = (probe && qualityFromDimensions(probe.maxWidth, probe.maxHeight))
          || (filename.match(/2160p|4k/i) ? '4K' : null)
          || qualityFromHeight(parseInt((filename.match(/(\d{3,4})p/i) || [])[1], 10))
          || 'HLS';
        const audioLangs = (probe && probe.audioLangs.length)
          ? probe.audioLangs
          : ((filename.match(/(?:Hindi|English|Tamil|Telugu|Japanese|Korean|Tamil|Malayalam)/gi) || []).map((x) => x.toLowerCase()));
        const audioTracks = [...new Set(audioLangs.map(langCodeToName))].slice(0, 6);

        // 5) subtitles — video.subtitle = { lang: "/path/<lang>.vtt#lang" },
        //    paths resolve on the player domain itself.
        const subtitles = [];
        try {
          for (const [lang, raw] of Object.entries(video.subtitle || {})) {
            if (!raw || typeof raw !== 'string') continue;
            const path = raw.split('#')[0];
            if (!path) continue;
            // resolve against the host root (handles "/path/vtt" and bare
            // relative "sub/en.vtt" shapes alike)
            const vttUrl = path.startsWith('http') ? path : new URL(path, host.base + '/').href;
            subtitles.push({ id: String(lang).slice(0, 8), url: vttUrl, lang: String(lang).slice(0, 8) });
            if (subtitles.length >= MAX_SUBTITLES) break;
          }
        } catch { /* subs are best-effort */ }

        const sizeMatch = /\[([\d.]+\s*[GM]B)\]/i.exec(embed.label || '');
        streams.push({
          name: `MultiShows - ${quality} ${host.hostName}`,
          title: `MultiShows ${host.hostName} ${quality}`,
          url: masterUrl,
          quality,
          type: 'application/vnd.apple.mpegurl',
          headers: { Referer: host.base + '/', Origin: host.base },
          audioTracks,
          hasMultipleAudio: audioTracks.length > 1,
          ...(sizeMatch && { size: sizeMatch[1].toUpperCase() }),
          ...(subtitles.length && { subtitles }),
          _serverLabel: embed.label || host.hostName,
          _filename: filename,
        });
      }
    }

    // Quality sort, 4K first (repo convention)
    const Q_ORDER = { '4K': 0, '1440p': 1, '1080p': 2, '720p': 3, '480p': 4, '360p': 5, 'HLS': 6 };
    streams.sort((a, b) => ((Q_ORDER[a.quality] ?? 9) - (Q_ORDER[b.quality] ?? 9)) || a.name.localeCompare(b.name));

    console.log(`[MultiShows] ${streams.length} stream(s) in ${Date.now() - startedAt}ms`);
    return streams;
  } catch (e) {
    console.log(`[MultiShows] getStreams error: ${e?.message || e}`);
    return [];
  }
}

module.exports = { getStreams, decryptHexPayload, parseSearchCards, parseWatchEmbeds, scoreCandidate, buildChallengeQuery, livewireSearch,
  // Task 175: shared page machinery for the azona fallback (single source of
  // truth for the direct→relay ladder + caches — the fallback must not
  // duplicate transports it cannot run from Render's TCP-blocked egress).
  findTitle, getDetailEmbeds, fetchSitePage, _trace };
