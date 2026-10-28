// src/utils/streamGate.cjs
// ─── Server-side liveness verdicts for flaky direct-card hosts ──────────────
//
// WHY (Task 42 sweep evidence — every final card on Inception / BreakingBad
// S1E1 / Frieren S1E1 probed with magic-byte + playlist-tree checks):
//   1. pixeldrain.com|dev /api/file/<id> hosts ANY file type. Status-only
//      liveness checks (Task 39/41 headOk / pdAliveCached) pass 200/206 ZIP
//      season-packs (sweep caught "Movies4u.Foo.Frieren...S01E01-14...zip",
//      4.97GB, application/zip, filename says 1080p!) → shipped as "streams"
//      → player error / stuck loading. 8 such dead cards measured on
//      BreakingBad S1E1 alone.
//   2. vimeos.(zip|net) HLS fronts (speedracelight Omen/lamovie servers and
//      framextv providers) flipped to unconditional 403 text/html for
//      datacenter ranges (Task 40 verified 200-#EXTM3U no-referer from the
//      same sandbox; 2026-09-17 sweep: 403 text/html with/without Referer,
//      with/without browser header set, fresh tokens included) → the card
//      IS an HTML error page — the exact "html url" class the user reports.
//   3. fetch.nexabloom.top (itachi/anikoto/anidoor/animeflix/raflix/
//      nikastream/anikototv/streamxtv anime cards): Cloudflare 403 HTML,
//      referer-immune (verified with itachi.su / animekoto / strem referers),
//      cf-ray present. 15+ dead anime cards in one sweep.
//   4. nhdapi.com/anime/<id>/<ep> (raflix): returns 200 text/html — an API
//      HTML PAGE shipped as a stream URL. Never a media stream.
//   5. moon|sun.peakstorm.top + scraper.vidbolt.xyz (playeng.animeapps.top row out — anibd removed 2026-10)
//   6. *.jordanblackwell.bid — stellar.rip's Task-359 CDN family (mobile-UA gate;
//      desktop-UA 403s must not hard-kill the cards — gate-aware verdict path)
//      (the vidking/speedracelight family behind cinewave/videasy/cineby/
//      videasyto/vidsrcsbs/watchseries/vidking/streamxtv/anibd): these trees
//      DIE TRANSIENTLY — 2026-09-16 sweep caught peakstorm r2/cdn1 trees
//      with dead children across 10 sources simultaneously (same backend
//      shared); 2026-09-17 vidbolt master+variant 200 but SEGMENTS return
//      text/html. Trees recover later (peakstorm verified alive again next
//      day), so verdicts must SELF-HEAL, not ban permanently.
//   6. prox.anicore.tv (anikage HLS/MP4 relay, Origin-gated → routed through
//      our /proxy): Task 44 final sweep caught the relay DOWN — 5/5 cards
//      502 simultaneously (5 distinct fresh tokens, same host) while every
//      other source was healthy. Probe fidelity is EXACT here: the card URL
//      the player fetches IS our /proxy, i.e. our own server does the
//      upstream fetch — a 502 to the probe is a 502 to the player. Relay
//      outages are transient (upstream redeploys), so the self-healing
//      verdicts apply: dead phase → drop cards (no stuck-loading), alive
//      phase → ship normally.
//
// HOW (zero budget impact — Task 36 architecture untouched):
//   Probes NEVER block resolution. StreamResolver fires a non-blocking
//   kick() per gated URL as each source settles; the card-build loop
//   consults the verdict cache synchronously:
//       alive   → ship
//       dead    → drop card (no html-url / zip-url / dead-tree cards ship)
//       unknown → ship (status quo — probe pending/inconclusive/network flake)
//   Deep HLS probe follows the playlist tree (master → child → grandchild)
//   exactly as the player would, so "alive master + dead children" trees
//   are caught. Verdicts self-heal via short TTLs.
//   /proxy-wrapped cards are gated on their INNER hostname (the upstream
//   we proxy), but probed at the CARD URL — exactly what the player fetches.
//
// DUAL IMPORT (same pattern as site-secrets.cjs): CJS require + ESM default
// interop both work.

'use strict';

const dns = require('node:dns');

// Verdict cache: positive entries live longer than negative ones (a dead
// file can be re-uploaded under the same ID far less often than a flaky
// host recovers).
// Task 285 r14 (CineWave "PixelDrain stuck" backlog item): ALIVE verdicts on
// FILE-LEVEL hosts (pixeldrain) now expire in 5 minutes instead of 10. The
// bandwidth-captcha oracle (Task 183) is a ROLLING state — a hot CineWave 4K
// file can burn its free-tier bandwidth window and flip 206→403-captcha
// WITHIN a 10-minute alive verdict, and a captcha'd file that ships = the
// player's exact "stuck on loading" (mpv cannot solve the captcha). A shorter
// alive window halves that stale-ship gap at a probe cost of one cheap HEAD +
// info fetch per file per 5 minutes (file-level queue, bounded). Dead stays
// 5min; every non-file-level host keeps the 10min alive TTL.
const VERDICT_TTL_ALIVE_MS = 10 * 60 * 1000;
const VERDICT_TTL_ALIVE_FILE_MS = 5 * 60 * 1000;
const VERDICT_TTL_DEAD_MS = 5 * 60 * 1000;
const PROBE_TIMEOUT_MS = 4000;
const MAX_HLS_FETCHES = 3;      // master + up to 2 playlist levels
const MAX_CONCURRENT = 6;       // probe chains in flight (fire-and-forget CPU guard)
// Task 183: bounded queue depth for file-level (pixeldrain) probes waiting on
// a concurrency slot. Beyond this, probes fall back to insta-'unknown' so a
// pathological kick storm can never grow the waiter list unbounded.
const MAX_PD_QUEUE = 64;

