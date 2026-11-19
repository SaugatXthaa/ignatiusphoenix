const { boundedFetchText } = require('../utils/bounded-read.cjs'); // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
const { guardedProbeFetch } = require('../utils/guardedProbe.cjs'); // Task 390 (audit-cf-run1 lead: anisnatch-mirror-relay-fetch)
// src/nuvio/anisnatch.cjs — AniSnatch (anisnatch.top) anime aggregator (Task 120)
// =========================================================================
// anisnatch.top is an anime-only streaming hub (sub + dub + soft-sub,
// per-episode flags, multi-language soft-sub tracks) behind a fully
// encrypted JSON API and per-server player pages.
//
// PROTOCOL (reverse-engineered live from the site's own bundles —
// ajax.min.js v1.4.5, init.min.js, main.min.js; every step verified
// against the real service end-to-end, including a full round-trip
// through a real browser session):
//
//   1. SESSION  — every HTML page render carries a fresh inline config:
//        configToken (base64), serverTime, version, <meta name="token">
//      The client XOR-decodes configToken with (metaToken + version +
//      serverTime) → { key: substitution charset, mark: response marker }.
//   2. REQUEST  — xhrAjax(url, json):
//        payload = i(hex(b64(json)), 'dec', a) + 'strSMCconvert' + a   (a ∈ 1..10)
//        wire    = { data: 25-char chunks of i(payload,'enc',b) SHUFFLED,  (b ∈ 1..10)
//                    key: shuffled chunk ids, token: enc(now+500),
//                    authenticator: charcode-sum(token) }
//        POST {url}/{floor(accurateNow)}  (accurateNow = now + (serverTime - loadTime + 60))
//        i(str,dir,rounds): each charset char shifts ∓5 (wrap), others pass,
//        then the whole string reverses; repeated per round.
//   3. RESPONSE — raw bytes: [PNG-filler bytes][mark bytes][XOR(authenticator) → gzip → JSON]
//      (yes — payloads are wrapped in a tiny PNG; the client scans for the
//      mark bytes anywhere and decrypts the tail)
//
//   ENDPOINTS (all POST, encrypted):
//     api/init    {}                      → session + proxy list
//     api/search  {keyword, page}         → anime list (id, al = AniList id,
//                                           title_en, dub, episodes, streamable)
//     api/anime   {id, user}              → full metadata (title(s), synopsis,
//                                           score, aired, banner/picture, ops)
//     api/loadEPs {id, token}             → episodes with airDate, description,
//                                           image, filler, sub/dub/raw flags
//     api/loadSVs {id, ep, token}         → servers per category:
//                                           sub / dub / soft-sub, each
//                                           {priority, title, server, source}
// Task 573 (v1.4.8 wire bump, measured live on anisnatch.cz 2026-11-15):
// the site moved .top→.cz (301; POSTs do NOT survive the redirect hop — the
// guarded walk degrades them to GETs per browser semantics — so BASE is
// seeded to the canonical home) and added a rotating browser-verification
// challenge in front of every /video/<source> player page:
//   GET /video/<source> → 'Wait a moment…' page (8.6–9KB) + session.js build
//   session.js publishes a ~84-field browser fingerprint at
//     window[window.__snatch]  (__snatch = the property NAME, a per-build
//     constant — measured '2c5cd8891913bb56' on build v111601)
//   the page's own inline script then POSTs /video/<Date.now()> with
//     {challenge: <page-issued GUID>, snatch: <fingerprint>,
//      extra: {userAgent, webdriver, token: parent.snatchToken (api/init),
//              language, isMobile, languages, animeID: parent.getAnimeId(),
//              timezone, referrer, screen, viewport, isFullscreen,
//              frame: {isTop, isSelf, parentIsTop, tokenExists,
//                      functionExists}, nonce}}
//   on {"success":true} the verification binds SERVER-SIDE to the client
//   (no cookies, no set-cookie anywhere; survived across separate processes
//   for minutes) and /video/ then serves the real player page directly.
// The request wire below (configToken decode, substitution cipher,
// strSMCconvert chunking, token/authenticator, PNG+marker+XOR+gzip response)
// is UNCHANGED from v1.4.5 — the challenge is the only new gate.
//
//   PLAYER — GET /video/<source> → HTML embedding either
//     a) inline `const source = {src:{type,url} | srcs:[…], subtitles:[…],
//        skips:[…]}`  (most families: wixmp direct HLS, z0r0.top HLS,
//        megaup.store TS, megaup.store HLS …), or
//     b) an <iframe id="player" src="https://host/token"> whose page embeds
//        the same `source` blob (snatch-cdn family → as.z0r0.top).
//     subtitles: [{file, label, default}] — VTT files incl. auto-translated
//     multi-language tracks via translate.p1y.top (English default + bn/…).
//
// TRANSPORT: got-scraping (Chrome TLS + header generator) for everything,
//   with a raw-buffer curl fallback (execFile, encoding:'buffer' — the
//   wire body and response are BINARY-safe; string decoders corrupt them).
//   Node fetch is not used for the API (CF/TLS gates on the HTML page).
//
// CARDS: [SUB] (original audio) / [DUB] / [SOFT-SUB] per server, ordered by
//   the site's own priority. Quality comes from the master playlist
//   RESOLUTION probe (4K-capable servers surface as 2160p). Subtitle files
//   attach to their server's cards. Playback Referer is per family:
//   z0r0.top CDNs 403 without a Referer — cards carry the exact headers the
//   site's own player sends.
//
// ANIME MATCHING: the descriptor's AniList id (resolved by the source
//   wrapper via GraphQL, Itachi pattern) is matched against the search
//   result `al` field — exact, no title guessing. Fuzzy normalized-title
//   fallback when AniList is unreachable.

'use strict';

const { execFile } = require('child_process');
const zlib = require('zlib');
const nodeVM = require('vm'); // Task 573: isolated-VM runner for the site's own /video/ challenge scripts
// got-scraping is ESM-only in this repo — use the shared lazy loader
const { loadGotScraping } = require('./got_scraping_helper.cjs');
// Task 210: centralized CF-challenge detection (current managed page has no
// "Just a moment" marker — extend the gate regex to the shared detector).
const { isChallengeBody } = require('../utils/cf-fetch.cjs');
// Task 340 (security audit run-12, confirmed-medium
// anisnatch-transport-adoption-bypasses-task338-egress-chain): this module
// NEVER adopted the Task-338 guard — only loadGotScraping, zero policy
// references in 824 lines. Every upstream-derived URL (player-page iframe,
// source-blob src/srcs, subtitle files) was dialed unguarded (curl ×2 from
// the argv duplication + raw gs fallback) and shipped; redirects auto-
// followed (got maxRedirects 10). The run-12 loopback fixture measured
// probeStream dialing a private URL 3x while assertPublicProbeEntry refuses
// the identical URL. Every rung below now rides the shared guardedProbe
// policy chain (entry name+public → per-hop name+DNS → guarded dispatcher /
// manual walk → final-hop), and every ADOPTED URL is policy-checked before
// it is dialed or shipped (fail-closed: refusals drop the URL/entry/card,
// never "keep").
const { assertPublicProbeEntry, assertPublicProbeUrl, assertPublicProbeHop } = require('../utils/guardedProbe.cjs');
let _gs = null;
async function gotFn() {
  if (_gs) return _gs;
  _gs = (await loadGotScraping()) || null;
  return _gs;
}

// Task 340 (run-12 ①): ONE shared guarded walk for every got-scraping rung
// in this module. got-scraping cannot take the undici dispatcher (Task-335
// no-playback-transport doctrine) and the Task-210 chain needs its JA3
// fingerprint — so redirects are walked MANUALLY (followRedirect:false) with
// assertPublicProbeHop (name policy + resolve-and-refuse DNS) BEFORE every
// hop: the exact Task-338 IMDBPlay gotGet / got_scraping_helper.httpGet
// parity shape. EGRESS_PRIVATE refusals throw with code EGRESS_PRIVATE;
// callers map them to their own fail-closed verdict (probe dead / entry
// skipped / card dropped), never to "keep".
const ANISNATCH_MAX_HOPS = 10; // got's old followRedirect default — zero honest-path change
async function guardedGsFetch(gs, url, opts = {}) {
  let current = String(url);
  let method = opts.method || 'GET';
  let body = opts.body;
  for (let hop = 0; hop < ANISNATCH_MAX_HOPS; hop++) {
    let parsed;
    try {
      parsed = await assertPublicProbeHop(current); // name policy + resolve-and-refuse DNS
      current = parsed.href;
    } catch (e) {
      const err = new Error(`EGRESS_PRIVATE: anisnatch hop refused (${String(e?.message || e).slice(0, 80)})`);
      err.code = 'EGRESS_PRIVATE';
      throw err;
    }
    const res = await gs({
      url: current,
      method,
      body,
      headers: opts.headers || {},
      timeout: opts.timeout || { request: 12000 },
      retry: { limit: 0 },
      followRedirect: false, // the walk above owns redirect policy
      throwHttpErrors: opts.throwHttpErrors !== undefined ? opts.throwHttpErrors : false,
      ...(opts.headerGeneratorOptions ? { headerGeneratorOptions: opts.headerGeneratorOptions } : {}),
    });
    const loc = res && res.headers && (res.headers.location || res.headers.Location);
    if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
      if (hop === ANISNATCH_MAX_HOPS - 1) {
        const err = new Error('EGRESS_PRIVATE: anisnatch redirect budget exhausted');
        err.code = 'EGRESS_PRIVATE';
        throw err;
      }
      let next;
      try { next = new URL(String(loc), current); } catch {
        const err = new Error('EGRESS_PRIVATE: anisnatch unparseable redirect Location');
        err.code = 'EGRESS_PRIVATE';
        throw err;
      }
      // Browser semantics: 301/302/303 → GET with the body dropped;
      // 307/308 keep both (postOnce's encrypted POST stays a POST).
      if (!(res.statusCode === 307 || res.statusCode === 308)) { method = 'GET'; body = undefined; }
      current = next.href;
      continue;
    }
    return res;
  }
  const err = new Error('EGRESS_PRIVATE: anisnatch redirect budget exhausted');
  err.code = 'EGRESS_PRIVATE';
  throw err;
}

