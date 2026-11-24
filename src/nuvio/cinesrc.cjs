// src/nuvio/cinesrc.cjs — cinesrc.st sealed-challenge transport (Task 619).
//
// Owner order: "Do the vidrock and cinesrc seal-port … Only add if it works …
// don't guess, verify in production as a user." Measured end-to-end from the
// sandbox AND from Render's egress (/debug/rawfetch 200 on the embed page —
// no Cloudflare challenge on cinesrc.st, unlike vidrock.net whose /api is the
// documented unautomatable managed-challenge class and therefore NOT ported).
//
// The full chain, decoded from the site's own client (main chunk + ac client
// + donut.js + pow worker), replayed in Node and verified to the ticket:
//   1. L   = b64url(JSON.stringify([type, tmdbId, season|null, episode|null]))
//   2. POST /api/c/bootstrap {x-cs-q: L} → {r, p}   (r ≤512, p ≤1024 chars)
//   3. The ac client (assets.client) gc() runs the stage-1 attestation:
//      GET /api/c/pk (RSA-2048 public key) + GET /api/c/issue (workload
//      {b,w,t,n,s} carried via x-cs-r/x-cs-q/x-cs-p headers), fingerprints a
//      browser-shaped vector, solves the stage-1 workload, RSA-OAEP+AES-GCM
//      seals it → e-blob ("s1v4~…").
//   4. donut.js (window.__ss2_challenge) gc() runs the profile handshake
//      worker then fans the issued pack out to N inline workers — a parallel
//      SHA-256 suffix search (salt+hex(nonce) === target, difficulty 52 →
//      13-hex-char suffixes, batch 256 per slice) → t-blob ("c2~…").
//   5. challenge = e + "::c2::" + t + "::c3::" + r  →  POST /api/q0sbvslkjwk6
//      {id, type, [season, episode], challenge, provider} → sealed ticket
//      "r3.…" (single-use per provider — measured; the client itself retries
//      invalid_challenge with a fresh round).
//   6. The ac client's dr() decrypts the ticket → {url:[{source:"HLS",
//      url: master.m3u8}], name, error}.
//   7. The master CDN (e.g. nebula.bright67.online) measured OPEN: master,
//      child playlists and fMP4 segments all 200 bare (no Referer gate);
//      child/segment names cloak as .jpg/.png with image/* content-types —
//      content parses as HLS/fMP4 (the vivarium cloak class) and the embed's
//      own hls.js plays the raw CDN. Cards therefore raw-ship the master
//      (the Task-617 anipm law: raw-ship when the CDN is open and ungated).
//
// NO HARDCODED BUILDS: the ac/donut/worker/wasm asset paths, the Next server
// action id for getProviderList and the stream-POST path are all scraped from
// the live main chunk at discovery time (cached, single-flight); only the
// envelope constants (header names, "::c2::"/"::c3::" joiners, endpoint stems)
// are protocol constants — the same class as gotaku's seal keys and vidly's
// endpoints. The provider roster comes from the live getProviderList action
// (18 providers measured, rank-ordered); its top lanes are solved per round.

'use strict';

const vm = require('vm');
const fs = require('fs');
const crypto = require('crypto');
const { TextEncoder, TextDecoder } = require('util');
// the Task-252 egress law: every outbound dial entry-gates scheme+host and
// DNS-re-checks at fetch time (cinesrc.cjs was the one Task-619 backlog leak)
const { isPublicHttpUrl, assertPublicDns, assertPublicResponseUrl } = require('../utils/egress-guard.cjs');

const BASE = 'https://cinesrc.st';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Lane budget: how many top-ranked providers get a full challenge round per
// resolve. Env-tunable (never a user-facing option), measured: one round ≈ 2s.
const LANES = envInt('CINESRC_LANES', 2);
const ATTEMPT_TIMEOUT_MS = envInt('CINESRC_ATTEMPT_TIMEOUT_MS', 15000);
const DISCOVERY_TTL = 30 * 60 * 1000;
const ROSTER_TTL = 30 * 60 * 1000;
const LANE_TTL = 90 * 60 * 1000; // master URLs measured stable across sessions
const MASTER_VALIDATE_TIMEOUT_MS = 12000;
// Round lifecycle guards (the production-OOM law): measured 502 + silent
// reboot on Render when ≥2 challenge environments overlapped on the 512MB
// container — a solve cycle peaks ≈180MB locally, idle rss ≈250MB, and the
// HANDLE_GUARD race only stops WAITING, never SOLVING, so abandoned rounds
// used to run forever. One environment at a time + a hard per-round deadline
// + an RSS guard bound the leak while keeping the convergence law (a round
// may still complete in the background — the cache fills on completion).
const ROUND_KILL_MS = envInt('CINESRC_ROUND_KILL_MS', 240000); // Render rounds measured >30s on 0.1 CPU; 240s leaves completion room
const MAX_ACTIVE_ROUNDS = envInt('CINESRC_MAX_ACTIVE_ROUNDS', 1); // fail-fast: extra requests skip honestly, the cache serves them later
const RSS_GUARD_MB = envInt('CINESRC_RSS_GUARD_MB', 400); // 0 disables; skip STARTING rounds above this RSS

function envInt(v, dflt) {
  const n = parseInt(process.env[v], 10);
  return Number.isFinite(n) && n > 0 ? n : dflt;
}

function log(...a) { console.log('[cinesrc]', ...a); }
function logErr(...a) { console.error('[cinesrc]', ...a); }
// resolve + policy-check one outbound dial (Task 252): http(s) public host,
// DNS must not resolve private, response final URL re-checked by the caller
async function egressGate(raw) {
  const u = new URL(String(raw), BASE);
  if (!isPublicHttpUrl(u)) throw new Error(`egress-guard: non-public dial ${u.hostname}`);
  await assertPublicDns(u.hostname);
  return u;
}
const DEBUG = process.env.CINESRC_DEBUG === '1';
function dbg(...a) { if (DEBUG) console.log('[cinesrc:dbg]', ...a); }