// Gated host families (regex on the effective hostname — INNER host for
// /proxy-wrapped cards):
//   pixeldrain.com|dev  — any-file-type host (zips ship as "streams")
//   vimeos.zip|net      — inverted-referer HLS, now unconditional 403 html
//   peakstorm.top       — vidking/speedracelight family (moon/sun/… rotate)
//   (animeapps.top row REMOVED 2026-10 — anibd removed; nikastream never emitted it.)
//   vidbolt.xyz         — vidking family m3u8 proxy (segments went html)
//   nexabloom.top       — CF 403-html anime CDN (itachi/anikoto/…)
//   nhdapi.com          — HTML page shipped as stream URL (raflix)
//   anicore.tv          — anikage relay; whole-host 502 outages (see WHY #6)
//   lh3.googleusercontent.com — Task 54: HDHub4u/AcerMovies extraction
//                       sometimes falls back to a Google Photos THUMBNAIL
//                       (lh3.../pw/... → 200 image/png) shipped as a "stream";
//                       probing + the image-body verdict (below) kills the card.
//   r2.cloudflarestorage.com / r2.dev — Task 256: the hdhub-family backend
//                       (hdhub.thevolecitor.qzz.io — feeds cinewave, uhdmovies,
//                       nxsha, movieshunt_v2, moviesdrive_v2 finals) mints FRESH
//                       presigned GETs whose keys are ALREADY DELETED upstream:
//                       obsession (tt37287335) measured 3/3 + user screenshots
//                       (img_5124/img_5125, 2026-10-11 + 10-12) = ffmpeg 404
//                       NoSuchKey on c6b1e8c9….r2.cloudflarestorage.com/hub/{key}.
//                       Per-key file-level truth (see FILE_LEVEL_HOST_RE) —
//                       some keys in a batch stay live, so deaths must never
//                       host-circuit the shared bucket. 404 → dead (deleted);
//                       403 → dead (expired/invalid SigV4 — presigns are
//                       device-agnostic per the user's own 404 screenshots, so
//                       no residential-IP split exists to protect); probe sends
//                       an unsigned Range header for a 2KB-cheap liveness read.
//   acek-cdn.com / dramiyos-cdn.com — Task 256: the hdhub4u "Watch Online"
//                       (hdstream4u) hls2 family serves PLAYLISTS 200 but 403s
//                       SEGMENTS from datacenter egresses — the minted tokens
//                       carry a third-party asn=<n> lock that nginx enforces
//                       at segment level only (measured on obsession: master
//                       + variant 200 #EXTM3U, seg-1-v1-a1.ts 403 text/html,
//                       direct AND through /proxy, 4+ tries, both transports).
//                       These cards ship /proxy-wrapped (server IS the
//                       fetcher), so a segment-403 egress can NEVER play them
//                       — the exact "stuck on loading" symptom. Gating them
//                       puts the probe's 3-level tree walk on the player's
//                       exact path (master→variant→segment); the verdict
//                       reflects the SERVING egress, so if the CDN gate
//                       lifts (rotation/weather) the cards ship again.
//   *.veevcdn.co — Task 256r2 (movix veev server, user img_5132): the veev
//                       extractor ships its finals /proxy-wrapped ONLY
//                       (Task 181 measured the veevcdn edge as TLS-class
//                       sensitive: got-scraping chrome → 206, plain
//                       fetch/ffmpeg → 403 — a DIRECT card can never play,
//                       so our egress IS the serving egress). Measured
//                       2026-10-13: pod s-gb-102760 TCP-blackholes BOTH the
//                       sandbox and Render egresses (connect timeout, not
//                       token death) → every click = our /proxy's 502
//                       "Proxy error" page. Per-URL token truth (file-level:
//                       independent objects, no host circuit), probe with
//                       the proxy's OWN transport (got-scraping) + the
//                       wrapped card's referer; connect-class failures and
//                       pod 5xx verdict DEAD because they relay to the
//                       player verbatim through the serving path. Cards
//                       self-heal when the pod answers again.
//   NOTE: video-downloads.googleusercontent.com is deliberately NOT gated —
//   its signed links are ONE-TIME/short-lived; a probe would consume the token
//   and break real playback (Task 54: fresh link 200 video/mkv direct).
// Task 285 r20 (user: "framex lit nuvio server is showing these random errors
// while trying play streams"): img_5183/5184/5182 measured the Lit backend
// (lit.cheaptruckrepairs.cc — api.framextv.tech's "Super Barbarian" 4K/1080p
// server) with master+media playlists 200 while the #EXT-X-MAP INIT segment
// and ~50% of media segments return 502 "origin unavailable" — mpv: "trun
// track id unknown, no tfhd was found / error reading header / HTTP error 502
// Bad Gateway / unrecognized file format". The host was NOT gated, so sick
// trees shipped straight to players. Gate the whole cheaptruckrepairs.cc
// family (all framextv "Lit" server subdomains) — the deep probe + init
// check below then drops the tree while the origin is down and self-heals
// when it recovers (the peakstorm doctrine, #5 in the header note).
const GATED_HOST_RE = /(^|\.)pixeldrain\.(com|dev)$|(^|\.)vimeos\.(zip|net)$|(^|\.)peakstorm\.top$|(^|\.)vidbolt\.xyz$|(^|\.)nexabloom\.top$|(^|\.)nhdapi\.com$|(^|\.)urbansolardiyprojectshub\.site$|(^|\.)anicore\.tv$|(^|\.)hakunaymatata\.com$|(^|\.)lh3\.googleusercontent\.com$|(^|\.)r2\.cloudflarestorage\.com$|(^|\.)r2\.dev$|(^|\.)acek-cdn\.com$|(^|\.)dramiyos-cdn\.com$|(^|\.)veevcdn\.co$|(^|\.)cheaptruckrepairs\.cc$|(^|\.)jordanblackwell\.bid$/i;
// Task 110: sources can declare extra gated hosts via `this.gatedHosts`
// (sourceRegistry) — e.g. dahmermovies4k's a/p.111477.xyz CF-challenge class.
// Suffix semantics: a source declaring '111477.xyz' gates every subdomain.
const { GATED_SOURCE_HOSTS } = require('./sourceRegistry.cjs');
const VIDEO_EXT_RE = /\.(mkv|mp4|webm|avi|ts|m2ts|mov|flv|wmv|mpg|mpeg|m4v)(?:[?#]|$)/i;
const ARCHIVE_EXT_RE = /\.(zip|rar|7z|tar|gz|001)(?:[?#]|$)/i;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

// Task 394 (audit-cf-run1 hardening: streamgate-unbounded-body-and-locks):
// the two probe-body reads rode bare res.text() (a hostile/oversized reply
// buffers whole into memory — the Task-355 counting-destroyer class) and
// hostLocks grew one entry per host FOREVER (a long-lived instance crawling
// many mirrors leaks the Map). Bodies now ride the shared bounded reader
// (256KB cap — every verdict here parses JSON or greps a marker inside that)
// and the lock map is capped on set (Task-189 doctrine: cap on set, evict
// oldest) — a re-locked host just rebuilds a fresh chain.
const { boundedFetchText } = require('./bounded-read.cjs');
const HOSTLOCKS_MAX = 512;

const verdicts = new Map(); // url -> { state: 'alive'|'dead', at }
const inFlight = new Map(); // url -> promise
const hostLocks = new Map(); // inner host -> promise chain (serialize probes per upstream)
// Host-level circuit breaker: when a host racks up consecutive dead verdicts
// (nexabloom: EVERY url 403-html; vidbolt: whole trees dead), stop re-probing
// every new per-URL token — verdict 'dead' instantly. Self-heals after the
// window; a single alive verdict resets the counter.
// Task 66: FILE-LEVEL hosts are EXEMPT from the circuit. On pixeldrain the
// unit of death is the FILE (individual 404 / zip upload), never the host —
// 3 dead files among a 44-link batch is NORMAL (cinewave ships 44-64
// pixeldrain files per title; a few zips/dead ids are routine). Feeding those
// file deaths into the host circuit opened it mid-request and then
// verdict-deaded every OTHER live pixeldrain file of the SAME resolve
// without probing (verified: a circuit-dropped bHfvUQQA answers 206
// video/x-matroska) — cinewave/hdhub4u/uhdmovies/movieshunt/vegamovies/
// bollyflix all funnel into pixeldrain finals, so one title's 3 zip files
// zero'd those sources on the NEXT titles for 5 minutes. This was the
// systemic "only ~10 sources return streams" regression (production A/B
// vs the original repo measured it). HLS hosts KEEP the circuit: their
// deaths ARE host-class (same tree backend flips for every token).
const FILE_LEVEL_HOST_RE = /(^|\.)pixeldrain\.(com|dev)$/i;
// Task 256: R2 presigned URLs are FILE-LEVEL too (each key lives/dies
// independently — the obsession batch had live FSL/pixeldrain siblings next
// to 404 R2 keys), so per-key 'dead' verdicts must NOT feed the host circuit
// breaker (the bucket host is shared by the whole hdhub backend across every
// source+title; host-circuiting it would zero unrelated LIVE keys — the Task
// 66 regression class). File-level also gives R2 probes the bounded QUEUE
// instead of insta-'unknown' starvation, and their verdicts stay per-URL.
const FILE_LEVEL_HOST_RE2 = /(^|\.)r2\.cloudflarestorage\.com$|(^|\.)r2\.dev$/i;
// Task 256r2: veevcdn pods — per-URL token truth (independent objects; the
// blackholed s-gb-102760 pod must not circuit other pods). Same contract as
// R2/pixeldrain: file-level queue, per-URL verdicts, ensureVerdicts coverage.
const FILE_LEVEL_HOST_RE3 = /(^|\.)veevcdn\.co$/i;
function isFileLevelHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return FILE_LEVEL_HOST_RE.test(h) || FILE_LEVEL_HOST_RE2.test(h) || FILE_LEVEL_HOST_RE3.test(h);
}
const VEEVCDN_HOST_RE = FILE_LEVEL_HOST_RE3;
// Connect-class network errors = the TCP/TLS edge never answered. Only
// consumed by the proxied-serving host rule (probeVeevCdn) — for DIRECT-card
// hosts a datacenter connect failure says nothing about the player's
// residential IP (Task 65/67 precedent), so this stays scoped.
function isConnectClassErr(e) {
  const codes = new Set(['ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'EPROTO', 'ENOTFOUND', 'EAI_AGAIN']);
  let cur = e;
  for (let i = 0; i < 3 && cur; i++) {
    if (cur && cur.code && codes.has(cur.code)) return true;
    if (cur && (cur.name === 'AbortError' || cur.name === 'TimeoutError')) return true;
    cur = (cur && (cur.cause || cur.error)) || null;
  }
  return false;
}
// Task 256: R2 probe helper — cheap ranged liveness GET.
const R2_HOST_RE = FILE_LEVEL_HOST_RE2;

// Task 256r2: veevcdn pod verdict — probe with the SERVING transport.
// veev cards ship /proxy-wrapped only, and the /proxy handler fetches its
// upstreams with got-scraping (plain fetch() 403s the veevcdn edge even on
// live tokens — Task 181), so this probe uses the same class + the wrapped
// card's referer and classifies against the serving path's truth:
//   200/206 non-HTML    → alive
//   403/404/410         → dead (token dead / file gone)
//   5xx                 → dead (the pod's answer relays to the player
//                         verbatim through /proxy — a guaranteed-broken card)
//   connect-class error → dead (our egress IS the player's path; measured
//                         2026-10-13: s-gb-102760 pod blackholes both egresses
//                         → the user's img_5132 502-on-click)
//   anything else       → unknown (fail-open)
// r14 wave-2 (R14-08, run-11/13 out-of-scope lead
// `probeVeevCdn-unguarded-followRedirect-rung` confirmed): the probe dial had
// NO entry/per-hop policy — got followed redirects internally with zero checks
// (a hostile/decoy pod front could 302 this probe onto loopback/RFC1918
// targets, and `rawBody` buffered the ENTIRE body of a Range-ignoring origin).
// Serving-transport parity with the /proxy path is preserved (got-scraping,
// same headers class) while the dial now rides the shared guard chain:
// assertPublicProbeEntry (name policy) → manual followRedirect:false hop walk
// with assertPublicProbeHop (name + resolve-and-refuse DNS per hop, 10-hop
// budget = got's old default) → bounded HEAD read (64KB counting destroyer —
// the probe classifies from the first 64 bytes; a Range-ignoring origin
// streaming megabytes is destroyed in-flight, verdict unaffected).
// EGRESS_PRIVATE refusals answer the honest 'dead' ('egress-refused' — the
// never-playable class; veevcdn is file-level so this stays per-URL and never
// feeds the host circuit breaker).
const PROBE_HEAD_CAP = 64 * 1024;
async function probeVeevCdn(target, headers = {}) {
  let got;
  try { got = (await import('got-scraping')).gotScraping; } catch { return 'unknown'; }
  let gp;
  try { gp = require('./guardedProbe.cjs'); } catch { return 'unknown'; }
  let current;
  try {
    current = gp.assertPublicProbeEntry(target).href;
  } catch (e) {
    if (e?.code === 'EGRESS_PRIVATE') {
      try { console.log(`[streamGate] veevcdn probe egress-refused (${String(e.hostname || '').slice(0, 80)}) — dead`); } catch {}
      return 'dead';
    }
    return 'unknown';
  }
  try {
    const probeHeaders = { Range: 'bytes=0-2047', ...headers };
    let resp = null;
    for (let hop = 0; ; hop++) {
      await gp.assertPublicProbeHop(current); // name policy + resolve-and-refuse DNS pre-dial
      const s = got.stream(current, {
        headers: probeHeaders,
        followRedirect: false,
        timeout: { request: PROBE_TIMEOUT_MS },
        throwHttpErrors: false,
        http2: false,
        retry: { limit: 0 },
        isStream: true,
      });
      resp = await new Promise((resolve, reject) => {
        // Header-phase stall keeps the historical ETIMEDOUT classification
        // (isConnectClassErr → 'dead' — the measured s-gb-102760 blackhole
        // class: a pod that never answers headers is dead for every user).
        const t = setTimeout(() => { try { s.destroy(); } catch {} reject(Object.assign(new Error('veevcdn probe response timeout'), { code: 'ETIMEDOUT' })); }, PROBE_TIMEOUT_MS);
        s.once('response', (r) => { clearTimeout(t); resolve(r); });
        s.once('error', (e) => { clearTimeout(t); reject(e); });
      });
      const loc = resp.headers && (resp.headers.location || resp.headers.Location);
      if (resp.statusCode >= 300 && resp.statusCode < 400 && loc) {
        if (hop >= 10) return 'unknown'; // got's old maxRedirects default — budget exhausted, fail-open
        try { current = new URL(String(loc), current).href; } catch { return 'unknown'; }
        try { (resp.request || resp.socket || s).destroy?.(); } catch {}
        try { s.destroy(); } catch {}
        continue;
      }
      // Bounded head read: the probe needs the first 64 bytes for the HTML
      // decoy check; a Range-ignoring origin's full body is destroyed
      // in-flight past PROBE_HEAD_CAP (memory bounded regardless of upstream).
      const head = await new Promise((resolve) => {
        const chunks = [];
        let total = 0;
        const finish = () => { try { s.destroy(); } catch {} resolve(Buffer.concat(chunks)); };
        const t = setTimeout(finish, PROBE_TIMEOUT_MS);
        s.on('data', (c) => {
          chunks.push(c);
          total += c.length;
          if (total >= PROBE_HEAD_CAP) { clearTimeout(t); finish(); }
        });
        s.once('end', () => { clearTimeout(t); finish(); });
        s.once('error', () => { clearTimeout(t); finish(); });
      });
      const status = resp.statusCode;
      if (status === 200 || status === 206) {
        const h = head.subarray(0, 64).toString('latin1').trimStart().slice(0, 32).toLowerCase();
        if (h.startsWith('<!doctype') || h.startsWith('<html')) return 'dead'; // html page, not media
        return 'alive';
      }
      if (status === 403 || status === 404 || status === 410) return 'dead';
      if (status >= 500) return 'dead'; // serving-path honesty — the player gets this exact status
      return 'unknown';
    }
  } catch (e) {
    if (e?.code === 'EGRESS_PRIVATE') {
      try { console.log('[streamGate] veevcdn probe egress-refused mid-walk — dead'); } catch {}
      return 'dead';
    }
    if (isConnectClassErr(e)) return 'dead';
    return 'unknown';
  }
}
const circuits = new Map(); // host -> { deaths, lastAt, openUntil }
const CIRCUIT_DEATHS = 3;
const CIRCUIT_WINDOW_MS = 10 * 60 * 1000;
const CIRCUIT_OPEN_MS = 5 * 60 * 1000;
let activeProbes = 0;
const waiters = [];

// Effective hostname for gating: /proxy and /range-proxy cards act on their
// INNER url (the upstream we proxy); everything else is its own host.
function gateHostOf(href) {
  try {
    const u = new URL(href);
    if (u.pathname === '/proxy' || u.pathname === '/range-proxy') {
      const inner = u.searchParams.get('url');
      if (inner) return new URL(inner).hostname;
    }
    return u.hostname;
  } catch (e) {
    return '';
  }
}

function isGatedHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (GATED_HOST_RE.test(h)) return true;
  for (const suffix of GATED_SOURCE_HOSTS) {
    if (h === suffix || h.endsWith(`.${suffix}`)) return true;
  }
  return false;
}

// Set-only check (no hardcoded RE): TRUE only for source-declared gated hosts.
// Semantics differ from GATED_HOST_RE membership: declared hosts are the
// "server egress is IP-class-blocked, the player's residential IP decides"
// class (dahmermovies4k: p.111477.xyz CF-managed-challenge 403s datacenter
// probes; the upstream Nuvio provider ships this exact flow to devices) —
// their 403 verdicts must stay 'unknown' (never feed the circuit breaker).
function isSourceGatedHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h) return false;
  for (const suffix of GATED_SOURCE_HOSTS) {
    if (h === suffix || h.endsWith(`.${suffix}`)) return true;
  }
  return false;
}

// Concurrency gate so a burst of gated cards cannot stampede upstream/CPU.
async function acquire() {
  if (activeProbes < MAX_CONCURRENT) { activeProbes++; return; }
  await new Promise(resolve => waiters.push(resolve));
  activeProbes++;
}
function release() {
  activeProbes--;
  const w = waiters.shift();
  if (w) w();
}

// Definitive network failures. ENOTFOUND is DNS NXDOMAIN — the NAME does
// not exist (Node reports temporary resolver failures as EAI_AGAIN, not
// ENOTFOUND), so no client-side flake path recovers it. Verified with a
// second OS-resolver lookup before committing to 'dead'. Only used for
// GATED families where the probe IS the player's fetch path (proxied) or
// the host is user-independent (pixeldrain). Everything else — timeouts,
// aborts, EAI_AGAIN, TLS, 5xx — stays 'unknown' (never drop on inconclusive).
function isNxDomainErr(e) {
  return String(e?.cause?.code || e?.code || '').toUpperCase() === 'ENOTFOUND';
}

// Task 337 (run-10, confirmed low streamGate-probe-rungs): the probe fetches
// ride the shared guarded-probe helper — entry name+DNS policy, connect-time
// validation on EVERY followed redirect hop, final-hop re-check. The 1-2 bit
// internal-response oracle (private target answers 200/403 differently than
// it times out) collapses: a refused target is a definitive 'dead' verdict,
// the same constant answer for every private shape.
const { guardedProbeFetch } = require('./guardedProbe.cjs');
function isEgressRefused(e) {
  return String(e?.code || '') === 'EGRESS_PRIVATE';
}

async function fetchWithTimeout(url, opts) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
  try {
    // Task 337: guarded probe (was plain fetch) — refusals throw EGRESS_PRIVATE.
    return await guardedProbeFetch(url, { ...opts, signal: ctrl.signal, redirect: 'follow' });
  } finally {
    clearTimeout(t);
  }
}

// Pixeldrain file verdict. HEAD is enough (headers carry every signal);
// falls back to a 2KB ranged GET when HEAD is rejected outright.
//   dead file  → 404 (+ application/json)
//   non-video  → 200/206 + Content-Disposition filename.zip/.rar
//   video      → 200/206 + ct video/x-matroska|video/mp4 (or octet-stream)
//                + Content-Disposition filename.mkv/.mp4
// Task 181: pixeldrain METADATA endpoint — /api/file/<id>/info is NOT download-
// gated (measured live: 200 JSON from a datacenter IP while /api/file GET 403s
// for the same id class on other files) and cleanly separates live videos from
// deleted files ({"success":false,"value":"not_found"}). Used to upgrade the
// plain-403 (datacenter-gate) verdict from 'unknown' to 'alive' when the file
// is provably a playable video, and to catch video/zip mime on ambiguous
// octet-stream responses. NEVER overrides the captcha-403 'dead' verdict — a
// bandwidth-captcha'd file still has live info metadata but is unplayable.
// Task 183: the info JSON's `availability` field IS the download-state oracle
// (egress-independent — metadata is served identically to every IP):
//   ""                                     → downloadable (healthy)
//   "file_rate_limited_captcha_required"   → bandwidth captcha (Endgame
//                                            r1wpHyg5 live-verified: /info
//                                            200 + video/matroska + this
//                                            availability while every IP's
//                                            download 403s)
// Any non-empty availability means the file is NOT downloadable right now
// (captcha, abuse/DMCA hold, …) — 'dead' regardless of mime. Without this
// check the Task 181 mime upgrade flipped captcha'd files to 'alive' whenever
// the 403 body itself lacked the captcha marker, and the player then hit the
// 403 the probe never saw.
async function pixeldrainInfoVerdict(fileUrl) {
  try {
    const u = new URL(fileUrl);
    const m = u.pathname.match(/\/api\/file\/([^/?#]+)/);
    if (!m) return null;
    const infoUrl = `${u.protocol}//${u.hostname}/api/file/${m[1]}/info`;
    const res = await fetchWithTimeout(infoUrl, { headers: { 'user-agent': UA } });
    let body = '';
    try { body = await boundedFetchText(res, 262144); } catch (_) { /* consumed or errored */ } // Task 394: 256KB — the /info JSON is tiny
    if (res.status === 404 || /not_found/.test(body)) return 'dead';
    if (res.status !== 200) return null;
    let json;
    try { json = JSON.parse(body); } catch (_) { return null; }
    if (String(json?.availability || '')) return 'dead'; // Task 183 oracle
    const mime = String(json?.mime_type || '').toLowerCase();
    const name = String(json?.name || '');
    if (/^video\//.test(mime) || mime.includes('x-matroska')) return 'alive';
    if (/\bzip\b/.test(mime) || ARCHIVE_EXT_RE.test(name)) return 'dead';
    if (name && VIDEO_EXT_RE.test(name)) return 'alive';
    return null;
  } catch {
    return null; // metadata flake — leave the verdict untouched
  }
}

async function probePixeldrain(url) {
  let res;
  try {
    res = await fetchWithTimeout(url, { method: 'HEAD', headers: { 'user-agent': UA } });
  } catch (e) {
    try {
      res = await fetchWithTimeout(url, { headers: { 'user-agent': UA, 'range': 'bytes=0-2047' } });
      try { await res.body.cancel(); } catch (_) { /* already consumed or errored */ }
    } catch (e2) {
      if (isNxDomainErr(e2)) {
        // Double-check DNS once: NXDOMAIN confirmed twice (OS resolver) → the
        // host is gone for every user; a one-shot resolver hiccup → 'unknown'.
        try { await dns.promises.lookup(new URL(url).hostname); return 'unknown'; } catch (_) { return 'dead'; }
      }
      return 'unknown'; // network flake — never drop on inconclusive
    }
  }
  if (res.status === 404 || res.status === 410) return 'dead';
  // Task 57: pixeldrain 403 has TWO distinct meanings. (a) The documented
  // datacenter-gate (residential passes — 'unknown'); (b) the FILE-level
  // bandwidth captcha: `{"value":"file_rate_limited_captcha_required"}` —
  // pixeldrain rate-limits hotlink downloads once a free-tier file's rolling
  // bandwidth runs out (verified live: GoT S01E01 6.4GB file, 77GB used in 3
  // days → 403 captcha JSON from EVERY IP, player included). Case (b) is DEAD
  // for users — mpv cannot solve a captcha. Read the 403 body and decide.
  if (res.status === 403) {
    try {
      const bodyRes = await fetchWithTimeout(url, { headers: { 'user-agent': UA, 'range': 'bytes=0-2047' } });
      const body = await boundedFetchText(bodyRes, 262144); // Task 394: bounded — the captcha marker sits in the first bytes
      try { await bodyRes.body.cancel(); } catch (_) { /* already consumed or errored */ }
      if (body.includes('file_rate_limited') || body.includes('captcha_required')) return 'dead';
    } catch { /* body fetch failed — inconclusive */ }
    // Task 181: plain 403 = datacenter-gate class (residential passes). The
    // /info metadata endpoint is not download-gated — use it to prove the
    // file is a live playable video ('alive') or a deleted id ('dead');
    // inconclusive metadata stays 'unknown' exactly as before.
    const infoVerdict = await pixeldrainInfoVerdict(url);
    if (infoVerdict) return infoVerdict;
    return 'unknown'; // plain 403 without the captcha body → IP-gate class
  }
  if (res.status < 200 || res.status >= 400) return 'unknown';

  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const cd = (res.headers.get('content-disposition') || '').toLowerCase();
  const fnMatch = cd.match(/filename\*?=(?:utf-8'')?([^;\s]+)/);
  const filename = fnMatch ? decodeURIComponent(fnMatch[1].replace(/^"|"$/g, '')) : '';

  if (ct.includes('application/json')) return 'dead';
  if (ct.includes('text/html')) return 'dead';
  if (filename && ARCHIVE_EXT_RE.test(filename)) return 'dead';
  if (/\bzip\b|\brar\b|x-7z|x-tar|gzip/.test(ct)) return 'dead';
  if (filename && VIDEO_EXT_RE.test(filename)) return 'alive';
  if (ct.startsWith('video/') || ct.includes('x-matroska')) return 'alive';
  if (ct.includes('octet-stream') && !filename) {
    // can't tell from headers — ask the ungated metadata endpoint
    const infoVerdict = await pixeldrainInfoVerdict(url);
    if (infoVerdict) return infoVerdict;
    return 'unknown'; // ship when inconclusive
  }
  if (ct.includes('octet-stream') && filename && !ARCHIVE_EXT_RE.test(filename)) return 'alive';
  return 'unknown';
}

// Body-truth media sniff: mirrors in the vidking/peakstorm family lie about
// Content-Type (200 text/html + real MPEG-TS body, 206 image/jpeg + TS body —
// both verified live Task 42). The BODY decides, the header never does.
function isMediaBody(body) {
  const s = body.slice(0, 2048);
  if (s.length === 0) return false;
  if (s.indexOf('\u0000') !== -1) return true;                                 // NUL byte → binary (TS/MKV/MP4)
  if (s.charCodeAt(0) === 0x47 && s.length > 188 && s.charCodeAt(188) === 0x47) return true; // TS sync doublet
  if (s.slice(4, 8) === 'ftyp') return true;                                   // MP4
  if (s.charCodeAt(0) === 0x1a && s.charCodeAt(1) === 0x45 && s.charCodeAt(2) === 0xdf && s.charCodeAt(3) === 0xa3) return true; // MKV EBML
  return false;
}

// One fetch level of an HLS tree, exactly as the player requests it.
//   'dead'  → definitive: 403/410/404 status, or an HTML body (the "html url" class)
//   'm3u8'  → valid playlist, body + first child line returned
//   'media' → binary/video response (segment or direct file)
//   'unknown' → inconclusive (network flake, 5xx, weird body)

// Task 177 — BOUNDED body read. `res.text()` buffers the ENTIRE upstream
// body before the 16KB slice below, so when Task 176 added the direct-file
// family hakunaymatata.com (bcdn/bcdnxw 1-2GB MP4s) to GATED_HOST_RE, every
// moviebox/vidlink resolve kicked a probe that streamed up to 4s of
// full-speed video into memory from the shared egress IP — and because the
// 4s abort turned the read into 'unknown' (never cached, kick() skips
// unknown), it repeated on EVERY request per card. That is the Task-95
// OOM class burning exactly the egress the CDN already 429-rate-limits, and
// it competes with real playback bandwidth. Read at most maxBytes via the
// stream reader and cancel the rest: playlists arrive whole (KB-sized),
// MP4/MKV bodies yield the 2KB isMediaBody head, nothing over-reads, and a
// completed read now yields a definitive media verdict that caches for the
// full alive-TTL instead of re-probing every request.
async function readBodyCapped(res, maxBytes = 16384) {
  if (!res || !res.body || typeof res.body.getReader !== 'function') {
    // No stream body (mocked/undici weirdness) — old behaviour, bounded by caller's timeout.
    try { return String(await res.text()).slice(0, maxBytes); } catch (e) { return ''; }
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      total += value.length;
      if (total >= maxBytes) {
        try { await reader.cancel(); } catch (_) { /* already closing */ }
        break;
      }
    }
  } catch (e) {
    // abort/tar-pit mid-read: return whatever arrived (caller handles '' as unknown)
  } finally {
    try { reader.releaseLock(); } catch (_) { /* reader already closed */ }
  }
  return Buffer.concat(chunks).subarray(0, maxBytes).toString('utf8');
}

async function fetchHlsLevel(url, headers = {}) {
  let res;
  let body = '';
  try {
    res = await fetchWithTimeout(url, { headers: { 'user-agent': UA, ...headers } });
    body = await readBodyCapped(res, 16384); // playlists are KB-sized; files stop at 16KB
  } catch (e) {
    // Task 337: egress refusal = definitive dead (private-shaped hop target),
    // the same constant verdict for every private shape — no oracle bits.
    if (isEgressRefused(e)) return { state: 'dead', err: 'egress-refused' };
    if (isNxDomainErr(e)) {
      // DNS NXDOMAIN (Task 44: prox.anicore.tv relay outage — every anikage
      // card unresolvable). Confirm with a second OS-resolver lookup so a
      // one-shot resolver hiccup stays 'unknown' while a real NXDOMAIN
      // (host gone for the player too) is definitive death.
      try { await dns.promises.lookup(new URL(url).hostname); return { state: 'unknown' }; } catch (_) { return { state: 'dead', err: 'ENOTFOUND' }; }
    }
    return { state: 'unknown' };
  }
  let status = res.status;
  let ct = (res.headers.get('content-type') || '').toLowerCase();
  // Task 65: lh3.googleusercontent.com/pw/ (Google Photos class — MoviesHunt
  // abhilinks chains) answers DATACENTER probes with 403 + image/png (the
  // 818B identity pixel) for files that are REAL for the user's device IP —
  // the same hotlink-block class Task 62 routed around with the google-family
  // 302-to-direct in /range-proxy. Verdict 'unknown' keeps the card alive for
  // the player (only 'dead' drops). The Task 54 THUMBNAIL class (200 +
  // image/* body) stays definitively dead below, and hard 404/410 stay dead.
  if (status === 403 && ct.startsWith('image/') && /(^|\.)lh3\.googleusercontent\.com$/i.test(new URL(url).hostname)) {
    return { state: 'unknown', status, ct, note: 'lh3-hotlink-block' };
  }
  // Task 67: fetch.nexabloom.top / *.vyrnex.top (megaplay.buzz anime CDN)
  // hard-403 ALL datacenter IPs but serve the player's residential IP — that
  // split is the DESIGN of nuvioHelpers' NO_REFERER_HOSTS direct routing
  // (AniMoTVSlash/megaplay finals: "/proxy would fetch from THIS server and
  // always 403; skipping Referer routes them as direct HLS so the PLAYER's
  // residential IP fetches them"). A datacenter 403 here is therefore NOT
  // definitive death — the whole catalog zero'd through exactly this path
  // (AniMoTVSlash JJK S1E1: chain resolved 2 live 1080p nexabloom finals,
  // gate verdicted them dead server-side). 'unknown' ships the card; the
  // device IP decides (Task 65 lh3-hotlink-block precedent).
  if (status === 403 && /(^|\.)nexabloom\.top$|(^|\.)vyrnex\.top$/i.test(new URL(url).hostname)) {
    return { state: 'unknown', status, ct, note: 'nexabloom-ipclass-gate' };
  }
  // Task 110: source-declared IP-class gates (this.gatedHosts →
  // sourceRegistry.GATED_SOURCE_HOSTS — e.g. dahmermovies4k's 111477.xyz
  // Cloudflare managed-challenge). Same nexabloom contract: the datacenter
  // 403 is the DESIGN (direct card routing, no server-side proxy possible);
  // 'unknown' ships the card and the device's residential IP decides.
  if (status === 403 && isSourceGatedHost(new URL(url).hostname)) {
    return { state: 'unknown', status, ct, note: 'source-declared-ipclass-gate' };
  }
  if (status === 403 || status === 410 || status === 404) return { state: 'dead', status, ct };
  // Task 285 r20: 5xx on a gated-HLS leaf is the player's EXACT fate (the
  // Lit origin's 502 "origin unavailable" class — measured: master 200,
  // media 200, init/segments 502 → mpv "error reading header / 502 Bad
  // Gateway"). 'unknown' shipped the sick tree fail-open forever. Retry ONCE
  // (single flapped segment ≠ dead origin) then verdict dead — the circuit
  // breaker + verdict TTLs self-heal when the origin recovers.
  if (status >= 500) {
    try {
      const res2 = await fetchWithTimeout(url, { headers: { 'user-agent': UA, ...headers } });
      const body2 = await readBodyCapped(res2, 16384);
      if (res2.status >= 500) return { state: 'dead', status, ct, note: 'origin-5xx' };
      if (res2.status === 403 || res2.status === 410 || res2.status === 404) return { state: 'dead', status: res2.status, ct };
      // recovered on retry — continue with the RETRY's status/body/ct
      status = res2.status;
      ct = (res2.headers.get('content-type') || '').toLowerCase();
      body = body2;
    } catch { return { state: 'dead', status, ct, note: 'origin-5xx-retry-failed' }; }
  }
  if (status < 200 || status >= 400) return { state: 'unknown', status, ct };
  const head = body.trimStart().slice(0, 64).toLowerCase();
  // BODY TRUTH first: binary data with a lying text/html ct is MEDIA
  // (quickstorm.top verified shipping exactly that); an html body with a
  // media ct is still an html page. Playlist markers override ct too.
  if (head.startsWith('#extm3u') || head.startsWith('#ext-x')) {
    const child = body.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'))[0];
    if (!child) return { state: 'dead', status, ct, note: 'empty-playlist' };
    let childUrl;
    try { childUrl = new URL(child, res.url || url).href; } catch (e) { return { state: 'unknown', status, ct }; }
    // Task 285 r20: fMP4 HLS trees declare the INIT segment via #EXT-X-MAP —
    // the player fetches it BEFORE any media segment, so a 502/403 init is
    // the measured Lit failure (mpv "trun track id unknown, no tfhd was
    // found / error reading header") even when every media segment is fine.
    // Surface it so probeHls can leaf-check it exactly like the player would.
    const mapUri = /#EXT-X-MAP:URI="([^"]+)"/.exec(body);
    let initUrl = null;
    if (mapUri) { try { initUrl = new URL(mapUri[1], res.url || url).href; } catch (_) { initUrl = null; } }
    return { state: 'm3u8', childUrl, initUrl, status, ct };
  }
  if (head.startsWith('<!doctype') || head.startsWith('<html') || (head.includes('<html') && !isMediaBody(body))) {
    return { state: 'dead', status, ct };
  }
  if (isMediaBody(body)) return { state: 'media', status, ct };
  // Task 54: a body that is genuinely an IMAGE (thumbnails shipped as streams —
  // lh3.googleusercontent.com/pw/ Google Photos previews via HDHub4u) can never
  // play. AFTER the isMediaBody check so the Task 42 verified lie class
  // (206 image/jpeg ct over a real TS body) still verdicts 'media'.
  if (ct.startsWith('image/')) return { state: 'dead', status, ct, note: 'image-body' };
  if (ct.includes('text/html')) return { state: 'dead', status, ct }; // html-ish body without literal <html head
  if (ct.includes('application/json')) return { state: 'dead', status, ct };
  if (ct.includes('mpegurl') || ct.includes('vnd.apple')) return { state: 'unknown', status, ct }; // ct says playlist, body unclear (truncated fetch)
  return { state: 'unknown', status, ct };
}

// Gated HLS host verdict (vimeos.*, peakstorm.*, vidbolt.xyz,
// nexabloom.top, nhdapi.com): walk the tree as the player would, up to 3
// fetches. Catches alive-master-with-dead-children and html-segment trees.
//   alive → every probed level is a valid playlist ending in real media
//   dead  → any level 403/410/404/html/empty (definitive dead signals only)
async function probeHls(url, headers = {}) {
  let current = url;
  for (let i = 0; i < MAX_HLS_FETCHES; i++) {
    const lvl = await fetchHlsLevel(current, headers);
    if (lvl.state === 'dead') return 'dead';
    if (lvl.state === 'unknown') return 'unknown';
    if (lvl.state === 'media') return 'alive';
    // Task 285 r20: leaf-check the fMP4 INIT segment (#EXT-X-MAP) before
    // trusting the tree — the player fetches it first, so its 502/403 is
    // the img_5183/5184 playback-error class even with healthy segments.
    if (lvl.initUrl) {
      const ini = await fetchHlsLevel(lvl.initUrl, headers);
      if (ini.state === 'dead') return 'dead';
      if (ini.state === 'unknown') return 'unknown';
    }
    // m3u8 → follow first child (next loop iteration)
    current = lvl.childUrl;
  }
  return 'alive'; // 3 playlist levels deep and every level valid — real tree
}

// Unwrap /proxy|/range-proxy cards: probe the INNER upstream exactly as the
// proxy would (url + referer/origin params as headers). Two wins: no self-
// request round-trip through the addon (probe fan-out used to hit our own
// Render URL), and no dependency on the https hostUrl hardcode (locally the
// addon is plain HTTP, so self-probes TLS-failed → verdicts never landed).
function unwrapProxy(href) {
  try {
    const u = new URL(href);
    if (u.pathname === '/proxy' || u.pathname === '/range-proxy') {
      const inner = u.searchParams.get('url');
      if (inner) {
        const headers = {};
        const ref = u.searchParams.get('referer');
        const org = u.searchParams.get('origin');
        if (ref) headers.referer = ref;
        if (org) headers.origin = org;
        return { url: inner, headers, range: u.pathname === '/range-proxy' };
      }
    }
  } catch (e) { /* fallthrough — probe as direct */ }
  return null;
}

async function probe(url) {
  const host = gateHostOf(url);
  // Circuit open → host is conclusively dead recently; skip the fetch queue.
  const circ = circuits.get(host);
  if (circ && circ.openUntil > Date.now()) return 'dead';
  // Task 183: FILE-LEVEL hosts (pixeldrain) QUEUE instead of insta-'unknown'.
  // Measured leak: probe() used to return 'unknown' whenever MAX_CONCURRENT
  // (6) probes were busy — and 'unknown' is never cached, so the card shipped
  // fail-open. Sources that resolve LATE in a merged round (CineWave, on the
  // big 44-card batches) kick their pixeldrain probes exactly when the 6
  // slots are held by earlier sources' HLS chains — deterministic starvation:
  // a bandwidth-captcha'd file (Endgame r1wpHyg5, live-verified 2026-10-05:
  // 403 file_rate_limited_captcha_required from BOTH sandbox and Render
  // egress) shipped on every round and 403'd every player. pixeldrain probes
  // are CHEAP (one HEAD + at most one 2KB ranged GET) — queue them (bounded,
  // FIFO via the existing acquire() waiters) so late kicks still land a
  // verdict within the resolver's 3s settle window or right after it (the
  // verdict caches for the next request). Expensive HLS chains keep the
  // insta-'unknown' busy path (their latency contract is unchanged).
  const fileLevel = isFileLevelHost(host);
  if (activeProbes >= MAX_CONCURRENT) {
    if (!fileLevel || waiters.length >= MAX_PD_QUEUE) return 'unknown';
  }
  await acquire();
  try {
    const un = unwrapProxy(url);
    const target = un ? un.url : url;
    const headers = { 'user-agent': UA, ...(un ? un.headers : {}) };
    if (un && un.range) headers.range = 'bytes=0-2047'; // range-proxy cards: ranged GET like the player
    else if (R2_HOST_RE.test(host)) headers.range = 'bytes=0-2047'; // Task 256: R2 liveness read is 2KB, not 16KB of a 50GB REMUX
    if (/^pixeldrain\.(com|dev)$/i.test(host)) return await record(host, await probePixeldrain(target));
    // Task 256: R2 keys are INDEPENDENT objects — the per-host serialization
    // lock stays OFF for R2. A 35-key obsession batch chained behind 4s-timeout
    // locks lands its verdicts minutes after the request that needed them (the
    // settle window is ~3s); R2 serves per-key GETs with no burst limiter to
    // protect at the ≤6-way global concurrency cap.
    if (R2_HOST_RE.test(host)) return await record(host, await probeHls(target, headers));
    // Task 256r2: veevcdn pods — serving-transport verdict (got-scraping),
    // connect-class/5xx → dead. See probeVeevCdn doc block above.
    if (VEEVCDN_HOST_RE.test(host)) return await record(host, await probeVeevCdn(target, headers));
    // Serialize per upstream host: concurrent same-host probes can trip
    // upstream rate-limiters (403 bursts) → false dead verdicts. Chained
    // locks keep at most ONE probe chain in flight per gated host.
    const prev = hostLocks.get(host) || Promise.resolve();
    let releaseLock;
    const myToken = new Promise(r => { releaseLock = r; });
    // Task 394: cap on set (Task-189 doctrine) — the chain map can never
    // grow unbounded on a long-lived instance crawling many mirror hosts.
    while (hostLocks.size >= 512) hostLocks.delete(hostLocks.keys().next().value);
    hostLocks.set(host, prev.then(() => myToken));
    await prev.catch(() => {});
    try {
      // Re-check after the lock wait: probes queued before the circuit opened
      // must not fetch — verdict 'dead' without the upstream round-trip.
      const circ2 = circuits.get(host);
      if (circ2 && circ2.openUntil > Date.now()) return 'dead';
      return await record(host, await probeHls(target, headers));
    } finally {
      releaseLock();
    }
  } catch (e) {
    return 'unknown';
  } finally {
    release();
  }
}

// Feed the host circuit breaker: dead → deaths++, ≥3 in window → open;
// alive → reset. File-level hosts (pixeldrain) never feed the circuit —
// their dead verdicts are per-URL truths that must not poison the host.
function record(host, state) {
  if (state === 'unknown') return state;
  if (isFileLevelHost(host)) return state;
  const now = Date.now();
  const circ = circuits.get(host) || { deaths: 0, lastAt: 0, openUntil: 0 };
  if (state === 'dead') {
    circ.deaths = (now - circ.lastAt < CIRCUIT_WINDOW_MS) ? circ.deaths + 1 : 1;
    circ.lastAt = now;
    if (circ.deaths >= CIRCUIT_DEATHS) circ.openUntil = now + CIRCUIT_OPEN_MS;
  } else {
    circ.deaths = 0;
    circ.openUntil = 0;
  }
  if (circuits.size > 512) {
    // r19 audit fix: oldest-evict instead of whole-map clear() — a wipe
    // re-probed every gated card simultaneously through the 6-slot probe
    // queue (thundering herd class).
    while (circuits.size > 512) circuits.delete(circuits.keys().next().value);
  }
  circuits.set(host, circ);
  return state;
}
// Awaitable snapshot of in-flight probes — the resolver gives kicked probes
// a short settle window on cache-hit requests (all sources resolve instantly
// there, so same-tick probes would never land before the build loop).
function pendingCount() { return inFlight.size; }
function pendingSettled() { return Promise.allSettled([...inFlight.values()]); }

// Task 256r2: bounded wait for FILE-LEVEL probe verdicts (R2 presigned keys,
// pixeldrain files) on the exact URLs the ship loop is about to consult.
// WHY: the existing settle window only runs on allSettled rounds and the
// hdhub-family sources settle LATE (~28-31s of a ~30-33s round) — their R2
// probes kicked seconds before the ship, the consult read 'unknown' and the
// dead keys shipped on the FIRST (minting) round — the round Stremio caches
// for hours (user img_5130/5131: 404 NoSuchKey cards on prod 1.9.1). These
// probes are cheap single ranged GETs (≤4s timeout, usually <1s for an R2
// 404 XML), so waiting for them inside the request converts the fail-open
// into a real verdict at ~zero latency cost. Kicks here are no-ops for
// URLs already cached/in-flight, so warm rounds pay nothing.
async function ensureVerdicts(urls, maxWaitMs) {
  const cap = Math.max(0, Math.min(Number(maxWaitMs) || 0, 4000));
  const targets = [];
  for (const u of (urls || [])) {
    const href = String(u || '');
    if (!href) continue;
    const host = gateHostOf(href);
    if (!host || !isFileLevelHost(host)) continue;
    if (verdict(href) !== 'unknown') continue; // fresh cached verdict — nothing to await
    kick(href); // no-op when already in flight / cached
    targets.push(href);
  }
  if (!targets.length || cap < 200) return;
  const t0 = Date.now();
  while (Date.now() - t0 < cap) {
    let pending = 0;
    for (const u of targets) if (inFlight.has(u)) pending++;
    if (pending === 0) break;
    await new Promise(r => setTimeout(r, 120));
  }
}

// Fire-and-forget probe. Safe to call repeatedly: fresh verdicts short-
// circuit, concurrent probes for the same URL coalesce.
function kick(url) {
  // Task 256r2: alias-aware fresh-verdict short-circuit (covers re-minted
  // file-level URLs whose object alias already carries a fresh verdict).
  if (verdict(url) !== 'unknown') return;
  // Circuit open → synchronous dead verdict, no probe at all (late-resolving
  // sources get dropped in the SAME request that opens the circuit).
  const circ = circuits.get(gateHostOf(url));
  if (circ && circ.openUntil > Date.now()) {
    if (verdicts.size > 2048) {
      // r19 audit fix: oldest-evict (see circuits note) — clear() invalidated
      // every cached verdict at once and re-probed the world.
      while (verdicts.size > 2048) verdicts.delete(verdicts.keys().next().value);
    }
    verdicts.set(url, { state: 'dead', at: Date.now() });
    return;
  }
  if (inFlight.has(url)) return;
  const p = probe(url)
    .then(state => {
      inFlight.delete(url);
      if (state === 'unknown') return; // no verdict — leave uncached, retry next kick
      if (verdicts.size > 2048) {
      // r19 audit fix: oldest-evict (see circuits note) — clear() invalidated
      // every cached verdict at once and re-probed the world.
      while (verdicts.size > 2048) verdicts.delete(verdicts.keys().next().value);
    }
      verdicts.set(url, { state, at: Date.now() });
      // Task 256r2: file-level verdicts also cache under the object alias
      // (origin + pathname) so re-minted URLs of the same object — the
      // hdhub backend rotates SigV4 params per API call — consult instantly.
      const fHost = gateHostOf(url);
      if (fHost && isFileLevelHost(fHost)) {
        const alias = fileAliasKey(url);
        if (alias) verdicts.set(alias, { state, at: Date.now() });
      }
    })
    .catch(() => { inFlight.delete(url); });
  inFlight.set(url, p);
}

// Sync consult for the card-build loop: 'alive' | 'dead' | 'unknown'
// Task 256r2: FILE-LEVEL hosts consult through an ALIAS key (origin +
// pathname — the object's identity). The hdhub backend re-mints its R2
// presigns (X-Amz-Date/Signature rotate per API call) for the SAME object
// key — a verdict cached under mint A's full href never matched mint B,
// so re-minted dead keys re-probed (or worse, shipped 'unknown' during the
// re-probe) on every fresh mint. Alias hits make any re-mint of a probed
// key an instant verdict. Live objects re-check on the alias TTL like
// before (5min dead / 10min alive).
function fileAliasKey(href) {
  try { const u = new URL(href); return u.origin + u.pathname; } catch { return null; }
}
function verdict(url) {
  // Task 285 r16 P0 FIX (measured live: every /stream died honest-empty since
  // the r14 TTL change): `host` used to be declared inside the `if (!v)`
  // block below, but the r14 file-level TTL line reads it AFTER that block —
  // on every verdict CACHE HIT (the normal path once a probe has landed) the
  // consult threw "ReferenceError: host is not defined", the whole resolve
  // aborted, and /stream answered {streams:[]} while cards were mid-flight.
  // Hoisted to function scope; gateHostOf's cost was already paid on every
  // miss before, hits now pay it too (one URL parse per consult).
  const host = gateHostOf(url);
  let v = verdicts.get(url);
  if (!v) {
    if (host && isFileLevelHost(host)) {
      const alias = fileAliasKey(url);
      if (alias) v = verdicts.get(alias);
    }
  }
  if (!v) return 'unknown';
  // Task 285 r14: file-level alive verdicts re-probe twice as often (see the
  // VERDICT_TTL_ALIVE_FILE_MS note — the pixeldrain captcha-flip class).
  const fileLevel = host && isFileLevelHost(host);
  const ttl = v.state === 'alive'
    ? (fileLevel ? VERDICT_TTL_ALIVE_FILE_MS : VERDICT_TTL_ALIVE_MS)
    : VERDICT_TTL_DEAD_MS;
  if (Date.now() - v.at >= ttl) return 'unknown';
  return v.state;
}

// Awaitable boolean for scrapers that pick between mirror candidates:
// true only when the pixeldrain file is a definitively playable VIDEO.
function pdVideoOk(pixeldrainUrl) {
  return probe(pixeldrainUrl).then(s => s === 'alive');
}

module.exports = { isGatedHost, isSourceGatedHost, gateHostOf, isFileLevelHost, kick, verdict, probe, probeVeevCdn, pdVideoOk, pendingCount, pendingSettled, ensureVerdicts };