// Task 573: BASE seeded to the canonical .cz home. anisnatch.top 301s every
// path to anisnatch.cz; the page rungs follow redirects fine, but postOnce's
// guarded walk honors browser semantics (301 → GET, body dropped) — an API
// POST to .top would land as a GET on .cz and decrypt garbage (the Task-572
// census "PNG decoy" class). Seeding the canonical domain removes the hop.
const BASE = process.env.ANISNATCH_BASE || 'https://anisnatch.cz';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAGE_TTL_MS = 30 * 60 * 1000;       // config `e` field is 1h; refresh early
const SESSION_TTL_MS = Number(process.env.ANISNATCH_SESSION_TTL_MS || PAGE_TTL_MS);
const GLOBAL_DEADLINE_MS = Number(process.env.ANISNATCH_DEADLINE_MS || 28000);
// Task 342 (run-12 documented residual cleared): PROBE_CONCURRENCY was declared
// but NEVER referenced — stream validations (probeStream) ride the resolve
// worker pool below (each worker resolves a server then probes its sources
// inline, cjs:918), so a second knob would have been dead config forever.
// The live concurrency knob for both /video/+player fetches AND stream probes
// is RESOLVE_CONCURRENCY. (Constant removed; behavior unchanged — probes ran
// on this pool before the removal too.)
const RESOLVE_CONCURRENCY = 14;           // /video/ + player fetches + stream probes in flight
// Task 574: worker-start STAGGER. MEASURED CONTROL (live, 2026-11-16): a
// SEQUENTIAL provider walk (task574_embed_census) resolved 4/6 target embed
// providers with ZERO dead pages, while the lane's simultaneous 14-worker
// burst tripped CF's GET rate limiter — one round answered 18/18 pageDead
// with every challenge SOLVED (solved=14, single-flight POST ok). The burst
// itself is the trigger. A modest ramp spreads the initial /video/ GETs
// without cutting parallelism (workers still run concurrently after start);
// env-tunable, deadline-safe (14 × 250ms = 3.5s ramp inside the 28s budget).
const RESOLVE_STAGGER_MS = Number(process.env.ANISNATCH_STAGGER_MS || 250);
const SERVER_CAP = Number(process.env.ANISNATCH_SERVER_CAP || 8); // top-priority servers per category family
const CARD_CAP = 40;
// Task 124: SERVER PRIORITY TUNING. The site's loadSVs priority stays the
// base order; on top of it two adjustments decide which servers actually
// get the SERVER_CAP slots and in what order the cards ship:
//   • FAMILY_WEIGHT — static direct-play friendliness of known server
//     families (observed during Task 120's RE): MP4/HLS direct endpoints
//     (AniYT, OkCDN, Pika, AllAnime) promote; nested-iframe families
//     (SnatchCDN → as.z0r0.top hop) and regional/limited ones demote.
//   • LEARNED boost — per-server probe outcomes this process has seen,
//     so families that keep failing sink, families that keep passing rise.
const SERVER_FAMILY_WEIGHTS = [
  ['aniyt', 30], ['okcdn', 25], ['pika', 20], ['allanime', 15],
  ['flixcloud', 10], ['dash', 5], ['streamhg', 0], ['otakuvid', 0],
  ['aniara', -5], ['vidwish', -5], ['megaplay', -8], ['swift', -8],
  ['snatchcdn', -10],
];
const SERVER_STAT_MAX = 64;
const serverStat = new Map(); // serverId → { ok, fail }
function familyWeight(job) {
  const hay = `${job.serverId || ''} ${job.serverTitle || ''}`.toLowerCase();
  for (const [needle, w] of SERVER_FAMILY_WEIGHTS) if (hay.includes(needle)) return w;
  return 0;
}
function learnedBoost(job) {
  const s = serverStat.get(job.serverId);
  if (!s) return 0;
  return Math.min(20, s.ok * 4) - Math.min(10, s.fail * 2);
}
function jobScore(job) {
  // Task 126 POLISH: the site's priority span (observed 0–94) × 3 swamped the
  // ±30 family weights + ±20 learned boost — a nested-iframe family at p94
  // (SnatchCDN) always outranked direct-play AniYT (+30) at any real priority.
  // CLIP the site priority at 25: past that the site just says "good", and
  // our static direct-play knowledge + this process's probe outcomes decide
  // slots and ship order. Below the clip the site order still applies 1:1.
  return Math.min(job.priority || 0, 25) + familyWeight(job) + learnedBoost(job);
}
function recordServerProbe(serverId, ok) {
  if (!serverId) return;
  if (!serverStat.has(serverId) && serverStat.size >= SERVER_STAT_MAX) serverStat.clear();
  const s = serverStat.get(serverId) || { ok: 0, fail: 0 };
  if (ok) s.ok += 1; else s.fail += 1;
  serverStat.set(serverId, s);
}
const MARKER_BYTES = [0x3c, 0x68, 0x33, 0x4e, 0x74, 0x40, 0x21, 0x3e]; // <h3Nt@!> — overwritten by the live config
const VALIDATE_TTL_MS = 10 * 60 * 1000;
const RESOLVE_CACHE_TTL_MS = 5 * 60 * 1000; // /video/→player extraction cache (Stremio re-polls ship instantly)
const GATED_RETRY_MS = 10 * 60 * 1000; // CF-gated egress: re-probe the session page at most every 10 min
const CHUNK_SIZE = 25;

function log(...a) { if (process.env.DEBUG_SCRAPERS) console.log('[anisnatch]', ...a); }
function warn(...a) { if (process.env.DEBUG_SCRAPERS || process.env.ANISNATCH_ALWAYS_LOG) console.log('[anisnatch]', ...a); }
function warnAlways(...a) { console.warn('[anisnatch]', ...a); }

// ─── session ─────────────────────────────────────────────────────────────────
let _session = null; // { configToken, serverTime, version, metaToken, charset, fetchedAt, loadClock }
let _sessionInflight = null;

function decodeConfig(configTokenB64, metaToken, version, serverTime) {
  // XOR(atob(configToken), metaToken + version + serverTime) → JSON {key, mark}
  const raw = Buffer.from(configTokenB64, 'base64').toString('binary');
  const key = metaToken + version + String(serverTime);
  let out = '';
  for (let c = 0; c < raw.length; c++) out += String.fromCharCode(raw.charCodeAt(c) ^ key.charCodeAt(c % key.length));
  const cfg = JSON.parse(out);
  if (!cfg.key || !Array.isArray(cfg.mark)) throw new Error('config decode: missing key/mark');
  return cfg;
}

async function fetchPageHtml() {
  const headers = {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  const want = (html) => /configToken/.test(html) && /serverTime/.test(html);
  const tryMirrors = async () => {
    if (process.env.ANISNATCH_MIRRORS === 'off') return false;
    for (const mu of mirrorCandidates(BASE + '/home')) {
      try {
        // Task 390 (audit-cf-run1 lead: anisnatch-mirror-relay-fetch): the 4
        // public CORS relays were bare-fetch'd and the reply ADOPTED WHOLESALE
        // as the encrypted-session page (charset/marker key = wire crypto) —
        // the module's only transport with zero egress policy (the ship-probe
        // and decrypt tail already ride the run-12/Task-340 guards). The relay
        // rung now rides guardedProbeFetch — entry name policy + entry DNS +
        // connect-time validation on every followed hop + final-hop check —
        // and an EGRESS_PRIVATE refusal maps to "skip this relay" (fail-closed,
        // never "keep"). The want() marker gate (configToken + serverTime) and
        // the bounded read stay: a relay reply that does not carry BOTH
        // session markers is still rejected before any adoption.
        const res = await guardedProbeFetch(mu, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000), redirect: 'follow' });
        if (res.status === 429) { _mirror429Until.set(mu, Date.now() + 15 * 60 * 1000); continue; }
        if (!res.ok) continue;
        const html = await boundedFetchText(res)
        if (want(html)) { noteTransport('mirror'); mirrorMode = true; _mirrorPage = html; return true; }
      } catch (e) { /* next relay (egress-refused or transport-dead relay) */ }
    }
    return false;
  };
  // latched mirrors-first on gated deployments (saves 3 doomed rungs per call)
  if (mirrorMode) { if (await tryMirrors()) return _mirrorPage; }
  // Rung 0 — ANISNATCH_PROXY (curl -x; e.g. a residential/allowlisted egress)
  const proxy = process.env.ANISNATCH_PROXY;
  if (proxy) {
    try {
      const html = await curlRawText(BASE + '/home', ['--compressed', '-x', proxy]);
      if (want(html)) { noteTransport('proxy'); return html; }
      warnOnce('proxy rung answered without session config — ' + html.length + 'B');
    } catch (e) { warnOnce('proxy rung failed: ' + e.message); }
  }
  // Rung 1 — got-scraping (browser TLS + header generation)
  const gs = await gotFn();
  if (gs) {
    try {
      const res = await gs({ url: BASE + '/home', headers, timeout: { request: 12000 }, retry: { limit: 0 }, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } });
      if (res.statusCode === 200 && want(String(res.body))) { noteTransport('got'); return String(res.body); }
      log('page via got:', res.statusCode);
      if (res.statusCode === 403) egressGated = true;
    } catch (e) { log('page got fail:', e.message); }
  }
  // Rung 2 — raw-buffer curl
  try {
    const html = await curlRawText(BASE + '/home', ['--compressed']);
    if (want(html)) { noteTransport('curl'); return html; }
    if (isChallengeBody(html)) egressGated = true;
    warnOnce('curl page rung: challenge/gate (' + html.length + 'B)');
  } catch (e) { warnOnce('curl page rung failed: ' + e.message); }
  // Rung 3 — public relay mirrors (Render's egress class is CF-challenged on
  // anisnatch.top; nxsha precedent: api.cors.lol relayed from prod when
  // direct was gated). 15-min per-relay 429 cooldown, mirrors-first latch.
  if (await tryMirrors()) return _mirrorPage;
  throw new Error(egressGated
    ? 'session page unreachable — CF challenges this deployment egress (all rungs); set ANISNATCH_PROXY or wait for an egress IP rotation'
    : 'session page unreachable (all rungs)');
}