// ── round lifecycle machinery ────────────────────────────────────────────────
let activeRounds = 0;
function acquireRoundSlot() {
  if (MAX_ACTIVE_ROUNDS > 0 && activeRounds >= MAX_ACTIVE_ROUNDS) return false;
  activeRounds++;
  return true;
}
function releaseRoundSlot() { activeRounds = Math.max(0, activeRounds - 1); }
function releaseRoundSlotOnce(rt) {
  if (!rt || rt.slotReleased) return;
  rt.slotReleased = true;
  releaseRoundSlot();
}
function rssGuardTripped(where, limitMb) {
  const limit = typeof limitMb === 'number' ? limitMb : RSS_GUARD_MB;
  const mb = Math.round(process.memoryUsage().rss / 1048576);
  if (limit > 0 && mb > limit) {
    log(`${where}: rss guard ${mb}MB > ${limit}MB — skipping round (leak-law posture)`);
    return true;
  }
  return false;
}
// per-round timer tracker: every timer the vm/inline workers schedule is
// recorded, so teardown can kill recurring keepalives/intervals an abandoned
// round would otherwise leak (host timers were handed to the sandbox verbatim
// before — the leak-law hole).
function makeRoundTimers() {
  const timers = new Set();
  return {
    timers,
    setTimeout: (fn, ms, ...a) => { const id = setTimeout((...aa) => { timers.delete(id); fn(...aa); }, ms, ...a); timers.add(id); return id; },
    clearTimeout: (id) => { clearTimeout(id); timers.delete(id); },
    setInterval: (fn, ms, ...a) => { const id = setInterval((...aa) => { try { fn(...aa); } catch { /* sandbox */ } }, ms, ...a); timers.add(id); return id; },
    clearInterval: (id) => { clearInterval(id); timers.delete(id); },
  };
}
// idempotent hard teardown of one challenge environment: abort every bounded
// fetch through the round's signal, kill tracked timers, terminate the thread
// worker, unlink the shim file. Callable from solveRound's finally AND the
// deadline watcher (whichever fires first wins, the other no-ops).
function teardownRound(rt) {
  if (!rt || rt.done) return;
  rt.done = true;
  try { rt.ac.abort(); } catch { /* already aborted */ }
  for (const id of rt.timers) { try { clearTimeout(id); } catch { /* sandbox */ } try { clearInterval(id); } catch { /* sandbox */ } }
  rt.timers.clear();
  for (const w of rt.spawned.splice(0)) { try { w.terminate(); } catch { /* already gone */ } }
  for (const p of rt.shims.splice(0)) { try { fs.unlinkSync(p); } catch { /* already gone */ } }
}
// merge fetch signals without AbortSignal.any when only one is present
// (AbortSignal.any is Node ≥20.3 — .node-version pins 20, engines ≥20.19)
function combineSignals(list) {
  const sigs = list.filter(Boolean);
  if (!sigs.length) return undefined;
  if (sigs.length === 1) return sigs[0];
  return AbortSignal.any(sigs);
}