const _mirror429Until = new Map();
let mirrorMode = false;
let _mirrorPage = '';
let egressGated = false;
let _lastSessionFail = 0;
let _transportNote = '';
function noteTransport(t) { _transportNote = t; }
const _warned = new Set();
function warnOnce(msg) { if (_warned.has(msg)) return; _warned.add(msg); warnAlways(msg); }
function mirrorCandidates(url) {
  const e = encodeURIComponent(url);
  const now = Date.now();
  const candidates = [
    `https://api.cors.lol/?url=${e}`,
    `https://api.allorigins.win/raw?url=${e}`,
    `https://api.codetabs.com/v1/proxy?quest=${e}`,
    `https://api.corsproxy.io/?url=${e}`,
  ];
  return candidates.filter((u) => (_mirror429Until.get(u) || 0) <= now);
}

// raw-buffer curl (binary-safe; string transports corrupt encrypted bytes)
// Task 340 (run-12 ②): maxBuffer 64MB → 16MB — the encrypted API reply and
// every player/subtitle fetch here is KB-scale; a bigger "response" is the
// bomb class (the run-12 fixture inflated 4MB/16MB attacker payloads into
// +12/+22MB RSS). On maxBuffer overrun curl errors with partial stdout, so
// the resolve-partial path below feeds decryptResponse, whose tail cap +
// maxOutputLength now refuse it honestly (never a multi-minute inflate).
function curlRaw(url, args) {
  return new Promise((resolve, reject) => {
    execFile('curl', ['-s', '-m', '25', '--proto', '=http,https', '-A', UA, ...args, '--', url], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout.length) return reject(err);
      resolve(stdout);
    });
  });
}
async function curlRawText(url, args) { return (await curlRaw(url, args || [])).toString('utf8'); }

// Task 342 (run-12 documented residual cleared): the curl fallback in
// fetchWithReferer used to return { status: 200, body: buf } — a FABRICATED
// status. curlRaw resolves stdout even when curl exits non-zero, and the
// body alone carries no status, so any upstream answer (403/404/5xx challenge
// or error page) sailed through the caller's status gate
// (resolveServerSourceFresh: page.status >= 400 → null) and got parsed as if
// it were a live player page. Fix: curl's -w write-out appends a sentinel +
// %{http_code} AFTER the body; we split it off (LAST occurrence, tail must be
// exactly 3 digits) and return the REAL status with a byte-exact body.
// Fail-closed: a missing/invalid sentinel (old curl, truncated transfer,
// maxBuffer cut) returns status 0 — the caller's !page.status gate treats it
// as dead, exactly like the pre-existing catch path. Adversarial-note: an
// upstream body that itself ends with the sentinel + 3 digits could force an
// early split — strictly no worse than the old unconditional 200, and the
// module-specific sentinel makes accidental collisions implausible.
const CURL_STATUS_MARK = '__ANISNATCH_HTTP__';
function curlStatusFromBuf(buf) {
  const mark = Buffer.from('\n' + CURL_STATUS_MARK);
  const idx = buf.lastIndexOf(mark);
  if (idx < 0) return null;
  const tail = buf.slice(idx + mark.length).toString('latin1');
  const m = tail.match(/^\d{3}\r?\n?$/);
  return m ? Number(m[0].trim()) : null;
}
async function curlRawWithStatus(url, args) {
  const buf = await curlRaw(url, [...(args || []), '-w', `\n${CURL_STATUS_MARK}%{http_code}`]);
  const status = curlStatusFromBuf(buf);
  if (status === null) return { status: 0, body: Buffer.alloc(0) };
  const mark = Buffer.from('\n' + CURL_STATUS_MARK);
  return { status, body: buf.slice(0, buf.lastIndexOf(mark)) };
}

// ─── /video/ browser-verification challenge (v1.4.8, Task 573) ───────────────
// The solver runs the site's OWN session.js + challenge script in an isolated
// VM (rules r39: self-heal from the live bundle — the fingerprint contract
// rotates with every session.js build, pinned constants would rot). Security
// posture: contextified sandbox with browser-shaped stubs ONLY (no
// require/process/Buffer), 5s CPU budget per script, scripts come solely from
// our own BASE origin's challenge page, and the fetch() the challenge script
// calls is a capture stub — the real POST replays OUTSIDE the VM on the
// guarded got-scraping chain (Chrome JA3 measured REQUIRED: the sandbox A/B
// had a payload fail on curl TLS and pass on got's Chrome class). One-shot
// per GUID: the first POST consumes the challenge, retries always answer
// "Verification failed".
const VIDEO_CHALLENGE_COOLDOWN_MS = 30 * 1000; // parallel workers share one solve
const VIDEO_CHALLENGE_FAIL_MS = 90 * 1000; // 429/reject backoff — the POST is rate-limit-scored, hammering digs the hole
let _challengeLastOk = 0;
let _challengeLastFail = 0;
let _challengeInflight = null;
// Task 574: pure rate-law decision — unit-provable offline. Verdicts:
//   false    → fail-backoff active (90s): NO solve, not even forced
//   true     → success-cooldown active (30s) and NOT forced: treat as verified
//   'solve'  → run a real verification POST
function challengeGateDecision(now, lastOk, lastFail, force) {
  if (now - lastFail < VIDEO_CHALLENGE_FAIL_MS) return false;
  if (!force && now - lastOk < VIDEO_CHALLENGE_COOLDOWN_MS) return true;
  return 'solve';
}
function isVideoChallenge(body) {
  const s = Buffer.isBuffer(body) ? body.toString('utf8') : String(body || '');
  // Task 598: the v1.4.8 gate re-worded its title "Wait a moment" → "Wait a
  // second..." (same session.js solve protocol; the VM runner, the __snatch
  // fingerprint read and the /video/<ts> POST shape are unchanged — measured:
  // solver verified + player page + z0r0.top blob on the new shell). Accept
  // both wordings so the gate walk fires again.
  return s.length > 0 && s.length < 65536 && /Wait a (?:moment|second)/.test(s) && /session\.js\?/.test(s);
}
// Pure (offline) VM runner — exported for the fixture unit. Returns the
// captured {url, opts} the site's own challenge script wanted to POST.
// Task 598: the gate now ships TWO shell generations — the small auto-verify
// one (POST fires at parse) and a "puzzle" build (39-61KB, polymorphic per
// render) that draws an SVG piece grid on window load and only POSTs from
// `solveCaptcha(pieceId)` — invoked when ANY placed piece is clicked (measured:
// the piece id, not a solved layout, is the whole answer; the puzzle canvas is
// a click-gate, not a captcha). The VM now: (a) gives elements a canvas-2D +
// getBoundingClientRect surface so the puzzle code runs (the old elStub
// crashed `canvas[getContext]` — the "canvas[...] is not a function" class),
// (b) records window/element listeners, dispatches `load` (~400ms) and then a
// synthetic piece click (~1s, at the first grid slot) so solveCaptcha fires,
// (c) prefers captures that carry a POST body (session.js beacons are
// body-less and previously poisoned the capture), (d) contains async throw-ups
// (Image-draw callbacks) so a puzzle render can never crash the worker.
function runChallengeInVM(sjBody, inlineScript, { snatchToken = null, animeId = 0, pageUrl = BASE + '/video/', referrer = BASE + '/home' } = {}) {
  const _els = new Map();
  const ctxStub = () => new Proxy(
    { measureText: () => ({ width: 10 }), getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }), createLinearGradient: () => ({ addColorStop() { } }), createRadialGradient: () => ({ addColorStop() { } }), createPattern: () => ({}) },
    { get: (t, k) => (k in t ? t[k] : () => { }), set: () => true },
  );
  const dataURI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const elStub = (id) => {
    if (!_els.has(id)) _els.set(id, {
      id, innerHTML: '', textContent: '', hidden: true, style: {},
      classList: { add() { }, remove() { }, contains() { return false; } },
      setAttribute() { },
      _handlers: {},
      addEventListener(t, f) { (this._handlers[t] = this._handlers[t] || []).push(f); },
      removeEventListener() { },
      dispatch(t, ev) { for (const f of (this._handlers[t] || []).slice()) { try { f(ev); } catch { /* drawing/UI noise never kills the solve */ } } },
      getContext: ctxStub,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 150 }),
      toDataURL: () => dataURI,
      width: 300, height: 150,
    });
    return _els.get(id);
  };
  const navProps = {
    userAgent: UA,
    appVersion: '5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    platform: 'Win32', vendor: 'Google Inc.', vendorSub: '', productSub: '20030107',
    product: 'Gecko', appName: 'Netscape', appCodeName: 'Mozilla',
    language: 'en-US', languages: ['en-US', 'en'],
    hardwareConcurrency: 8, deviceMemory: 8, maxTouchPoints: 0,
    cookieEnabled: true, pdfViewerEnabled: true, onLine: true, webdriver: false,
    mediaDevices: {}, serviceWorker: {}, geolocation: {}, sendBeacon: () => true,
    // globalPrivacyControl deliberately ABSENT — Chrome does not set it, so
    // typeof 'undefined' is the real-browser answer here, not a bot hole.
  };
  const screenProps = { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, screenX: 0, screenY: 0, colorDepth: 24, pixelDepth: 24, orientation: { type: 'landscape-primary', angle: 0 } };
  const _winHandlers = {};
  const winTarget = {
    innerWidth: 772, innerHeight: 432, outerWidth: 1550, outerHeight: 830,
    screenX: 0, screenY: 0, devicePixelRatio: 1, onLine: true,
    fetch: () => { }, WebSocket: function () { }, Worker: function () { }, WebAssembly: {},
    ResizeObserver: function () { }, MutationObserver: function () { }, Promise,
    indexedDB: {}, crypto: require('crypto').webcrypto,
    location: { href: pageUrl, pathname: '/video/', reload() { } },
    addEventListener(t, f) { (_winHandlers[t] = _winHandlers[t] || []).push(f); },
    removeEventListener() { }, dispatchEvent: () => true, postMessage() { },
    requestAnimationFrame: (f) => setTimeout(() => { try { f(Date.now()); } catch { } }, 16),
    // Image: the puzzle variant draws its SVG pieces through new Image().src —
    // fire onload on a microtask so placedItems populate for the click.
    Image: function () {
      this.onload = null; this.onerror = null;
      Object.defineProperty(this, 'src', { set(v) { this._src = v; setTimeout(() => { try { this.onload && this.onload(); } catch { } }, 2); } });
    },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    performance: { now: () => Date.now() },
    history: { pushState() { }, replaceState() { }, state: null, length: 1 },
  };
  const docProps = { doctype: { name: 'html' }, characterSet: 'UTF-8', compatMode: 'CSS1Compat', visibilityState: 'visible', hidden: false, name: '', contentType: 'text/html', referrer, getElementById: elStub, querySelector: elStub, createElement: elStub };
  const sandbox = {
    navigator: new Proxy(navProps, { has: () => true, get: (t, k) => (k in t ? t[k] : undefined) }),
    screen: new Proxy(screenProps, { has: () => true, get: (t, k) => (k in t ? t[k] : undefined) }),
    document: new Proxy(docProps, { has: () => true, get: (t, k) => (k in t ? t[k] : undefined) }),
    matchMedia: (q) => {
      if (!/^[()\s:a-z-:#]+$/.test(q) || !/\(/.test(q)) throw new TypeError('invalid media query');
      return { matches: /hover: hover|pointer: fine/.test(q) ? true : /pointer: coarse|reduced-motion/.test(q) ? false : /dark/.test(q) ? true : false, media: q };
    },
    // sandbox-level setTimeout catches: a puzzle timer that throws must not
    // surface as an unhandled rejection (Node 15+ would kill the worker).
    setTimeout: (f, ms, ...rest) => setTimeout(() => { try { f(...rest); } catch { } }, ms),
    clearTimeout,
    Intl, Date, Math, JSON, Object, Array, String, Number, parseInt, Uint8Array, Uint8ClampedArray,
    location: winTarget.location,
  };
  sandbox.window = new Proxy(winTarget, {
    has: (t, k) => (k in t) || (k in sandbox),
    get: (t, k) => { if (k in t) return t[k]; if (k in sandbox) return sandbox[k]; return undefined; },
    set: (t, k, v) => { t[k] = v; return true; },
  });
  sandbox.self = sandbox.window;
  // iframe semantics: the challenge runs inside the site's player iframe, so
  // parent === top === the watch page — a DIFFERENT object from window
  const parentStub = { snatchToken, getAnimeId: () => animeId, isMobile: () => false, getFullscreenData: () => false };
  sandbox.parent = parentStub;
  sandbox.top = parentStub;
  sandbox.globalThis = sandbox.window;
  sandbox.Image = winTarget.Image;
  nodeVM.createContext(sandbox);
  nodeVM.runInContext(sjBody, sandbox, { timeout: 5000 }); // publishes window.__snatch (+fp under that name)
  const snatchName = winTarget.__snatch;
  const snatch = (typeof snatchName === 'string' && winTarget[snatchName]) ? winTarget[snatchName] : snatchName;
  if (!snatch || typeof snatch !== 'object' || !Object.keys(snatch).length) throw new Error('challenge VM: no snatch fingerprint');
  let captured = null;
  sandbox.fetch = async (url, opts) => {
    // prefer a body-carrying call: session.js fires body-less beacons on some
    // builds and the verification POST is always the body-carrying one
    if (!captured || (opts && opts.body)) captured = { url: String(url), opts: JSON.parse(JSON.stringify(opts || {})) };
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };
  nodeVM.runInContext(inlineScript, sandbox, { timeout: 5000 });
  return new Promise((resolve, reject) => {
    let n = 0;
    const tick = () => {
      if (captured) return resolve(captured);
      // Task 598 puzzle builds: the verification POST only fires from
      // solveCaptcha(pieceId) — a piece click. Timeline measured against the
      // live build: pieces populate from Image.onloads ~200ms after `load`,
      // so load is dispatched at ~400ms and the synthetic click at ~1s.
      if (n === 4) { for (const f of (_winHandlers['load'] || []).slice()) { try { f({ type: 'load', target: sandbox.window }); } catch { } } for (const f of (_winHandlers['DOMContentLoaded'] || []).slice()) { try { f({ type: 'DOMContentLoaded', target: sandbox.window }); } catch { } } }
      if (n === 10) { for (const el of _els.values()) if (el._handlers && el._handlers.click) el.dispatch('click', { clientX: 60, clientY: 140, target: el }); }
      if (++n > 30) return reject(new Error('challenge VM: no verification fetch captured'));
      setTimeout(tick, 100);
    };
    tick();
  });
}
async function solveVideoChallenge(challengeHtml, { snatchToken = null, animeId = 0, referer = '', force = false } = {}) {
  // Task 574: the gate re-challenges STOCHASTICALLY per render — measured
  // live (binding probe, 2026-11-16): one verified solve held 133s+ across
  // DIFFERENT provider pages, yet whole soft-sub categories still caught
  // fresh challenge shells mid-burst; a single post-solve re-fetch then
  // shipped honest zeros for those providers (the /debug signature
  // 'video challenge verified' + 0 resolutions). force=true lets the
  // resolver's re-solve loop bypass ONLY the success-cooldown (whose
  // cooldown-true answer is wrong when the re-fetch STILL shows a challenge
  // — that state means this render's binding lapsed); the 90s fail-backoff
  // and the single-flight dedupe stay in front of every real POST.
  const decision = challengeGateDecision(Date.now(), _challengeLastOk, _challengeLastFail, force);
  if (decision !== 'solve') return decision; // false = backoff (even forced) | true = fresh binding, re-fetch will pass
  if (_challengeInflight) return _challengeInflight; // one solve for all parallel workers
  _challengeInflight = (async () => {
    try {
      const sjRef = (challengeHtml.match(/session\.js\?[^"']*/) || [''])[0];
      const scripts = [...challengeHtml.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
      const inline = scripts.map((s) => s.trim()).sort((a, b) => b.length - a.length)[0];
      if (!sjRef || !inline) { warnAlways('challenge page missing session.js/inline script'); return false; }
      const gs = await gotFn();
      if (!gs) { warnAlways('challenge solve skipped: got-scraping unavailable'); return false; }
      const sjRes = await guardedGsFetch(gs, BASE + '/assets/script/' + sjRef, { headers: { 'User-Agent': UA, 'Referer': referer || BASE + '/home' }, timeout: { request: 12000 } });
      if (sjRes.statusCode !== 200) { warnAlways('session.js fetch failed: ' + sjRes.statusCode); return false; }
      const sjBody = Buffer.from(sjRes.rawBody).toString('utf8');
      const captured = await runChallengeInVM(sjBody, inline, { snatchToken, animeId, pageUrl: BASE + '/video/', referrer: referer || BASE + '/home' });
      if (!captured.opts || typeof captured.opts.body !== 'string' || captured.url.indexOf('/video/') !== 0) { warnAlways('challenge payload malformed'); return false; }
      const res = await guardedGsFetch(gs, BASE + captured.url, {
        method: 'POST', body: captured.opts.body,
        headers: { 'Content-Type': 'application/json', 'Referer': referer || BASE + '/home', 'Origin': BASE },
        timeout: { request: 20000 },
        headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
      });
      const ok = res.statusCode === 200 && /"success"\s*:\s*true/.test(Buffer.from(res.rawBody).toString('utf8'));
      if (ok) { _challengeLastOk = Date.now(); warnAlways('video challenge verified'); }
      else { _challengeLastFail = Date.now(); warnAlways('challenge POST rejected: ' + res.statusCode + ' ' + Buffer.from(res.rawBody).toString('utf8').slice(0, 120)); }
      return ok;
    } catch (e) { _challengeLastFail = Date.now(); warnAlways('challenge solve failed: ' + e.message); return false; }
  })().finally(() => { _challengeInflight = null; });
  return _challengeInflight;
}

async function refreshSession() {
  let html;
  try { html = await fetchPageHtml(); }
  catch (e) {
    // ALWAYS-on visibility on gated deployments (Task 110 purstream pattern —
    // /debug/source must explain a zero without DEBUG_SCRAPERS)
    console.warn('[anisnatch] session refresh failed: ' + e.message);
    throw e;
  }
  const pick = (re) => { const m = html.match(re); return m ? m[1] : null; };
  const configToken = pick(/configToken\s*=\s*'([^']+)'/);
  const serverTime = Number(pick(/serverTime\s*=\s*(\d+)/));
  const version = pick(/version\s*=\s*'([^']+)'/) || '1.4.5';
  const metaToken = pick(/<meta name="token" content="([^"]+)"/);
  if (!configToken || !serverTime || !metaToken) throw new Error('session extract failed');
  const cfg = decodeConfig(configToken, metaToken, version, serverTime);
  _session = {
    configToken, serverTime, version, metaToken,
    charset: cfg.key, marker: Buffer.from(cfg.mark),
    fetchedAt: Date.now(), loadClock: Date.now() / 1000,
  };
  console.warn('[anisnatch] session ok (' + (_transportNote || 'direct') + '): serverTime=' + serverTime + ' charset=' + cfg.key.length);
  return _session;
}

// Task 190 — SNATCH TOKEN (protocol drift): the site now ENFORCES the two-step
// flow its own main.min.js implements: api/init (guests send token:null) issues
// a per-session `token` (response field `token`, cached by the page as
// snatchToken) and api/loadSVs / api/loadEPs reject `token:null` with
// "Session expired, Reload your browser!" (api/search stays open — which is why
// title matching kept working while every server list zeroed). Bind the token
// to the current session object so a session refresh re-inits, and re-init on
// an expired-token loadSVs reply.
let _snatchToken = null;
let _snatchSessionAt = 0; // _session.fetchedAt the token was issued under
let _snatchInflight = null;
async function getSnatchToken({ force = false } = {}) {
  const session = await getSession();
  if (!force && _snatchToken && _snatchSessionAt === session.fetchedAt) return _snatchToken;
  if (_snatchInflight) return _snatchInflight;
  _snatchInflight = (async () => {
    const out = await apiCall('api/init', { token: null });
    if (!out || out.__error || !out.success || !out.token) {
      throw new Error('api/init failed: ' + ((out && (out.message || out.__error)) || 'no token in reply'));
    }
    _snatchToken = out.token;
    _snatchSessionAt = (await getSession()).fetchedAt;
    return _snatchToken;
  })().finally(() => { _snatchInflight = null; });
  return _snatchInflight;
}

async function getSession() {
  if (_session && Date.now() - _session.fetchedAt < SESSION_TTL_MS) return _session;
  if (_sessionInflight) return _sessionInflight;
  // gated deployments (CF challenge on this egress): retry rarely, not per request
  if (egressGated && _session && Date.now() - _session.fetchedAt < GATED_RETRY_MS) return _session;
  if (egressGated && _lastSessionFail && Date.now() - _lastSessionFail < GATED_RETRY_MS) {
    throw new Error('egress gated — session unavailable (retry window)');
  }
  _sessionInflight = refreshSession().then(
    (s) => { _lastSessionFail = 0; return s; },
    (e) => { _lastSessionFail = Date.now(); throw e; },
  ).finally(() => { _sessionInflight = null; });
  return _sessionInflight;
}

// server-adjusted clock: now + (serverTime - pageLoadTime + 60)
function accurateNow(s) { return Date.now() / 1000 + (s.serverTime - s.loadClock + 60); }

// Background session auto-refresher: keep the encrypted-API session always hot
// (one page fetch per ~25 min) so cold /stream resolves never pay the 2-4s
// session cost — nxsha resolvedCache precedent for in-budget cold landing.
const SESSION_REFRESH_INTERVAL_MS = 25 * 60 * 1000;
let _refreshTimer = null;
function armSessionRefresher() {
  if (_refreshTimer || process.env.ANISNATCH_NO_WARMER === 'on') return;
  _refreshTimer = setInterval(() => {
    refreshSession().catch(() => { }); // gated deployments retry quietly on their own window
  }, SESSION_REFRESH_INTERVAL_MS);
  if (typeof _refreshTimer.unref === 'function') _refreshTimer.unref();
}

// ─── cipher (clean reimplementation, byte-verified against the site's own
// ajax.min.js across payloads incl. unicode + 5KB bodies) ────────────────────
function b64utf8(str) { return Buffer.from(str, 'utf8').toString('base64'); }
function toHexNoPad(str) { let o = ''; for (let i = 0; i < str.length; i++) o += str.charCodeAt(i).toString(16); return o; }

// one substitution round: shift every charset char ∓5 (wrap), others unchanged, then reverse
function substRound(str, dir, charset) {
  const L = charset.length;
  let g = '';
  for (let b = 0; b < str.length; b++) {
    const ch = str[b];
    const pos = charset.indexOf(ch);
    if (pos === -1) { g += ch; continue; }
    let w;
    if (dir > 0) w = (charset[pos + 5] !== undefined) ? pos + 5 : 5 - (L - pos);
    else w = (charset[pos - 5] !== undefined) ? pos - 5 : L + pos - 5;
    g += charset[w];
  }
  return g.split('').reverse().join('');
}
function subst(str, dir, rounds, charset) {
  let e = str;
  for (let k = 0; k < rounds; k++) e = substRound(e, dir, charset);
  return e;
}

function encryptPayload(str, charset) {
  const hex = toHexNoPad(b64utf8(str));
  const a = 1 + Math.floor(Math.random() * 10);
  const b = 1 + Math.floor(Math.random() * 10);
  // BOTH substitution layers run in the 'enc' (+5) direction — verified by
  // brute-force inversion of real tokens (i(i(hex,'enc',a)+sep+a,'enc',b))
  const inner = subst(hex, 1, a, charset) + 'strSMCconvert' + a;
  return subst(inner, 1, b, charset);
}

function checksum(str) { let r = 0; for (let i = 0; i < str.length; i++) r += str.charCodeAt(i); return String(r); }

function buildWireBody(jsonStr, session) {
  const s = encryptPayload(jsonStr, session.charset);
  const token = encryptPayload(String(Math.floor(accurateNow(session) + 500)), session.charset);
  const chunks = [];
  for (let i = 0; i < s.length; i += CHUNK_SIZE) chunks.push(s.substring(i, i + CHUNK_SIZE));
  const pairs = chunks.map((data, id) => ({ id, data }));
  const data = [], key = [];
  while (pairs.length > 0) {
    const idx = Math.floor(Math.random() * pairs.length);
    const p = pairs.splice(idx, 1)[0];
    data.push(p.data); key.push(p.id);
  }
  return JSON.stringify({ data, key, token, authenticator: checksum(token) });
}

// Task 340 (run-12 ② anisnatch-decryptresponse-unbounded-sync-inflate): the
// marker position is attacker-choosable, so the tail fed to the inflators was
// bounded only by the transport (was 64MB curl maxBuffer) — and the inflators
// themselves had NO maxOutputLength: the run-12 fixture inflated 4MB/16MB
// attacker payloads into 7.1/18.7ms sync event-loop blocks +12/+22MB RSS
// (the authenticator rides the request wire, so an on-path attacker can
// craft these; the apiCall retry doubles the spend). Bounds, fail-closed:
//   1. TAIL cap — a tail beyond API_TAIL_CAP is refused before the XOR copy.
//   2. maxOutputLength 8MB on BOTH inflators — a deflate bomb now fails fast
//      with ERR_BUFFER_TOO_LARGE (run-12 measured: honored in 0.6ms).
//   3. rules.md:238 doctrine (already implemented in 4 sibling modules —
//      anisnatch was the outlier).
const API_TAIL_CAP = 8 * 1024 * 1024;
const API_INFLATE_CAP = 8 * 1024 * 1024;
function decryptResponse(buf, authenticator, marker) {
  const mIdx = buf.indexOf(marker);
  if (mIdx < 0) return { __error: 'marker not found' };
  const tail = buf.slice(mIdx + marker.length);
  if (tail.length > API_TAIL_CAP) return { __error: `decrypt refused: tail ${tail.length}B exceeds cap` };
  const xored = Buffer.alloc(tail.length);
  for (let i = 0; i < tail.length; i++) xored[i] = tail[i] ^ authenticator.charCodeAt(i % authenticator.length);
  try { return JSON.parse(zlib.gunzipSync(xored, { maxOutputLength: API_INFLATE_CAP }).toString('utf8')); }
  catch (e) {
    if (e && e.code === 'ERR_BUFFER_TOO_LARGE') return { __error: 'decrypt refused: inflate output exceeds cap' };
    try { return JSON.parse(zlib.inflateSync(xored, { maxOutputLength: API_INFLATE_CAP }).toString('utf8')); }
    catch (e2) {
      if (e2 && e2.code === 'ERR_BUFFER_TOO_LARGE') return { __error: 'decrypt refused: inflate output exceeds cap' };
      return { __error: 'decrypt failed: ' + e2.message };
    }
  }
}

// ─── encrypted API call ──────────────────────────────────────────────────────
async function apiCall(path, obj, { timeoutMs = 20000 } = {}) {
  const session = await getSession();
  const body = buildWireBody(JSON.stringify(obj), session);
  const url = `${BASE}/${path}/${Math.floor(accurateNow(session))}`;
  const auth = checksum(JSON.parse(body).token);
  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': UA,
    'Referer': BASE + '/home',
    'Accept-Language': 'en-US',
  };
  const out = await postOnce(url, body, headers, auth, session, timeoutMs);
  if (out && out.__error) {
    // session may have rotated mid-flight — one refresh + retry
    await refreshSession().catch(() => { });
    const s2 = await getSession();
    const body2 = buildWireBody(JSON.stringify(obj), s2);
    const url2 = `${BASE}/${path}/${Math.floor(accurateNow(s2))}`;
    const auth2 = checksum(JSON.parse(body2).token);
    warn('api retry', path, out.__error);
    return postOnce(url2, body2, headers, auth2, s2, timeoutMs);
  }
  return out;
}

async function postOnce(url, body, headers, auth, session, timeoutMs) {
  let buf = null;
  const gs = await gotFn();
  if (gs) {
    try {
      // Task 340 (run-12 ①): the API POST rides the guarded walk — the URL is
      // module-constant BASE origin, but auto-follow let any redirect bounce
      // the encrypted wire body (authenticator aboard) to an attacker-shaped
      // host with zero policy. 307/308 keep method+body; lower codes become
      // GET per browser semantics (the API never legitimately 3xx's).
      const res = await guardedGsFetch(gs, url, {
        method: 'POST', body, headers,
        timeout: { request: timeoutMs },
        headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
      });
      buf = Buffer.from(res.rawBody);
      if (res.statusCode < 200 || res.statusCode >= 300) buf = null;
      // Task 340 (run-12 ②): bounded postOnce read — the got rung buffers the
      // full body before the cap check; anything beyond API_BODY_CAP is
      // refused (honest __error, fall-through NOT taken: a 16MB "API reply"
      // is the bomb class, not a transport failure to retry on curl).
      if (buf && buf.length > API_TAIL_CAP) {
        warnOnce(`api reply ${buf.length}B exceeds cap — refused`);
        return { __transport: 'fail', __error: 'response exceeds cap' };
      }
    } catch (e) {
      if (e && e.code === 'EGRESS_PRIVATE') {
        // Task 340: policy refusal is terminal — never retry the refused URL
        // on the curl rung (the run-12 fixture's "dialed 3x" class).
        return { __transport: 'fail', __error: e.message };
      }
      log('api got fail:', e.message);
    }
  }
  if (!buf) {
    try {
      // Task 390 (audit-cf-run1: anisnatch-postonce-curl-entry): curl rung rides the same entry policy as the got rung above.
      await assertPublicProbeHop(url);
      buf = await curlRaw(url, ['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Referer: ' + BASE + '/home', '--data-binary', body]);
      if (buf.length > API_TAIL_CAP) return { __transport: 'fail', __error: 'response exceeds cap' };
    } catch (e) { return { __transport: 'fail', __error: e.message }; }
  }
  return decryptResponse(buf, auth, session.marker);
}

// ─── anime matching ──────────────────────────────────────────────────────────
const normalize = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

async function searchAnime(keyword) {
  const out = await apiCall('api/search', { keyword, page: 1 });
  if (!out || out.error || out.__error || !out.success) return [];
  const list = (out.data && out.data.anime) || [];
  return Array.isArray(list) ? list : [];
}

async function matchAnime({ title, year, anilistId, wantMovie }) {
  // exact AniList id match first (search results carry `al`)
  const attempts = [title];
  const cleaned = String(title || '').replace(/\s*\(\d{4}\)\s*$/, '').trim();
  if (cleaned && cleaned !== title) attempts.push(cleaned);
  for (const kw of attempts) {
    let list = [];
    try { list = await searchAnime(kw); } catch (e) { warn('search fail', e.message); }
    if (!list.length) continue;
    if (anilistId) {
      const byAl = list.find(a => String(a.al) === String(anilistId));
      if (byAl) return byAl;
    }
    const norm = normalize(kw);
    const scored = list.map(a => {
      const names = [a.title_en, a.title, ...(Array.isArray(a.title_synonyms) ? a.title_synonyms : [])].map(normalize);
      const exact = names.includes(norm);
      const partial = names.some(n => n && (n === norm || (norm.length >= 5 && (n.startsWith(norm) || norm.startsWith(n)))));
      return { a, exact, partial };
    }).filter(x => x.exact || x.partial);
    if (scored.length) {
      scored.sort((x, y) => (y.exact - x.exact));
      if (wantMovie) {
        const movie = scored.find(x => String(x.a.episodes) === '1' || String(x.a.type).toLowerCase() === 'movie');
        if (movie) return movie.a;
      }
      return scored[0].a;
    }
  }
  return null;
}

// ─── player resolution ───────────────────────────────────────────────────────
function parseSourceBlob(html) {
  // `const source = {…}, animeID = …` — JS object literal: single-quoted
  // strings + bare identifier keys (src:, thumbnails:, …) — normalize to JSON.
  let m = html.match(/const source = (\{[\s\S]*?\})\s*,\s*animeID/)
    || html.match(/const source = (\{[\s\S]*?\});\s*(?:<\/script>|const |var |let )/);
  if (!m) return null;
  let lit = m[1];
  // single-quoted strings → double-quoted (no escapes in these literals)
  lit = lit.replace(/'([^'\\]*)'/g, (x, s) => JSON.stringify(s));
  // bare identifier keys → quoted ("src:" → '"src":')
  lit = lit.replace(/([{,]\s*)([A-Za-z_$][A-Za-z0-9_$]*)\s*:/g, '$1"$2":');
  // strip trailing commas
  lit = lit.replace(/,(\s*[}\]])/g, '$1');
  try { return JSON.parse(lit); } catch (e) { log('source blob parse fail:', e.message); return null; }
}