async function fetchBounded(url, opts = {}, timeoutMs = 12000, maxBytes = 3 * 1024 * 1024) {
  const u = await egressGate(url);
  const res = await fetch(u.href, {
    ...opts,
    headers: {
      'user-agent': UA,
      'referer': `${BASE}/`,
      'origin': BASE,
      ...(opts.headers || {}),
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  assertPublicResponseUrl(res);
  // bounded read — never buffer an unbounded upstream body (the Task-394 law).
  // Task 621 audit (run-16, M2): arrayBuffer()-THEN-throw only capped AFTER
  // full accumulation — a fast hostile upstream could OOM before the check.
  // Counting read: destroy the stream the moment the cap is crossed.
  const buf = await new Promise((resolve, reject) => {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    const pump = () => reader.read().then(({ done, value }) => {
      if (done) return resolve(Buffer.concat(chunks));
      total += value.byteLength;
      if (total > maxBytes) {
        try { reader.cancel(); } catch { /* already gone */ }
        return reject(new Error(`body too large (> ${maxBytes} streaming)`));
      }
      chunks.push(Buffer.from(value));
      return pump();
    }).catch(reject);
    pump();
  });
  return { status: res.status, headers: res.headers, buf };
}

// ── asset discovery (live chunks → ac/donut/worker/wasm + action id) ────────
let discovery = null;          // {clientSrc, donutSrc, workerSrc, wasmB64, wasmPath, streamPath, actionId, donutPath, at}
let discoveryInflight = null;
let roster = null, rosterAt = 0, rosterInflight = null;
const laneCache = new Map();   // `${type}:${tmdb}:${s}:${e}:${prov}` → {master, name, height, at}
const laneInflight = new Map();

function b64url(s) {
  return Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

// scan one main-app chunk: capture the getProviderList action id + the stream
// POST path (they live in OTHER chunks than the config chunk), and return the
// challenge asset config when this chunk carries it.
function scanChunk(src, found) {
  if (!found.actionId) {
    // measured shape: d2=(0,d1.createServerReference)("<hex40>",…,"getProviderList")
    // — the \)? covers both the direct and the (0,fn) call forms
    const a = src.match(/createServerReference\)?\("([0-9a-f]{16,64})"[^)]{0,200}"getProviderList"\)/);
    if (a) found.actionId = a[1];
  }
  if (!found.streamPath) {
    const sp = src.match(/fetch\("\/api\/([a-z0-9]+)",\{method:"POST",headers:\{"Content-Type":"application\/json"\}/);
    if (sp) found.streamPath = sp[1];
  }
  if (!src.includes('assets:{client:') || !src.includes('algorithm:')) return null;
  const client = src.match(/client:"([^"]+)"/);
  const worker = src.match(/worker:"([^"]+)"/);
  const wasm = src.match(/wasm:"([^"]+)"/);
  const donut = src.match(/="([^"]*donut[^"]*)"/) || src.match(/"([^"]*donut[^"]*)"/);
  if (!client || !worker || !wasm) throw new Error('config chunk missing asset fields');
  return {
    clientPath: client[1], workerPath: worker[1], wasmPath: wasm[1],
    donutPath: donut ? donut[1] : '/donut.js',
  };
}

// parse the Next server-action response (RSC stream shape: `1:[...]`) into the
// rank-ordered provider roster
function parseRosterText(text) {
  const m = text.match(/^1:(\[\{.*\])$/m) || text.match(/1:(\[\{"id".*\])/);
  if (!m) throw new Error('provider roster not parseable');
  const list = JSON.parse(m[1]);
  if (!Array.isArray(list) || !list.length) throw new Error('provider roster empty');
  list.sort((a, b) => (b.rank || 0) - (a.rank || 0));
  return list;
}

async function discoverAssets(tmdbId) {
  if (discovery && Date.now() - discovery.at < DISCOVERY_TTL) return discovery;
  if (discoveryInflight) return discoveryInflight;
  discoveryInflight = (async () => {
    const page = await fetchBounded(`${BASE}/embed/movie/${tmdbId}`, {}, 12000, 512 * 1024);
    if (page.status !== 200) throw new Error(`embed page ${page.status}`);
    const html = page.buf.toString('utf8');
    const chunks = [...new Set(html.match(/\/_next\/static\/chunks\/[0-9a-z._-]+\.js/g) || [])];
    if (!chunks.length) throw new Error('no chunks found on embed page');
    let cfg = null;
    const found = { actionId: null, streamPath: null };
    const results = await Promise.allSettled(chunks.map(async (c) => {
      const r = await fetchBounded(`${BASE}${c}`, {}, 12000, 1600 * 1024);
      if (r.status !== 200) throw new Error(`chunk ${c} ${r.status}`);
      return scanChunk(r.buf.toString('utf8'), found);
    }));
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value) { cfg = r.value; break; }
    }
    if (!cfg) throw new Error('challenge config chunk not found in any chunk');

    const [clientR, donutR, workerR, wasmR] = await Promise.all([
      fetchBounded(`${BASE}${cfg.clientPath}`, {}, 15000, 1.2 * 1024 * 1024),
      fetchBounded(`${BASE}${cfg.donutPath}`, {}, 15000, 256 * 1024),
      fetchBounded(`${BASE}${cfg.workerPath}`, {}, 15000, 256 * 1024),
      fetchBounded(`${BASE}${cfg.wasmPath}`, {}, 15000, 256 * 1024),
    ]);
    if (clientR.status !== 200 || donutR.status !== 200 || workerR.status !== 200 || wasmR.status !== 200) {
      throw new Error(`asset fetch failed (${clientR.status}/${donutR.status}/${workerR.status}/${wasmR.status})`);
    }
    discovery = {
      clientSrc: clientR.buf.toString('utf8'),
      donutSrc: donutR.buf.toString('utf8'),
      workerSrc: workerR.buf.toString('utf8'),
      wasmB64: wasmR.buf.toString('base64'),
      wasmPath: cfg.wasmPath,
      streamPath: found.streamPath || 'q0sbvslkjwk6',
      actionId: found.actionId,
      at: Date.now(),
    };
    log(`assets discovered: client ${discovery.clientSrc.length}B donut ${discovery.donutSrc.length}B worker ${discovery.workerSrc.length}B stream /api/${discovery.streamPath} action ${discovery.actionId ? 'yes' : 'no'}`);
    return discovery;
  })().finally(() => { discoveryInflight = null; });
  return discoveryInflight;
}

// ── provider roster via the Next server action (live, rank-ordered) ─────────
async function getProviders(tmdbId) {
  const d = await discoverAssets(tmdbId);
  if (roster && Date.now() - rosterAt < ROSTER_TTL) return roster;
  if (rosterInflight) return rosterInflight;
  rosterInflight = (async () => {
    if (!d.actionId) throw new Error('no getProviderList action id discovered');
    const r = await fetchBounded(`${BASE}/embed/movie/${tmdbId}`, {
      method: 'POST',
      headers: { 'next-action': d.actionId, 'content-type': 'text/plain;charset=UTF-8' },
      body: '[]',
    }, 12000, 256 * 1024);
    if (r.status !== 200) throw new Error(`provider action ${r.status}`);
    const list = parseRosterText(r.buf.toString('utf8'));
    roster = list;
    rosterAt = Date.now();
    log(`roster: ${list.length} providers, top ${list.slice(0, 3).map((p) => p.id).join(',')}`);
    return list;
  })().finally(() => { rosterInflight = null; });
  return rosterInflight;
}

// ── workers: hybrid (Task 619, measured) ──────────────────────────────────
// donut.js spawns TWO worker kinds per round:
//   1. the pow-worker file (obfuscated profile handshake over wasm) — this one
//      only behaves under a REAL worker realm: measured live, the same source
//      returns [id,null] when run inline but a real profile answer under
//      worker_threads. One short-lived thread per round, terminated after.
//   2. the pack blob workers (plain SHA-256 suffix search) — these run INLINE
//      (no threads at all — Render 0.1 CPU law): their handlers are async
//      closures over the same shims and produce byte-identical solutions.
const os = require('os');
const path = require('path');
const { Worker: NodeWorker } = require('worker_threads');
let threadSeq = 0;
function makeThreadWorkerClass(env) {
  const { wasmB64, wasmPath, workerSrc, shims } = env;
  const preamble = `
const { parentPort } = require('worker_threads');
globalThis.self = globalThis;
const __listeners = {};
globalThis.addEventListener = (t, f) => { (__listeners[t] ||= []).push(f); };
globalThis.removeEventListener = (t, f) => { const a = __listeners[t]; if (a) { const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); } };
globalThis.postMessage = (m) => parentPort.postMessage(m);
Object.defineProperty(globalThis, 'onmessage', {
  set(f) { (__listeners.message ||= []).push(f); },
  get() { return (__listeners.message || [])[0]; },
});
parentPort.on('message', (m) => { for (const f of (__listeners.message || [])) f({ data: m }); });
const __ASSETS = { ${JSON.stringify(env.wasmPath)}: Buffer.from(${JSON.stringify(env.wasmB64)}, 'base64') };
const __realFetch = globalThis.fetch;
// Task 621 security audit (run-16, critical cinesrc-worker-unguarded-dial): the
// thread-worker preamble used to pass EVERY non-wasm dial straight to the real
// fetch — no egress policy, no DNS guard, no timeout — the one rung in this
// file the leak law never covered (its own header proclaims "egress-guard
// integration on every dial"). The shim runs in a REAL worker thread, so the
// canonical guard module is requirable by absolute path: same isPublicHttpUrl +
// assertPublicDns law as the parent rungs, plus a per-dial 12s timeout merged
// with the caller's own signal (a hung worker socket can otherwise pin past
// the round deadline; teardown terminate() stays the backstop).
const { isPublicHttpUrl: __gIsPublic, assertPublicDns: __gAssertDns } = require(${JSON.stringify(path.resolve(__dirname, '../utils/egress-guard.cjs'))});
globalThis.fetch = (input, init) => {
  let url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
  let u = new URL(url, ${JSON.stringify(BASE)});
  if (__ASSETS[u.pathname]) return Promise.resolve(new Response(__ASSETS[u.pathname], { headers: { 'content-type': 'application/wasm' } }));
  if (!__gIsPublic(u)) return Promise.reject(new Error(\`egress-guard: non-public dial \${u.hostname}\`));
  const dialSignal = (init && init.signal)
    ? (AbortSignal.any ? AbortSignal.any([init.signal, AbortSignal.timeout(12000)]) : init.signal)
    : AbortSignal.timeout(12000);
  return __gAssertDns(u.hostname).then(() => __realFetch(u.href, { ...(init || {}), signal: dialSignal }));
};
process.on('uncaughtException', (e) => { console.error('WORKER-UNCAUGHT', e && (e.stack || e.message)); });
process.on('unhandledRejection', (e) => { console.error('WORKER-REJECTION', e && (e.stack || e.message)); });
`;
  return class ThreadWorker {
    constructor(url) {
      const urlStr = String(url);
      if (urlStr.startsWith('blob:')) throw new Error('thread worker is for the pow-worker file only — blob workers run inline');
      const shimPath = path.join(os.tmpdir(), `cinesrc-pow-shim-${process.pid}-${++threadSeq}.cjs`);
      fs.writeFileSync(shimPath, preamble + workerSrc);
      this._shim = shimPath;
      if (shims) shims.push(shimPath);
      this.worker = new NodeWorker(shimPath, { eval: false });
      this._hostListeners = [];
      this._hostHandler = null;
      this.worker.on('message', (m) => {
        log(`handshake reply: [${JSON.stringify(m)?.slice(0, 80)}]`);
        const hs = [...this._hostListeners];
        if (this._hostHandler) hs.push(this._hostHandler);
        for (const h of hs) { try { h({ data: m }); } catch (e) { logErr('thread worker host handler error:', e?.message || e); } }
      });
      this.worker.on('error', (e) => logErr('thread worker error:', e?.message || e));
      // the shim file is only needed until the thread has opened it — the
      // 'exit' event is the only ordering-safe cleanup point (an immediate
      // unlink could race the thread's startup read; a terminate-time unlink
      // raced the last successful round in the Task-619b driver run)
      this.worker.on('exit', () => {
        if (this._shim) { try { fs.unlinkSync(this._shim); } catch { /* already gone */ } this._shim = null; }
      });
    }
    set onmessage(f) { this._hostHandler = f; }
    get onmessage() { return this._hostHandler; }
    addEventListener(t, f) { if (t === 'message') this._hostListeners.push(f); }
    postMessage(m) { this.worker.postMessage(m); }
    terminate() {
      try { this.worker.terminate(); } catch { /* already gone */ }
      if (this._shim) { try { fs.unlinkSync(this._shim); } catch { /* already gone */ } }
      return Promise.resolve();
    }
  };
}

function makeInlineWorkerClass(env) {
  const { wasmB64, wasmPath, registry, timers, acSignal } = env;
  const workerFetch = async (input, init) => {
    let url = typeof input === 'string' || input instanceof URL ? String(input) : (input && input.url) || String(input);
    let p = url;
    try { p = new URL(url, BASE).pathname; } catch { /* keep raw */ }
    if (p.endsWith('.wasm')) {
      return Promise.resolve(new Response(Buffer.from(wasmB64, 'base64'), { headers: { 'content-type': 'application/wasm' } }));
    }
    const abs = new URL(url, BASE).href;
    const u = await egressGate(abs);
    return fetch(u.href, {
      ...init,
      headers: { 'user-agent': UA, ...(init && init.headers) },
      signal: combineSignals([init && init.signal, AbortSignal.timeout(12000), acSignal]),
    });
  };
  return class InlineWorker {
    constructor(url) {
      const urlStr = String(url);
      if (!urlStr.startsWith('blob:')) throw new Error('inline worker is for blob sources only — the pow-worker file runs threaded');
      const blob = registry && registry.get(urlStr);
      const sourceText = blob && blob.__srcText;
      if (!sourceText) throw new Error(`inline worker cannot resolve ${urlStr.slice(0, 40)} — blob registry miss`);
      this.listeners = [];
      this._hostListeners = [];
      this._workerListeners = [];
      const selfObj = {
        crypto,
        TextEncoder,
        TextDecoder,
        location: { href: BASE, origin: BASE, protocol: 'https:' },
        navigator: { hardwareConcurrency: 4, userAgent: UA },
        performance,
        setTimeout: timers ? timers.setTimeout : setTimeout,
        clearTimeout: timers ? timers.clearTimeout : clearTimeout,
        btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
        atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
        Blob,
        URL,
        URLSearchParams,
        console: DEBUG ? { error: (...a) => logErr('worker:', ...a), log: () => {}, warn: () => {} } : { error() {}, log() {}, warn() {} },
        postMessage: (m) => { this._deliver(m); },
        addEventListener: (t, f) => { if (t === 'message') this._workerListeners.push(f); },
        removeEventListener: (t, f) => { const i = this._workerListeners.indexOf(f); if (i >= 0) this._workerListeners.splice(i, 1); },
        importScripts: () => { throw new Error('importScripts unavailable inline'); },
        fetch: workerFetch,
        __wasmPath: wasmPath,
      };
      // one-shot wasm serving for importScripts-like flows is handled by
      // workerFetch; the wasm itself is only needed by the profile handshake.
      this.selfObj = selfObj;
      // Task 621 security audit (run-16, critical inline-worker-realm-escapes):
      // the evaluated blob-worker body ran in the HOST realm's global scope, so
      // bare `process`, `require`, `Buffer`, `globalThis`, `global` were all
      // reachable from upstream-controlled source (the ac/donut run correctly
      // uses vm.createContext; this rung did not). FULL vm re-homing would
      // re-introduce the measured Node-20 cross-realm subtle marshaling bug
      // (the reason inline was chosen in 619b), so the minimal equivalent:
      // shadow every host global with BROWSER-WORKER-CONSISTENT values —
      // upstream worker code is browser code (blob: workers), which never had
      // process/require/Buffer and whose globalThis WAS the worker self. The
      // computation surface (self.crypto, postMessage, fetch, TextEncoder…)
      // is unchanged → byte-identical solutions (task619_cinesrc_unit pins).
      const fn = new Function('self', 'postMessage', 'crypto', 'TextEncoder', 'TextDecoder', 'fetch', 'importScripts', 'location', 'performance', 'navigator',
        'process', 'require', 'Buffer', 'globalThis', 'global', 'module', 'exports', '__dirname', '__filename',
        '"use strict";\n' + sourceText + '\n//# sourceURL=cinesrc-worker');
      fn(selfObj, selfObj.postMessage, crypto, TextEncoder, TextDecoder, workerFetch, selfObj.importScripts, selfObj.location, performance, selfObj.navigator,
        undefined, undefined, undefined, selfObj, undefined, undefined, undefined, undefined, undefined);
    }
    _deliver(m) {
      if (DEBUG) dbg('worker → host:', typeof m, JSON.stringify(m)?.slice(0, 120));
      else if (m && typeof m === 'object' && 'solution' in m) log(`pack worker reply: ${JSON.stringify(m)?.slice(0, 60)}`);
      const hs = [...this._hostListeners];
      if (this._hostHandler) hs.push(this._hostHandler);
      for (const h of hs) { try { h({ data: m }); } catch (e) { logErr('inline worker host handler error:', e?.message || e); } }
    }
    set onmessage(f) { this._hostHandler = f; }
    get onmessage() { return this._hostHandler; }
    addEventListener(t, f) { if (t === 'message') this._hostListeners.push(f); }
    postMessage(m) {
      dbg('host → worker:', Array.isArray(m) ? `len ${m.length} [0]=${JSON.stringify(m[0])?.slice(0, 40)} [1]=${JSON.stringify(m[1])?.slice(0, 40)} [2]=${JSON.stringify(m[2])?.slice(0, 40)}` : JSON.stringify(m)?.slice(0, 120));
      const hs = [...this._workerListeners];
      const h = this.selfObj.onmessage;
      if (h) hs.push(h);
      for (const fn of hs) {
        try { const r = fn({ data: m }); if (r && typeof r.catch === 'function') r.catch((e) => logErr('inline worker handler error:', e?.message || e)); }
        catch (e) { logErr('inline worker handler error:', e?.message || e); }
      }
    }
    terminate() { /* inline — nothing to tear down */ }
  };
}

// ── the sandbox: run ac + donut + the challenge in an isolated vm context ───
async function solveRound(d, provId, { tmdb, type, season, episode }, rt) {
  if (!rt || !rt.ac || !rt.spawned) throw new Error('solveRound requires a round-env (rt) — the leak-law lifecycle');
  const blobRegistry = new Map();
  let blobSeq = 0;
  const SandboxBlob = class extends Blob {
    constructor(parts, opts) {
      super(parts, opts);
      try { this.__srcText = (parts || []).map((p) => (typeof p === 'string' ? p : '')).join(''); } catch { /* ignore */ }
    }
  };
  const InlineWorker = makeInlineWorkerClass({ wasmB64: d.wasmB64, wasmPath: d.wasmPath, registry: blobRegistry, timers: rt, acSignal: rt.ac.signal });
  const ThreadWorker = makeThreadWorkerClass({ wasmB64: d.wasmB64, wasmPath: d.wasmPath, workerSrc: d.workerSrc, shims: rt.shims });
  const spawned = rt.spawned;
  const WorkerClass = class {
    constructor(url) {
      // blob: URLs are donut's inline-compiled pack workers (sha256 search) —
      // they run inline; the pow-worker file needs a real worker realm
      // (measured: the handshake only answers under worker_threads).
      const w = String(url).startsWith('blob:') ? new InlineWorker(url) : new ThreadWorker(url);
      spawned.push(w);
      return w;
    }
  };
  const SandboxURL = class extends URL {
    static createObjectURL(blob) {
      const id = `blob:cinesrc-shim:${++blobSeq}`;
      blobRegistry.set(id, blob);
      return id;
    }
    static revokeObjectURL() { /* inline workers hold no registry refs that matter */ }
  };

  const headersFor = (path) => {
    const h = new Headers();
    h.set('user-agent', UA);
    h.set('referer', `${BASE}/`);
    h.set('origin', BASE);
    if (jar.size) h.set('cookie', [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; '));
    if (path === '/api/c/issue') { h.set('x-cs-r', D); h.set('x-cs-q', L); h.set('x-cs-p', H); }
    if (path === '/api/c/stage2/issue') { h.set('x-cs-r', D); h.set('x-cs-q', L); }
    return h;
  };

  const jar = new Map();
  let D = null, H = null, L = null;
  const sandboxFetch = async (input, init = {}) => {
    const url = typeof input === 'string' || input instanceof URL ? String(input) : (input && input.url);
    const u = await egressGate(url);
    const headers = init.headers instanceof Headers ? init.headers : new Headers(init.headers || {});
    for (const [k, v] of headersFor(u.pathname).entries()) if (!headers.has(k)) headers.set(k, v);
    const res = await fetch(u.href, { ...init, headers, signal: combineSignals([init && init.signal, AbortSignal.timeout(ATTEMPT_TIMEOUT_MS), rt.ac.signal]) });
    assertPublicResponseUrl(res);
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of sc) {
      const i = c.indexOf('=');
      const pair = c.split(';')[0];
      const j = pair.indexOf('=');
      if (j > 0) jar.set(pair.slice(0, j).trim(), pair.slice(j + 1).trim());
    }
    return res;
  };

  const evListeners = {};
  const sandbox = {
    fetch: sandboxFetch,
    crypto: marshalCrypto(crypto.webcrypto || crypto),
    TextEncoder, TextDecoder,
    btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
    atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
    Headers, Response, Request, AbortController, URLSearchParams,
    Blob: SandboxBlob,
    URL: SandboxURL,
    setTimeout: rt.setTimeout, clearTimeout: rt.clearTimeout, setInterval: rt.setInterval, clearInterval: rt.clearInterval,
    performance,
    console: { log() {}, error() {}, warn() {}, info() {}, debug() {}, trace() {} },
    CustomEvent: class { constructor(type, opts = {}) { this.type = type; this.detail = opts.detail; } },
    addEventListener: (t, f) => { (evListeners[t] ||= []).push(f); },
    removeEventListener: (t, f) => { const a = evListeners[t]; if (a) { const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); } },
    dispatchEvent: (ev) => { for (const f of (evListeners[ev.type] || [])) { try { f(ev); } catch { /* sandbox */ } } return true; },
    Worker: WorkerClass,
    document: {
      currentScript: null,
      createElement: (tag) => {
        const t = String(tag).toLowerCase();
        if (t === 'canvas') return makeCanvas();
        return { style: {}, setAttribute() {}, appendChild() {} };
      },
      head: { appendChild() {} },
      querySelector: () => null,
      documentElement: { clientWidth: 1920, clientHeight: 1080 },
      cookie: '',
      visibilityState: 'visible',
      addEventListener() {},
    },
    location: { href: `${BASE}/embed/${type}/${tmdb}`, origin: BASE, pathname: `/embed/${type}/${tmdb}`, search: '', protocol: 'https:', host: 'cinesrc.st', hostname: 'cinesrc.st' },
    navigator: {
      userAgent: UA, language: 'en-US', languages: ['en-US', 'en'], platform: 'Win32',
      hardwareConcurrency: 8, deviceMemory: 8, maxTouchPoints: 0, vendor: 'Google Inc.',
      appVersion: UA.replace('Mozilla/', ''), appName: 'Netscape', appCodeName: 'Mozilla',
      product: 'Gecko', productSub: '20030107', vendorSub: '', cookieEnabled: true, onLine: true, webdriver: false,
      connection: { effectiveType: '4g', rtt: 50, downlink: 10, saveData: false },
      getBattery: () => Promise.resolve({ charging: true, level: 0.9, chargingTime: 0, dischargingTime: 3600 }),
      mimeTypes: { length: 2 }, plugins: { length: 5 },
    },
    screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, colorDepth: 24, pixelDepth: 24, orientation: { type: 'landscape-primary', angle: 0 } },
    devicePixelRatio: 1,
    innerWidth: 1920, innerHeight: 1080, outerWidth: 1920, outerHeight: 1080,
    localStorage: { _m: {}, getItem(k) { return this._m[k] ?? null; }, setItem(k, v) { this._m[k] = String(v); }, removeItem(k) { delete this._m[k]; }, clear() { this._m = {}; }, key(i) { return Object.keys(this._m)[i] ?? null; }, get length() { return Object.keys(this._m).length; } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    history: { length: 1, state: null, pushState() {}, replaceState() {}, back() {}, forward() {}, go() {} },
    Notification: { permission: 'default', requestPermission: () => Promise.resolve('default') },
    OfflineAudioContext: makeAudioStub(),
    webkitAudioContext: makeAudioStub(),
    Intl,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.AudioContext = sandbox.OfflineAudioContext;

  const ctx = vm.createContext(sandbox);
  // the listener MUST be registered before the ac eval — the ac dispatches
  // _cs synchronously at the end of its script, and self-deletes the module
  // ref 80ms later (measured).
  const acCapture = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('ac _cs event never fired')), 8000);
    evListeners._cs = [(ev) => {
      clearTimeout(timer);
      resolve({ name: ev.detail, mod: sandbox[ev.detail] });
    }];
  });
  vm.runInContext(d.clientSrc, ctx, { timeout: 10000, filename: 'cinesrc-ac.js' });
  const acMod = await acCapture;
  if (!acMod || !acMod.mod || typeof acMod.mod.gc !== 'function') throw new Error('ac module capture failed');

  vm.runInContext(d.donutSrc, ctx, { timeout: 10000, filename: 'cinesrc-donut.js' });
  const ss2 = sandbox.__ss2_challenge;
  if (!ss2 || typeof ss2.gc !== 'function') throw new Error('ss2 challenge api missing');
  log(`${provId}: ac+donut evaluated`);

  // bootstrap (fresh jar per round — the browser used credentials:"include")
  L = b64url(JSON.stringify([type, String(tmdb), season ?? null, episode ?? null]));
  const boot = await sandboxFetch(`${BASE}/api/c/bootstrap`, {
    method: 'POST',
    headers: { 'x-cs-q': L },
    cache: 'no-store',
  });
  if (!boot.ok) throw new Error(`bootstrap ${boot.status}`);
  const bootJson = await boot.json();
  D = bootJson.r; H = bootJson.p;
  log(`${provId}: bootstrap ok (r ${D?.length || 0}B p ${H?.length || 0}B)`);
  if (typeof D !== 'string' || !D.length || D.length > 512 || typeof H !== 'string' || !H.length || H.length > 1024) {
    throw new Error('bootstrap token shape rejected (the client c_b0 check)');
  }
  const tb = Date.now();

  const [e, t] = await Promise.all([acMod.mod.gc(), ss2.gc()]);
  log(`${provId}: challenge halves built (+${Date.now() - tb}ms after bootstrap, e ${e.length}B t ${t.length}B)`);
  if (typeof e !== 'string' || !e.length || typeof t !== 'string' || !t.length) throw new Error('challenge halves missing');

  try {
    const challenge = `${e}::c2::${t}::c3::${D}`;
    const body = {
      id: String(tmdb), type,
      ...(type === 'tv' ? { season: season ?? 1, episode: episode ?? 1 } : {}),
      challenge, provider: provId,
    };
    const res = await sandboxFetch(`${BASE}/api/${d.streamPath}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
    const text = await res.text();
    log(`${provId}: stream ticket (+${Date.now() - tb}ms after bootstrap) ${res.status} ${text.length}B`);
    if (!res.ok) throw new Error(`stream request ${res.status}`);
    if (text.startsWith('e')) {
      const err = new Error(text.slice(0, 64));
      err.cinesrcChallengeInvalid = true;
      throw err;
    }
    const decoded = await acMod.mod.dr(text);
    return decoded;
  } finally {
    // every spawned thread worker is short-lived by contract — tear the whole
    // environment down (fetches aborted, tracked timers killed, thread worker
    // terminated, shim unlinked). Idempotent with the solveLane deadline
    // watcher: whichever fires first wins, the other no-ops.
    teardownRound(rt);
  }
}

function makeCanvas() {
  const makeCtx = () => new Proxy({ canvas: null }, {
    get(t, p) {
      if (p === 'canvas') return t.canvas;
      if (!(p in t)) {
        t[p] = (...args) => {
          if (p === 'getImageData') return { data: new Uint8ClampedArray(Math.max(4, (args[2] || 1) * (args[3] || 1) * 4)), width: args[2] || 1, height: args[3] || 1 };
          if (p === 'measureText') return { width: 42 };
          if (p === 'createLinearGradient' || p === 'createRadialGradient' || p === 'createPattern') return { addColorStop() {} };
          return undefined;
        };
      }
      return t[p];
    },
    set(t, p, v) { t[p] = v; return true; },
  });
  const webgl = () => ({
    getParameter: (k) => ({ 7936: 'Mozilla', 7937: 'WebKit', 7938: 'WebGL 2.0 (OpenGL ES 3.0 Chromium)', 37445: 'Google Inc. (NVIDIA)', 37446: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)', 37447: 'Google Inc. (NVIDIA)' }[k] ?? 'Generic'),
    getExtension: (n) => (n === 'WEBGL_debug_renderer_info' ? { UNMASKED_VENDOR_WEBGL: 37445, UNMASKED_RENDERER_WEBGL: 37446 } : {}),
    getSupportedExtensions: () => ['WEBGL_debug_renderer_info'],
    createBuffer() {}, bindBuffer() {}, bufferData() {}, createProgram() {}, linkProgram() {}, useProgram() {},
    getShaderParameter: () => true, getProgramParameter: () => true, compileShader() {}, shaderSource() {},
    createShader() {}, attachShader() {}, getUniformLocation() { return {}; }, getAttribLocation() { return 0; },
    enableVertexAttribArray() {}, vertexAttribPointer() {}, drawArrays() {},
  });
  return {
    width: 300, height: 150, style: {},
    getContext(type) { return String(type).includes('webgl') ? webgl() : makeCtx(); },
    toDataURL() { return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='; },
  };
}

function makeAudioStub() {
  return class {
    constructor(ch, len, sr) { this.length = len || 44100; this.sampleRate = sr || 44100; this.destination = {}; this.currentTime = 0; }
    createOscillator() { return { connect() { return this; }, start() {}, stop() {}, type: 'sine', frequency: { value: 440, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} } }; }
    createDynamicsCompressor() { return { connect() { return this; }, threshold: { value: -24 }, knee: { value: 30 }, ratio: { value: 12 }, attack: { value: 0.003 }, release: { value: 0.25 }, reduction: 0 }; }
    createGain() { return { connect() { return this; }, gain: { value: 1, setValueAtTime() {} } }; }
    startRendering() { return Promise.resolve({ getChannelData: () => new Float32Array(this.length), duration: this.length / this.sampleRate, sampleRate: this.sampleRate, length: this.length, numberOfChannels: 1 }); }
  };
}

// ── cross-realm crypto marshaling (the Render Node-20 law) ─────────────────
// The vm realm's Uint8Arrays fail Node 20's webcrypto argument checks
// ('2nd argument is not instance of ArrayBuffer, Buffer, TypedArray…') —
// measured on production, while the sandbox's Node 24 accepted them. Wrap
// subtle so every typed-array/ArrayBuffer argument is re-homed into the main
// realm before the call (element copy for views, shared-memory view for
// foreign ArrayBuffers), and getRandomValues fills through a same-memory
// main view so the vm's array sees the bytes.
function marshalCrypto(base) {
  const subtle = base.subtle;
  const toMain = (a) => {
    if (a === null || a === undefined || typeof a !== 'object') return a;
    if (ArrayBuffer.isView(a)) {
      try { return new Uint8Array(a); } catch { return a; } // element copy, main realm
    }
    if (typeof a.byteLength === 'number' && typeof a.slice === 'function') {
      try { return new Uint8Array(a); } catch { return a; } // main-realm view over the same memory
    }
    return a;
  };
  const wrappedSubtle = {};
  for (const m of ['digest', 'importKey', 'exportKey', 'generateKey', 'encrypt', 'decrypt', 'sign', 'verify', 'deriveBits', 'deriveKey', 'wrapKey', 'unwrapKey']) {
    if (typeof subtle[m] !== 'function') continue;
    wrappedSubtle[m] = async (...args) => subtle[m](...args.map(toMain));
  }
  return {
    subtle: wrappedSubtle,
    getRandomValues(view) {
      if (view && ArrayBuffer.isView(view)) {
        try {
          const main = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
          base.getRandomValues(main);
          return view;
        } catch { /* fall through to the element-copy path */ }
      }
      const tmp = base.getRandomValues(new Uint8Array(view?.byteLength || 0));
      if (view) for (let i = 0; i < view.length; i++) view[i] = tmp[i];
      return view;
    },
    randomUUID: () => base.randomUUID(),
  };
}

// ── master validation + honest ladder harvest (the kadar law, softened by
// the Task-617c anipm law) ──────────────────────────────────────────────────
// The ticket-issued master is upstream-signed (never scraped garbage), and
// the master CDN is MEASURED Render-egress-hostile: nebula.bright67.online
// stalls rawfetch from Render (14.6s, no bytes) while answering the sandbox
// in ~1s — the Task-574 megua / Task-605 indiacdn class. The PLAYER's own
// IP is never Render's, so the lane raw-ships regardless: a validation
// TIMEOUT only costs the height stamp (honest null), while a DEFINITE
// non-200/garbage answer still drops the lane (the Task-143 blob law).
async function validateMaster(masterUrl) {
  try {
    const r = await fetchBounded(masterUrl, {}, MASTER_VALIDATE_TIMEOUT_MS, 128 * 1024);
    if (r.status !== 200) throw new Error(`master ${r.status}`);
    const text = r.buf.toString('utf8');
    if (!text.includes('#EXTM3U')) throw new Error('master is not an HLS manifest (the Task-143 blob law)');
    let height = null;
    const m = text.match(/RESOLUTION=(\d+)x(\d+)/);
    if (m) height = parseInt(m[2], 10);
    return { height };
  } catch (e) {
    const msg = String(e?.message || e);
    // connection-class failures (timeout abort, ECONNRESET, 'fetch failed',
    // socket hangup) are the same measured Render-egress-hostile class — the
    // player's IP differs; ship the ticket-issued master, height unknown.
    // Only a DEFINITE upstream verdict (403/404, non-HLS body) drops the lane
    // (the Task-143 blob law).
    if (/abort|timeout|fetch failed|network|ECONN|socket|hang/i.test(msg)) {
      log(`master validate stalled/connection-failed (the Render-egress class) — shipping ticket-issued master, height unknown`);
      return { height: null, unvalidated: true };
    }
    throw e;
  }
}

// ── lane solve with single-flight + retry-once (the client's own behavior) ──
// NO per-attempt race that discards work: on Render's 0.1 CPU the challenge
// crypto (stage-1 solve + RSA-2048 + the pack PoW) needs >30s measured — the
// round keeps running in the background, the lane cache fills on completion
// (master URLs are stable per title), and the NEXT request serves the card
// instantly (the addon's convergence posture). The caller's wait is bounded
// by the source's own HANDLE_GUARD, never by this function.
async function solveLane(prov, target) {
  const key = `${target.type}:${target.tmdb}:${target.season ?? ''}:${target.episode ?? ''}:${prov.id}`;
  const cached = laneCache.get(key);
  if (cached && Date.now() - cached.at < LANE_TTL) return cached;
  if (laneInflight.has(key)) return laneInflight.get(key);
  const p = (async () => {
    const t0 = Date.now();
    const d = await discoverAssets(target.tmdb);
    log(`${prov.id}: assets ready (+${Date.now() - t0}ms)`);
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const ta = Date.now();
      let rt = null;
      try {
        if (rssGuardTripped(`${prov.id} attempt ${attempt + 1}`)) throw new Error('rss guard — round skipped');
        if (!acquireRoundSlot()) throw new Error('round budget busy — honest skip (leak-law posture)');
        rt = { ac: new AbortController(), spawned: [], shims: [], slotReleased: false, done: false, ...makeRoundTimers() };
        const roundP = solveRound(d, prov.id, target, rt);
        roundP.catch(() => {}); // the deadline may abandon this promise; its rejection must never be unhandled
        const round = await new Promise((resolve, reject) => {
          const killer = setTimeout(() => {
            teardownRound(rt);
            releaseRoundSlotOnce(rt);
            reject(new Error(`round deadline ${ROUND_KILL_MS}ms — torn down`));
          }, ROUND_KILL_MS);
          Promise.resolve(roundP).then(
            (v) => { clearTimeout(killer); resolve(v); },
            (e) => { clearTimeout(killer); reject(e); },
          );
        });
        log(`${prov.id}: round done (+${Date.now() - ta}ms, total ${Date.now() - t0}ms)`);
        if (!round || typeof round !== 'object') throw new Error('dr returned no object');
        if (round.error || !Array.isArray(round.url) || !round.url.length) {
          // honest upstream verdict (e.g. "no_streams") — not an error, just empty
          log(`${prov.id}: upstream ${round.error || 'no urls'} for ${target.tmdb}`);
          return null;
        }
        const entry = round.url.find((u) => u && u.url && String(u.source || '').toUpperCase().includes('HLS')) || round.url[0];
        if (!entry || !entry.url) return null;
        const v = await validateMaster(entry.url);
        const lane = { master: entry.url, name: round.name || prov.name || prov.id, provider: prov.id, height: v.height, at: Date.now() };
        // Task 621 audit (run-16, M4): the lane cache used to grow FOREVER —
        // TTL checked on read only, no cap, no sweep (every title/episode ever
        // requested lived for the process lifetime). FIFO cap + insert-time
        // TTL sweep, the same doctrine as the roster/discovery singletons.
        while (laneCache.size >= 500) laneCache.delete(laneCache.keys().next().value);
        for (const [k, lv] of laneCache) { if (Date.now() - lv.at > LANE_TTL) laneCache.delete(k); }
        laneCache.set(key, lane);
        return lane;
      } catch (e) {
        lastErr = e;
        log(`${prov.id}: attempt ${attempt + 1} failed (+${Date.now() - ta}ms): ${e?.message || e}`);
        // retry the challenge-invalid class (the client's own behavior) AND
        // the transient network class (0.1-CPU egress flake measured live:
        // one 'fetch failed' between two 687B-ticket rounds) — a fresh round
        // is idempotent; everything else is honest-skip
        const retryable = e.cinesrcChallengeInvalid || /fetch failed|network|ECONN|socket|hang|timeout|abort/i.test(String(e?.message || e));
        if (!retryable) break;
        if (e.cinesrcChallengeInvalid) log(`${prov.id}: invalid_challenge, retrying with a fresh round (attempt ${attempt + 1})`);
      } finally {
        if (rt) { teardownRound(rt); releaseRoundSlotOnce(rt); }
      }
    }
    throw lastErr || new Error('lane solve failed');
  })().finally(() => { laneInflight.delete(key); });
  laneInflight.set(key, p);
  return p;
}

// ── public entry ─────────────────────────────────────────────────────────────
async function getStreams({ tmdb, type, season, episode }) {
  const target = {
    tmdb: String(tmdb),
    type: type === 'series' ? 'tv' : 'movie',
    season: season ? parseInt(season, 10) : null,
    episode: episode ? parseInt(episode, 10) : null,
  };
  const d = await discoverAssets(target.tmdb);
  let provs;
  try {
    provs = await getProviders(target.tmdb);
  } catch (e) {
    // fallback: the measured default (upstream protocol constant, like the
    // endpoint stems) — never a user-facing option
    log(`roster fetch failed (${e?.message || e}) — falling back to the measured default lane`);
    provs = [{ id: 'nebula', name: 'Nebula', rank: 120 }];
  }
  const lanes = provs.slice(0, LANES);
  const out = [];
  const seen = new Set();
  // SEQUENTIAL on purpose: on Render's 0.1 CPU two parallel challenge rounds
  // each run ~2× slower (measured >30s) and risk the ticket freshness window;
  // the top-ranked lane gets the full CPU first, warm lane caches return
  // instantly, and later lanes warm their own caches on later requests.
  for (const prov of lanes) {
    try {
      const lane = await solveLane(prov, target);
      if (!lane || !lane.master || seen.has(lane.master)) continue;
      seen.add(lane.master);
      out.push(lane);
    } catch (e) {
      logErr(`lane ${prov.id}: ${e?.message || e}`);
    }
  }
  return out;
}

module.exports = {
  getStreams, validateMaster, b64url, makeInlineWorkerClass, scanChunk, parseRosterText,
  // test/diagnostic surface (Task 619b leak law) — never a user-facing option
  _internals: { envInt, acquireRoundSlot, releaseRoundSlot, releaseRoundSlotOnce, rssGuardTripped, makeRoundTimers, teardownRound, combineSignals },
};