function extractIframe(html) {
  const m = html.match(/iframe[^>]*id="player"[^>]*src="([^"]+)"/) || html.match(/iframe[^>]*src="([^"]+)"[^>]*id="player"/);
  return m ? m[1] : null;
}

async function fetchWithReferer(url, referer) {
  // Task 340 (run-12 ①): entry policy BEFORE any transport — this rung dials
  // both the module-constant /video/ pages AND the upstream-derived player
  // iframe, which previously dialed with zero policy and got auto-followed.
  try { await assertPublicProbeHop(url); }
  catch (e) {
    const err = new Error(`EGRESS_PRIVATE: player page refused (${String(e?.message || e).slice(0, 80)})`);
    err.code = 'EGRESS_PRIVATE';
    throw err;
  }
  const headers = { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' };
  if (referer) headers['Referer'] = referer;
  const gs = await gotFn();
  if (gs) {
    try {
      // Task 340 (run-12 ①): guarded manual walk (followRedirect:false) —
      // every hop is policy-checked before it dials.
      const res = await guardedGsFetch(gs, url, { headers, timeout: { request: 12000 }, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } });
      return { status: res.statusCode, body: Buffer.from(res.rawBody) };
    } catch (e) {
      if (e && e.code === 'EGRESS_PRIVATE') throw e; // policy refusal is terminal — curl rung must not dial it either
      /* fall through to curl */
    }
  }
  try {
    const args = ['-X', 'GET'];
    if (referer) args.push('-H', 'Referer: ' + referer);
    // curl rung: NO -L anywhere in this module's curl invocations (documented
    // residual "safe only while no -L" stays true) + the pre-dial DNS/name
    // re-check above closes the run-6 DNS gap for this rung.
    // Task 342: REAL status via the -w sentinel (was: fabricated 200, so the
    // caller's status >= 400 gate never saw a curl-fetched error page).
    return await curlRawWithStatus(url, args);
  } catch (e) { return { status: 0, body: Buffer.alloc(0) }; }
}

// Resolve one server `source` path → {sources:[{url,type,label}], subtitles, skips, referer}
// Task 189: cap — read-side TTL only left distinct sourcePaths resident
// forever (entries hold full resolved result objects).
const _resolveCache = new Map(); // sourcePath → {result, at}
// Task 574: ALWAYS-on per-round resolve census (the /debug zero-must-explain
// law) — resolveServerSourceFresh nulls were INVISIBLE (silent per-worker
// continues), so a challenge-flap or CF-429 round shipped an unexplained
// zero. Counters reset per getStreams round and logged once at the end.
const _resolveCensus = { pages: 0, challenges: 0, solved: 0, pageDead: 0, noBlob: 0 };
function censusReset() { _resolveCensus.pages = 0; _resolveCensus.challenges = 0; _resolveCensus.solved = 0; _resolveCensus.pageDead = 0; _resolveCensus.noBlob = 0; }
async function resolveServerSource(sourcePath, ctx) {
  const hit = _resolveCache.get(sourcePath);
  if (hit && Date.now() - hit.at < RESOLVE_CACHE_TTL_MS) return hit.result;
  const result = await resolveServerSourceFresh(sourcePath, ctx || {});
  if (result) {
    // Task 189: cap — read-side TTL only left distinct sourcePaths resident
    // forever (entries hold full resolved result objects).
    if (_resolveCache.size >= 200) _resolveCache.delete(_resolveCache.keys().next().value);
    _resolveCache.set(sourcePath, { result, at: Date.now() });
  }
  return result;
}

async function resolveServerSourceFresh(sourcePath, ctx = {}) {
  const pageRef = BASE + '/home';
  let page = await fetchWithReferer(BASE + '/video/' + sourcePath, pageRef);
  _resolveCensus.pages++;
  // Task 573: the v1.4.8 gate — a challenge shell instead of the player page.
  // Solve it with the site's own scripts (isolated VM) and re-fetch.
  // Task 574: BOUNDED re-solve loop — the gate re-challenges stochastically
  // per render (measured: verified client, 133s+ binding, yet fresh challenge
  // shells mid-burst), so ONE post-solve re-fetch shipped honest zeros for
  // whole provider categories (soft-sub Vidwish/Megaplay measured live).
  // The loop: each challenge gets a solve; when the re-fetch STILL shows a
  // challenge the binding lapsed for that render → the NEXT solve runs
  // force=true (bypasses only the success-cooldown; fail-backoff and
  // single-flight still gate every real POST — rate-law intact). Hard bound
  // 3 fetch attempts / max 2 forced solves per resolve; a failed solve leaves
  // the honest zero (never a dead card shipped).
  for (let attempt = 0; attempt < 3 && page.status === 200 && isVideoChallenge(page.body); attempt++) {
    _resolveCensus.challenges++;
    const solved = await solveVideoChallenge(page.body.toString('utf8'), { snatchToken: ctx.snatchToken, animeId: ctx.animeId, referer: pageRef, force: attempt > 0 });
    if (!solved) break;
    _resolveCensus.solved++;
    page = await fetchWithReferer(BASE + '/video/' + sourcePath, pageRef);
  }
  if (!page.status || page.status >= 400 || !page.body.length) { _resolveCensus.pageDead++; return null; }
  let html = page.body.toString('utf8');
  let blob = parseSourceBlob(html);
  let streamReferer = pageRef;
  if (!blob) {
    const iframe = extractIframe(html);
    if (iframe) {
      // Task 340 (run-12 ①): the iframe src is UPSTREAM-DERIVED — it was
      // dialed with zero policy before. Entry policy first; a refusal skips
      // the iframe path entirely (blob stays null → resolver returns null →
      // the server ships no cards — fail-closed, never "keep").
      try { await assertPublicProbeEntry(iframe); }
      catch (e) { log('iframe refused by egress policy:', String(iframe).slice(0, 80)); return null; }
      const ihost = (() => { try { return new URL(iframe).origin + '/'; } catch (e) { return null; } })();
      const ipage = await fetchWithReferer(iframe, pageRef);
      if (ipage.status && ipage.body.length) {
        const ihtml = ipage.body.toString('utf8');
        const iblob = parseSourceBlob(ihtml);
        if (iblob) { blob = iblob; streamReferer = ihost || pageRef; }
      }
    }
  }
  if (!blob) { _resolveCensus.noBlob++; return null; }
  const sources = [];
  const push = (url, type, label) => {
    if (!url || typeof url !== 'string' || !/^https?:\/\//.test(url)) return;
    // Task 340 (run-12 ①): the old prefix-only ^https?:\/\/ check adopted
    // ANY shape (incl. private/loopback/metadata origins). Every adopted
    // stream URL is now policy-checked; a refusal drops THAT source (the
    // card still ships if another source survives — sources.length gate).
    try { assertPublicProbeUrl(url); }
    catch (e) { log('stream url refused by egress policy:', String(url).slice(0, 80)); return; }
    sources.push({ url, type: String(type || 'hls').toLowerCase(), label: label || '' });
  };
  if (blob.src && blob.src.url) push(blob.src.url, blob.src.type, '');
  if (Array.isArray(blob.srcs)) for (const s of blob.srcs) push(s && s.url, s && s.type, s && s.label);
  const subtitles = Array.isArray(blob.subtitles)
    ? blob.subtitles.filter(x => {
        if (!x || !x.file) return false;
        // Task 340 (run-12 ①): subtitle files had ZERO checks (adopted AND
        // shipped straight to the player). Name-policy each entry; a refusal
        // drops the subtitle entry only — never the card.
        try { assertPublicProbeUrl(x.file); return true; }
        catch (e) { log('subtitle refused by egress policy:', String(x.file).slice(0, 80)); return false; }
      })
      .map(x => ({ file: x.file, label: x.label || 'English', def: !!x.default }))
    : [];
  const skips = Array.isArray(blob.skips) ? blob.skips : [];
  if (!sources.length) return null;
  return { sources, subtitles, skips, referer: streamReferer };
}

// ─── validation (no dead cards) ──────────────────────────────────────────────
const _probeCache = new Map(); // url → {ok, quality, at}
function probeKey(url, referer) { return referer + '|' + url; }

function parseMasterResolutions(text) {
  let best = 0;
  for (const m of text.matchAll(/RESOLUTION=(\d+)x(\d+)/g)) {
    best = Math.max(best, +m[1], +m[2]);
  }
  return best;
}

async function probeStream(url, referer, isHls) {
  const key = probeKey(url, referer);
  const hit = _probeCache.get(key);
  if (hit && Date.now() - hit.at < VALIDATE_TTL_MS) return hit;
  // Task 340 (run-12 ①): the probe dials UPSTREAM-ADOPTED stream URLs — the
  // run-12 loopback fixture measured this rung dialing a private URL 3x
  // (curl ×2 via the argv duplication + the raw gs fallback) while
  // assertPublicProbeEntry refuses the identical URL. Entry policy (name +
  // resolve-and-refuse DNS) BEFORE any transport; a refusal caches the
  // fail-closed dead verdict — refusals never map to "keep".
  try { await assertPublicProbeHop(url); }
  catch (e) {
    const verdict = { ok: false, quality: '', at: Date.now() };
    if (_probeCache.size >= 400) _probeCache.delete(_probeCache.keys().next().value);
    _probeCache.set(key, verdict);
    return verdict;
  }
  const args = ['-s', '-m', '9', '-A', UA];
  if (referer) args.push('-H', 'Referer: ' + referer);
  if (isHls) {
    // master playlist only — small
    args.push('--max-filesize', '1M');
  } else {
    // direct files: verify range support without a full download
    args.push('-r', '0-262143', '--max-filesize', '1M');
  }
  // Task 341 (run-12 residual): NO url operand here — curlRaw appends the
  // URL after '--'. The old duplicated operand push handed curl the SAME
  // url twice in one argv (the run-12 "curl ×2" measurement: every probe
  // invocation dialed an upstream-adopted URL twice before the Task-340
  // entry policy gated it pre-socket). One operand, one dial.
  let ok = false, quality = '';
  try {
    const buf = await curlRaw(url, args);
    const head = buf.slice(0, 4096).toString('latin1');
    if (isHls) ok = /#EXTM3U/.test(head);
    else ok = buf.length > 1024;
    if (ok) {
      const hm = head.match(/RESOLUTION=(\d+)x(\d+)/);
      if (hm) {
        const h = parseInt(hm[2], 10);
        quality = h >= 2160 ? '2160p' : h >= 1080 ? '1080p' : h >= 720 ? '720p' : h >= 480 ? '480p' : '';
      }
    }
  } catch (e) { ok = false; }
  // Task 143: got-scraping FALLBACK before declaring a card dead. MEASURED ON
  // PROD (Render free tier, Oct 2026): every ship-time probe of a freshly
  // minted stream URL 403'd in <1s (17/17 "dead") while the SAME URL family
  // fetched 200 #EXTM3U through /proxy (got-scraping) — the CDN edge
  // (z0r0.top / megaup.store / *.sbs families, Cloudflare-fronted) flags the
  // container's curl TLS fingerprint but passes got-scraping's Chrome
  // fingerprint. The sandbox's newer curl passes, which is why local A/Bs
  // never reproduced it. Treating a curl-only 403 as "dead" zeroed the whole
  // source on prod. Retry once with got-scraping (12s cap) and only report
  // dead when BOTH transports fail.
  if (!ok) {
    try {
      const gs = await gotFn();
      if (gs) {
        // Task 340 (run-12 ①): the fallback rides the guarded walk too —
        // same policy as the curl rung, per-hop checked, followRedirect:false.
        const res = await guardedGsFetch(gs, url, {
          headers: {
            'User-Agent': UA,
            ...(referer ? { Referer: referer } : {}),
            // mirror the curl probe's 256KB range for direct files — never
            // buffer a multi-GB download just to validate a card
            ...(!isHls ? { Range: 'bytes=0-262143' } : {}),
          },
          timeout: { request: 12000 },
          headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
        });
        const head = Buffer.from(res.rawBody || '').slice(0, 4096).toString('latin1');
        if (res.statusCode >= 200 && res.statusCode < 300) {
          if (isHls) ok = /#EXTM3U/.test(head);
          else ok = (res.rawBody || Buffer.alloc(0)).length > 1024;
          if (ok) {
            const hm = head.match(/RESOLUTION=(\d+)x(\d+)/);
            if (hm) {
              const h = parseInt(hm[2], 10);
              quality = h >= 2160 ? '2160p' : h >= 1080 ? '1080p' : h >= 720 ? '720p' : h >= 480 ? '480p' : '';
            }
          }
        }
      }
    } catch { /* both transports failed — the card is genuinely unreachable */ }
  }
  const verdict = { ok, quality, at: Date.now() };
  // Task 189: cap — same read-side-TTL-only leak as _resolveCache above.
  if (_probeCache.size >= 400) _probeCache.delete(_probeCache.keys().next().value);
  _probeCache.set(key, verdict);
  return verdict;
}

// ─── main entry ──────────────────────────────────────────────────────────────
function qualityRank(q) {
  const h = parseInt(String(q), 10);
  if (h >= 2160) return 0;
  if (h >= 1080) return 1;
  if (h >= 720) return 2;
  return 3;
}

async function getStreams(descriptor, _type, season, episode) {
  const started = Date.now();
  const deadline = started + GLOBAL_DEADLINE_MS;
  const wantMovie = !(season != null && episode != null);
  const ep = wantMovie ? 1 : Number(episode) || 1;

  // 1. match the title on AniSnatch
  let anime = null;
  try { anime = await matchAnime({ title: descriptor.title, year: descriptor.year, anilistId: descriptor.anilistId, wantMovie }); } catch (e) { warn('match error', e.message); }
  if (!anime) { log('no match for', descriptor.title); return []; }
  const remaining = () => GLOBAL_DEADLINE_MS - (Date.now() - started);
  if (remaining() < 4000) return [];

  // 2. servers for this episode — categories sub / dub / soft-sub
  // Task 190: the payload now carries the api/init-issued snatchToken
  // (token:null answers "Session expired" since the site's protocol drift).
  let snatchToken = null;
  try { snatchToken = await getSnatchToken(); } catch (e) { warn('init fail', e.message); }
  let svs = await apiCall('api/loadSVs', { id: anime.id, ep, token: snatchToken });
  if (svs && !svs.__error && snatchToken && (!svs.success || svs.error)) {
    // token expired mid-session (server binds it tighter than the page
    // session) — one forced re-init + retry before giving up
    warn('snatch token rejected — re-initializing');
    try { snatchToken = await getSnatchToken({ force: true }); svs = await apiCall('api/loadSVs', { id: anime.id, ep, token: snatchToken }); } catch (e) { warn('init retry fail', e.message); }
  }
  if (!svs || svs.error || svs.__error || !svs.success || !svs.server) { log('loadSVs empty'); return []; }
  const cats = [
    { cat: 'sub', label: 'SUB' },
    { cat: 'dub', label: 'DUB' },
    { cat: 'soft-sub', label: 'SOFT-SUB' },
  ];
  const jobs = [];
  for (const { cat, label } of cats) {
    const list = Array.isArray(svs.server[cat]) ? svs.server[cat] : [];
    list.sort((a, b) => (b.priority || 0) - (a.priority || 0));
    // Task 124: build ALL candidate jobs first, then score them
    // (site priority × 3 + family weight + learned probe boost) and keep
    // the SERVER_CAP best — a known-good family below the site's cut can
    // still make it when higher-priority slots are historically flaky.
    const catJobs = [];
    for (const s of list) {
      if (!s || !s.source) continue;
      catJobs.push({ cat, label, priority: s.priority || 0, serverTitle: s.title || s.server, serverId: s.server, source: s.source });
    }
    catJobs.sort((a, b) => jobScore(b) - jobScore(a));
    jobs.push(...catJobs.slice(0, SERVER_CAP));
  }
  if (!jobs.length) return [];

  // 3+4. pipelined resolve + probe — each worker resolves a server's player
  //    page(s) and probes its streams INLINE, so probes overlap resolution
  //    (two sequential phases could not fit the 31s wrapper race on a loaded
  //    CPU: the resolve tail ate the probe window and shipped zero cards).
  censusReset(); // Task 574: ALWAYS-on resolve census for this round
  const results = [];
  const seenUrls = new Set();
  let cursor = 0;
  async function worker() {
    while (cursor < jobs.length && remaining() > 3000 && results.length < CARD_CAP * 2) {
      const job = jobs[cursor++];
      try {
        const r = await resolveServerSource(job.source, { snatchToken, animeId: anime.id });
        if (!r) { recordServerProbe(job.serverId, false); continue; }
        let anyOk = false;
        for (const src of r.sources) {
          if (remaining() < 1200 || results.length >= CARD_CAP) break;
          const urlKey = src.url.split('?')[0];
          if (seenUrls.has(urlKey)) continue;
          seenUrls.add(urlKey);
          const isHls = src.type === 'hls' || /\.m3u8(\?|$)/i.test(src.url);
          const probe = await probeStream(src.url, r.referer || '', isHls);
          if (!probe.ok) { log('probe dead', src.url.slice(0, 80)); continue; }
          anyOk = true;
          results.push({ job, src, subtitles: r.subtitles, referer: r.referer, probe });
        }
        recordServerProbe(job.serverId, anyOk);
      } catch (e) { log('resolve fail', job.serverId, e.message); recordServerProbe(job.serverId, false); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(RESOLVE_CONCURRENCY, jobs.length) }, (_, i) =>
    new Promise((r) => setTimeout(r, i * RESOLVE_STAGGER_MS)).then(worker))); // Task 574: spread the initial GET burst (measured CF trigger)
  // Task 574: the zero-must-explain law — one ALWAYS-on line per round.
  // Challenge-flap / CF-429 rounds previously nulled invisibly; the census
  // names the class (pageDead = status>=400 GETs, challenges/solved = gate
  // walk, noBlob = player page without a source blob) without per-worker spam.
  warnAlways(`resolve census: jobs=${jobs.length} pages=${_resolveCensus.pages} challenges=${_resolveCensus.challenges} solved=${_resolveCensus.solved} pageDead=${_resolveCensus.pageDead} noBlob=${_resolveCensus.noBlob} resolved=${results.length}`);

  // 5. build cards — quality first, then the Task 124 server score
  //    (site priority + family weight + learned probe boost); quality is
  //    derived per result BEFORE the sort so the rank comparison is real.
  for (const r of results) {
    const isHls = r.src.type === 'hls' || /\.m3u8(\?|$)/i.test(r.src.url);
    r._quality = r.probe.quality || (r.src.label && /4k|2160/i.test(r.src.label) ? '2160p' : r.src.label && /1080/i.test(r.src.label) ? '1080p' : r.src.label && /720/i.test(r.src.label) ? '720p' : isHls ? 'HLS' : 'MP4');
  }
  results.sort((a, b) => qualityRank(a._quality) - qualityRank(b._quality) || jobScore(b.job) - jobScore(a.job));
  const streams = [];
  for (const r of results) {
    if (streams.length >= CARD_CAP) break;
    const { job, src, subtitles } = r;
    const probe = r.probe;
    const referer = r.referer || '';
    const isHls = src.type === 'hls' || /\.m3u8(\?|$)/i.test(src.url);
    const quality = r._quality;
    const mimeType = isHls ? 'application/vnd.apple.mpegurl' : (/\.ts(\?|$)/i.test(src.url) ? 'video/mp2t' : 'video/mp4');
    // [SUB]/[DUB]/[SOFT-SUB] ride in the SERVER name segment (NxSHA
    // "- [Multi-Lang]" convention) — the resolver rebuilds card names from
    // brand/quality/label/server, so the category must live inside the
    // server segment to survive onto the wire.
    const serverName = `${job.serverTitle} - [${job.label}]`;
    const name = `PhoeniX · ${quality} · AniSnatch · ${serverName}`;
    const titleLine = `${descriptor.title}${descriptor.year ? ' (' + descriptor.year + ')' : ''} — ${job.label} · ${job.serverTitle}`;
    const card = {
      name,
      title: titleLine,
      url: src.url,
      quality,
      type: mimeType,
      size: '',
      headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
      _height: parseInt(quality, 10) || undefined,
      _server: serverName,
      _lang: job.cat === 'dub' ? 'english' : 'japanese',
      _isDub: job.cat === 'dub',
      _isMulti: false,
      _anisnatch: { cat: job.cat, priority: job.priority, score: jobScore(job) },
    };
    if (subtitles.length) {
      card.subtitles = subtitles.slice(0, 40).map(x => ({
        id: normalize(x.label) || 'en',
        url: x.file,
        lang: x.label,
      }));
    }
    streams.push(card);
  }

  // Task 126 POLISH: ship order must use the SAME score that picked the
  // SERVER_CAP slots (site priority ×3 + family weight + learned probe
  // boost) — the raw site priority alone shipped demoted nested-iframe
  // families (SnatchCDN −10) above direct-play ones (AniYT +30) whenever
  // the site ranked them high, exactly what the Task 124 weights exist to
  // prevent. Quality still wins first.
  streams.sort((a, b) => (qualityRank(a.quality) - qualityRank(b.quality)) || ((b._anisnatch.score || b._anisnatch.priority || 0) - (a._anisnatch.score || a._anisnatch.priority || 0)));
  if (process.env.DEBUG_SCRAPERS) log('ship order', streams.slice(0, 12).map(s => `${(s._server || '?').replace(/ - .*/, '')}:${s._anisnatch.score}(p${s._anisnatch.priority})`).join(' '));
  log(streams.length + ' cards from ' + results.length + ' resolutions in ' + (Date.now() - started) + 'ms');
  return streams;
}

// arm the background session refresher on first load (server runtime)
armSessionRefresher();

module.exports = {
  getStreams,
  matchAnime,
  getSession,
  // Task 342: additive _internals seam (task340 hub_extractor pattern) —
  // fixture battery needs fetchWithReferer + the status-split helpers.
  _internals: { decryptResponse, encryptPayload, subst, buildWireBody, parseSourceBlob, probeStream, decodeConfig, fetchWithReferer, curlRawWithStatus, curlStatusFromBuf, CURL_STATUS_MARK, isVideoChallenge, runChallengeInVM, apiCall, getSnatchToken, solveVideoChallenge, resolveServerSourceFresh, extractIframe, challengeGateDecision },
};
