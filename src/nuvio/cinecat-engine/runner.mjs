// src/nuvio/cinecat-engine/runner.mjs — Task 311
// Runs cinecat's own vendored provider engine (beta.cinecat.eu's browser bundle,
// lifted unmodified into this directory) inside Node with the repo's conventions:
// parallel source wave, per-source budgets, ship-time playability probes, honest
// decoy drops. The engine computes the stream.hls.lol / maybeoneday.ch `_pk`
// proof-of-work itself — no reimplementation drift.
//
// PROVENANCE (all measured 2026-10-22, sandbox + deployed egresses):
//   Registry: 9 sources (apollo/zcdn/nesterov/velora/vienna/chase/stellar/tokyo/
//   shibuya) + 38 named embeds (vicodin-vn*, sidonia-*, nesterov-moscow/novo/omsk,
//   valley-*, vault-*, oregon-*, tikki-*, velora-yoru/neon, tokyo-{barcelona,
//   marrakesh,seville,florence,kyoto}-{sub,dub}, tokyo-kyoto-hsub, amethyst-file).
//   Endpoints: zcdn.bluevelvet.space/cdn (CORS 200, 4K master 2160/1080/720/480
//   verified), stream.hls.lol/{nesterov,velora,tokyo,kyoto}, stream.maybeoneday.ch/
//   {vienna,shibuya,chase}, apollo.hls.lol/joy, vixsrc.to (stellar), febbox/lumen
//   legacy legs unchanged in ../cinecat.cjs.
//   Gates: stream.hls.lol/maybeoneday.ch requests REQUIRE the engine's `X-PS-Sig`
//   fetcher (makeCdnAwareStandardFetcher) — plain fetch is silently answered with
//   {"sources":{}} / "ZCDN: not built". zstream-proxy.bluevelvet.space payloads and
//   the tokyo/kyoto relay answer DC-class egress 403 "nope" / atlantic.st hm-decoy;
//   device-class IPs mint+fetch their own payloads in the browser. Cards from those
//   classes ship as minted-payload existence evidence (probe-exempt class), all
//   other cards pass a ship-time #EXTM3U/video magic probe.
//
// OUTPUT CONTRACT (consumed by ../cinecat.cjs):
//   [{ url, quality, server, headers, subtitles:[{id,url,lang}] }]

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
const PKG_ROOT = path.join(__dirname, '..', '..'); // repo package.json for node version sanity

// Task 338 (security audit run-11, confirmed-medium cinecat engine fetch
// path zero egress parity): the engine's runtime fetches are UPSTREAM-
// RESOLVED URLs (embed fan-out, source payloads) — after run-10 this was the
// ONLY scraper-content rung family still unguarded. Two rungs:
//   1. probePlayable → guardedProbeFetch (FULL parity: entry + DNS + per-hop
//      connect dispatcher + final-hop).
//   2. BOTH engine fetcher slots → a policy-gate wrapper around the vendored
//      makeCdnAwareStandardFetcher: entry name policy + resolve-and-refuse
//      DNS BEFORE the vendored transport dials, final-hop NAME check on the
//      response URL when the transport exposes it. The sig header + zcdn
//      origin rewrite stay intact (measured requirement), and per-hop
//      CONNECT-time validation remains a documented residual (the vendored
//      bundle owns its transport; the dispatcher is not injectable there).
//      Wrapper refusals land in the engine's per-source/embed error paths
//      (runSource catch / allSettled) = honest skip, fail-closed.
const { guardedProbeFetch, assertPublicProbeEntry, assertPublicDns } = require_('../../utils/guardedProbe.cjs');
function makeGatedEngineFetcher(baseFetch) {
  return async (url, opts) => {
    const parsed = assertPublicProbeEntry(String(url)); // throws EGRESS_PRIVATE
    await assertPublicDns(parsed.hostname);             // resolve-and-refuse
    const res = await baseFetch(parsed.href, opts);
    const eff = res && res.url;                          // final-hop NAME policy when exposed
    if (eff) assertPublicProbeEntry(eff);
    return res;
  };
}

// ─── browser shims (installed once; only fill what is MISSING so we never
// ─── clobber the addon server's real globals) ────────────────────────────────
function installShims() {
  const mkStore = () => {
    const m = new Map();
    return {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
      clear: () => m.clear(),
      key: (i) => [...m.keys()][i] ?? null,
      get length() { return m.size; },
    };
  };
  if (typeof globalThis.localStorage === 'undefined') globalThis.localStorage = mkStore();
  if (typeof globalThis.sessionStorage === 'undefined') globalThis.sessionStorage = mkStore();
  if (typeof globalThis.document === 'undefined') {
    globalThis.document = {
      querySelector: () => null,
      addEventListener: () => {},
      createElement: () => ({ style: {}, setAttribute: () => {}, appendChild: () => {} }),
      body: { appendChild: () => {} },
      currentScript: null,
    };
  }
  if (typeof globalThis.navigator === 'undefined') {
    globalThis.navigator = {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      hardwareConcurrency: 8,
      language: 'en-US',
    };
  }
  if (typeof globalThis.location === 'undefined') globalThis.location = new URL('https://beta.cinecat.eu/');
  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
  if (typeof globalThis.Element === 'undefined') globalThis.Element = class {};
  if (typeof globalThis.HTMLElement === 'undefined') globalThis.HTMLElement = class {};
  if (typeof globalThis.CustomEvent === 'undefined') globalThis.CustomEvent = class {};
  if (typeof globalThis.requestAnimationFrame === 'undefined') {
    globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16);
    globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  }
}

let _bootPromise = null;
// Task 321 (security audit run-1, NV cinecat-vendored-engine-bundle-no-integrity-pin):
// the stellar precedent (stellar_engine.cjs PINNED_ASSETS + readPinned throws on
// mismatch) applied to the vendored cinecat chunks — the 4.1MB obfuscated
// third-party bundle executes in the HOST REALM with full Node authority, so a
// tampered/rotated-refresh chunk must fail the boot LOUDLY instead of executing
// silently. Digests cover every chunk on disk (the README's stale 8-file table
// notwithstanding — 10 files ship). Refresh procedure: re-hash the new chunks
// and update this map in the SAME commit (README updated accordingly).
const CINECAT_PINNED_ASSETS = {
  'BRKAsC25.js': 'a66058faf9dceac41203c5b8a2dc005733aec0016670527c65688fefcf7b40ee7b2792df3d275c681bd8ed9ab0a96d7e',
  'BpaIgoJf.js': 'ca42634be7fab4a6943cc917b0f595671be684f5a4d8ce238a7eb576692459362bbf1363cbd28520fcc7a23e933e854f',
  'D6zqakPp.js': 'f637a3ea803ca2676871911b498f05cc221d6bca6501d776b1398b520957c9e1240773612d50d90336c708b24089169d',
  'DPaHDxZ3.js': 'aa7be78da23b388f26c3ead64be522e308bd47500054a19f301f47d06aae42467f32603c5f26fb52a336999a302b02a6',
  'Dibo53rH.js': 'bdb76a2070a8a2f3bd338c8f40b223adb8761deca84fac86c761874c68d12fa96b60fc1d423461083ec80e29212be9f1',
  'Qz09uYWU.js': '5c35cf0ff7f0870e0474534acc319591e48b16bf631393b5074aede5dedd985f6b8a9387b429d4f988c0916c9346ff50',
  'Ra0EPdA8.js': '691d13c42279150fd98376e53daed737c6ddc5af8c79932f95d0782a5d499acc1c756803087aacb39efce87ecf99ea0d',
  'SifIfHy5.js': 'b9731e92e493b2f2f7ec93cdf59dcd19280b04d830b0f543165446b49d745f9086ae5187157ba84fc11a996fdd322c9e',
  'oqlwWhLB.js': '57caa093dab6d8f94e1e5ef7d91efda238c4d77b230d190220b4c92b9d61a96dbeec0cadadcac6395baaed61f4651a56',
  'uBIymjUX.js': 'e3de378bd95411baa601d4ba899ecfa1d029482d53db1ac939d50b437de80c63b12b554a0d34621e31a3699661fe414c',
};
function verifyPinnedChunks() {
  // Task 328 (prod-measured): bare `require` here killed the ENTIRE engine
  // wave on the deployed Node 20 instance — "engine boot failed: require is
  // not defined" on every cinecat round (masked for titles whose ZCDN/FEM
  // legs still delivered; anime TV windows starved the hardest). Node 24's
  // CJS-dynamic-import scope defines require, so the sandbox never saw it —
  // the file's own createRequire shim (line 33) is the version-proof form.
  const crypto = require_('crypto');
  const fs = require_('fs');
  for (const [name, expected] of Object.entries(CINECAT_PINNED_ASSETS)) {
    const file = path.join(__dirname, name);
    if (!fs.existsSync(file)) throw new Error(`cinecat pinned chunk missing: ${name}`);
    const actual = crypto.createHash('sha384').update(fs.readFileSync(file)).digest('hex');
    if (actual !== expected) {
      throw new Error(`cinecat pinned chunk TAMPERED or refreshed-without-repin: ${name} (sha384 ${actual.slice(0, 16)}… ≠ pinned ${expected.slice(0, 16)}…)`);
    }
  }
}
function bootEngine() {
  if (_bootPromise) return _bootPromise;
  _bootPromise = (async () => {
    verifyPinnedChunks(); // Task 321: fail closed on any bundle byte drift
    installShims();
    const dibo = await import(path.join(__dirname, 'Dibo53rH.js')); // fetchers (sig + zcdn rewrite)
    const mod = await import(path.join(__dirname, 'Qz09uYWU.js')); // obfuscated provider engine
    dibo.a(); // setupM3U8Proxy (registers cinecat's own m3u8 proxy list)
    // BOTH fetcher slots = makeCdnAwareStandardFetcher: measured requirement —
    // plain fetchers get silently rejected ({"sources":{}} / "ZCDN: not built"),
    // because the sig header + zcdn origin rewrite live in that wrapper.
    const stdFetch = dibo.n();
    const gatedFetch = makeGatedEngineFetcher(stdFetch);
    const engine = mod.a({
      fetcher: gatedFetch,
      proxiedFetcher: gatedFetch,
      target: mod.u.BROWSER_EXTENSION,
      consistentIpForRequests: true,
    });
    return engine;
  })().catch((e) => { _bootPromise = null; throw e; });
  return _bootPromise;
}

// ─── budgets (Task 311 tuning: per-source, ms; dead/noisy classes fast-fail) ──
// Task 314 (user: "raise the anime cinecat budget on prod to eliminate that
// flappy round class"): the Task 313 prod battery's lone red (Frieren merged
// round, cinecat absent in round A AND the re-roll) is the 0.1-CPU contention
// class — live-measured on the 2026-10-22 prod instance: SOLO cinecat rounds
// deliver in 7.3s (zcdn card arriving AT its 7s cap — the binding clip; any
// contention clips it to 0, the 60s negative cache then blanks the next
// round = the flap), while merged rounds cut at 36-40s without cinecat 2/3.
// Fixes, all measured: zcdn 7s→15s (its own wall time on prod already touched
// the old cap; queued-poll class), engine deadline 24s→32s (room for embed
// fan-out + the nesterov re-roll window under CPU stretch), both env-tunable.
// Dead upstreams (apollo 522 / chase+vienna+shibuya DNS-dead / tokyo DC-decoy)
// KEEP their fast-fail budgets — raising those would only burn contended CPU
// against hosts that cannot answer. Local fast-CPU egresses are unaffected
// (budgets are caps, not floors).
const SOURCE_ORDER = ['zcdn', 'nesterov', 'velora', 'stellar', 'tokyo', 'apollo', 'chase', 'vienna', 'shibuya'];
const BUDGETS = {
  zcdn: 20000,     // Task 314 fix4: the queued-poll loop (3 fetches + 2×5s waits ≈
                   // 11-19s HEALTHY, worse under boot contention) was clipping at
                   // 15s on fresh-boot prod rounds — the only DC-egress deliverer
                   // returned 0 while its upstream prepped the title on demand;
                   // the 15s empty-ladder then absorbed the battery's immediate
                   // re-roll. 20s covers the full 3-iteration poll contended.
  nesterov: 19000, // PoW + payload mint; occasional empty windows → re-roll below (window widens under the 30s deadline)
  velora: 14000,   // verified playable master; upstream 502 windows exist
  stellar: 11000,  // vixsrc-backed; CF challenge windows
  tokyo: 8000,     // discovery 403s DC egress (decoy class) — fast-fail
  apollo: 7000,    // origin 522 measured — demoted fast-fail, auto-recovers if upstream heals
  chase: 6500,     // maybeoneday.ch DNS measured dead 2026-10-22 — fast-fail
  vienna: 6500,    // same host family — fast-fail
  shibuya: 6500,   // same host family — fast-fail
};
const PROBE_TIMEOUT_MS = 4500;
// Task 314: 24000 → 30000 (env CINECAT_ENGINE_DEADLINE_MS). The old 24s sat
// inside the legacy 25s callNuvioProvider race — a race Cinecat.js never rides
// (it calls the provider directly under the resolver's 35s floor / configured
// per-source ceiling). 30000 (not 32000) because the probe phase needs its own
// 4.5s INSIDE the same 35s per-source floor: 30s wave + 4.5s probes = 34.5s ≤
// 35s, and cinecat is wave-0 as of this task (starts at t≈0, no queue burn).
const OVERALL_DEADLINE_MS = Math.max(24000,
  parseInt(process.env.CINECAT_ENGINE_DEADLINE_MS, 10) || 30000);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ─── helpers ─────────────────────────────────────────────────────────────────
function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('budget')), ms))]);
}

// Ship-time playability probe — the honest filter (Task 60/76 fail-honest
// convention). Decoy classes measured 2026-10-22:
//   atlantic.st/edge-*/hm-decoy/master.m3u8  (fake 4K ladder, DC egress)
//   totallyacdn.org/?payload=...             (redirects to youtube/google-sorry)
// Both fail the #EXTM3U / video-magic check naturally; the explicit URL test is
// belt-and-braces so a future decoy that mimics shapes still drops.
const ZSTREAM_HOST = 'zstream-proxy.bluevelvet.space'; // payload relay — probe-exempt class
async function probePlayable(url) {
  const u = String(url || '');
  if (/hm-decoy|atlantic\.st\/edge/i.test(u)) return { ok: false, why: 'decoy-url' };
  try {
    // Task 338 (run-11 ①): probePlayable was the last bare-fetch scraper-
    // content rung — guardedProbeFetch gives it the identical four-step
    // policy chain (entry + DNS + per-hop connect dispatcher + final-hop);
    // a refused probe = { ok:false, why:'probe-fail' } = card dropped.
    const r = await guardedProbeFetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    // Task 321 (security audit run-1, confirmed-low cinecat-probe-playable-
    // unbounded-upstream-body-read): the old `await r.text()` retained the
    // ENTIRE body until completion/abort (measured 2046MB / RSS +2.14GB within
    // the 4.5s window on loopback) despite the "bounded read" comment. True
    // bounded head now: at most PROBE_HEAD_CAP bytes are retained, the body is
    // cancelled on over-cap, and classification is unchanged — content-type
    // first (video/* needs no body), then the #EXTM3U / decoy checks on the
    // retained head (both only ever need the first bytes).
    const PROBE_HEAD_CAP = 256 * 1024;
    let t = '';
    try {
      const reader = r.body && typeof r.body.getReader === 'function' ? r.body.getReader() : null;
      if (reader) {
        const chunks = [];
        let total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          total += value.byteLength;
          if (total >= PROBE_HEAD_CAP) { try { await reader.cancel(); } catch {} break; }
        }
        t = Buffer.concat(chunks.map(c => Buffer.from(c))).toString('utf8');
      } else {
        t = await r.text();
      }
    } catch { /* head read failed — content-type branch below still decides */ }
    if (t.includes('#EXTM3U')) return { ok: true, kind: 'hls' };
    if (ct.includes('video/') || ct.includes('mpegurl') || ct.includes('octet-stream')) return { ok: true, kind: 'file' };
    if (/youtube|google\.com\/sorry|<!DOCTYPE/i.test(t.slice(0, 400))) return { ok: false, why: 'decoy-html' };
    return { ok: false, why: `no-playable-shape(${r.status})` };
  } catch (e) {
    return { ok: false, why: 'probe-fail' };
  }
}

// ─── Task 620: zstream-proxy host health verdict (quota-death class) ───
// Cloudflare error 1027 = the Worker exceeded its DAILY request limit — the
// whole host 429s until the daily reset, host-wide. One bounded probe per TTL
// window (single-flight across concurrent resolves), 2.5s cap, empty payload
// so no real session is ever consumed. 429 → 'quota-dead'; ANY other verdict
// (200/400/403/404/5xx, network error) → 'unknown' = exempt as before (a dead
// probe must never blank a healthy lane — fail-open, the Task 60/76 law).
const ZSTREAM_HEALTH_TTL_MS = 10 * 60 * 1000;
const ZSTREAM_PROBE_TIMEOUT_MS = 4000; // Task 620b: 2.5s → 4s — the 0.1-CPU class can eat the TLS+DNS setup under round contention; still bounded
let _zstreamHealth = { verdict: 'unknown', at: 0 };
let _zstreamHealthInflight = null;
async function zstreamHostVerdict() {
  if (_zstreamHealth.verdict !== 'unknown' && Date.now() - _zstreamHealth.at < ZSTREAM_HEALTH_TTL_MS) return _zstreamHealth;
  if (_zstreamHealthInflight) return _zstreamHealthInflight;
  _zstreamHealthInflight = (async () => {
    try {
      const r = await guardedProbeFetch(`https://${ZSTREAM_HOST}/?payload=`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(ZSTREAM_PROBE_TIMEOUT_MS) });
      if (r.status === 429) {
        _zstreamHealth = { verdict: 'quota-dead', at: Date.now(), note: `zstream host health: HTTP 429 (CF 1027 daily worker quota) — zstream cards dropped this round, auto-recheck in ${ZSTREAM_HEALTH_TTL_MS / 60000}min` };
      } else {
        // Task 620b: every NON-429 verdict is logged once (the silent-throw class
        // was undiagnosable on prod — the first 620 deploy shipped cards because
        // the probe's outcome was invisible; now the next round NAMES it).
        _zstreamHealth = { verdict: 'ok', at: Date.now(), note: `zstream host health: HTTP ${r.status} (not quota-dead) — payload exemption stands` };
      }
      try { if (r.body && typeof r.body.cancel === 'function') await r.body.cancel(); } catch {}
    } catch (e) {
      _zstreamHealth = { verdict: 'unknown', at: Date.now(), note: `zstream host health: probe failed (${String(e?.name || '')} ${String(e?.message || e).slice(0, 80)}) — fail-open exempt stands, re-probe next round` }; // network error — fail-open, re-probe next round
    } finally {
      _zstreamHealthInflight = null;
    }
    return _zstreamHealth;
  })();
  return _zstreamHealthInflight;
}

function engineStreamToCards(streamEntry, serverName, out) {
  if (!streamEntry) return;
  if (streamEntry.type === 'hls' && streamEntry.playlist && /^https?:/.test(streamEntry.playlist)) {
    out.push({ server: serverName, url: String(streamEntry.playlist), kind: 'hls', captions: streamEntry.captions || [] });
  } else if (streamEntry.type === 'file' && streamEntry.qualities && typeof streamEntry.qualities === 'object') {
    for (const [q, u] of Object.entries(streamEntry.qualities)) {
      if (!u || !/^https?:/.test(String(u))) continue;
      out.push({ server: serverName, url: String(u), kind: 'file', height: q, captions: streamEntry.captions || [] });
    }
  }
}

const HEIGHT_RE = /(\d{3,4})\s*p?/i;
function heightToQuality(height) {
  const m = HEIGHT_RE.exec(String(height || ''));
  if (!m) return null;
  const n = parseInt(m[1], 10);
  if (!Number.isFinite(n)) return null;
  if (n >= 2100) return '4K';
  if (n >= 1060) return '1080p';
  if (n >= 700) return '720p';
  if (n >= 460) return '480p';
  return `${n}p`;
}

function captionToSubs(captions) {
  const out = [];
  const seen = new Set();
  for (const c of captions || []) {
    const url = c && (c.url || c.file);
    const lang = String(c && (c.language || c.lang || c.label) || '').toLowerCase().slice(0, 5) || 'en';
    if (!url || !/^https?:/.test(String(url)) || seen.has(lang)) continue;
    seen.add(lang);
    out.push({ id: lang, url: String(url), lang });
  }
  return out;
}

// ─── main entry ──────────────────────────────────────────────────────────────
export async function getStreams({ tmdbId, mediaType, season, episode, imdbId, log }) {
  const t0 = Date.now();
  const log_ = log || (() => {});
  let engine;
  try {
    engine = await bootEngine();
  } catch (e) {
    log_(`engine boot failed: ${e?.message || e}`);
    return [];
  }

  const media = mediaType === 'tv'
    ? {
        type: 'show', title: 'a', releaseYear: 2000, tmdbId: String(tmdbId), imdbId: imdbId || undefined,
        season: { number: Number(season) || 1, tmdbId: String(tmdbId) },
        episode: { number: Number(episode) || 1, tmdbId: String(tmdbId) },
      }
    : { type: 'movie', title: 'a', releaseYear: 2000, tmdbId: String(tmdbId), imdbId: imdbId || undefined };

  const deadline = Date.now() + OVERALL_DEADLINE_MS; // env-tunable since Task 314

  async function runSource(id) {
    const b0 = Date.now();
    const budget = Math.max(4000, Math.min(BUDGETS[id] || 9000, deadline - Date.now()));
    try {
      const out = await withTimeout(engine.runSourceScraper({ media, id }), budget);
      const raw = [];
      for (const st of (out?.stream || [])) engineStreamToCards(st, id, raw);
      // embed fan-out within the remaining source budget — embedId rides the
      // closure (EmbedOutput does not echo it back)
      const metaById = new Map((engine.listEmbeds() || []).map((m) => [m.id, m.name]));
      if (Array.isArray(out?.embeds) && out.embeds.length) {
        const remain = Math.max(5000, deadline - Date.now());
        const settled = await Promise.allSettled(out.embeds.map((e) =>
          withTimeout(engine.runEmbedScraper({ media, id: e.embedId, url: e.url }), Math.min(12000, remain))
            .then((r) => ({ r, eid: e.embedId }))));
        for (const r of settled) {
          if (r.status !== 'fulfilled') continue;
          const sname = metaById.get(r.value.eid || '') || id;
          for (const st of (r.value.r?.stream || [])) engineStreamToCards(st, sname, raw);
        }
      }
      return { id, ms: Date.now() - b0, raw };
    } catch (e) {
      return { id, ms: Date.now() - b0, raw: [], err: String(e?.message || e).slice(0, 60) };
    }
  }

  // nesterov empty-window re-roll (measured: {"sources":{}} windows, healthy on
  // immediate retry — Task 60 pattern); single re-roll, budget-aware.
  async function runSourceWithRetry(id) {
    const first = await runSource(id);
    if (id === 'nesterov' && first.raw.length === 0 && Date.now() < deadline - 9000) {
      await new Promise((r) => setTimeout(r, 1600));
      const second = await runSource(id);
      if (second.raw.length) return second;
    }
    return first;
  }

  const settled = await Promise.all(SOURCE_ORDER.map((id) => runSourceWithRetry(id)));

  // probe + assemble (probe budget-aware, capped 4 per source class to keep wall time)
  const cards = [];
  const perSource = [];
  const probeQueue = [];
  for (const s of settled) {
    perSource.push({ id: s.id, ms: s.ms, n: s.raw.length, err: s.err });
    for (const c of s.raw) probeQueue.push(c);
  }
  const seenUrl = new Set();
  // Task 620 (owner: "cinecat zstream-proxy is returning 429 too many request
  // playable errors for all streams" — MEASURED on prod 1.9.422, Elephants in
  // the Fog tt29279937: every zstream-proxy.bluevelvet.space card URL answers
  // HTTP 429 `error code: 1027` in <0.1s — Cloudflare 1027 is the WORKER's
  // DAILY request limit, an upstream-side quota death, and the old blanket
  // `payload-existence` exemption shipped those dead cards as playable (the
  // owner's player: "[ffmpeg] https: HTTP error 429 / loading failed"). The
  // quota is HOST-WIDE (per CF account, not per payload), so ONE host-level
  // health probe answers for every zstream card in the round — single-flight,
  // 10-min verdict TTL, auto-recovers after the worker's daily reset without
  // ever touching a real session payload (the probe dials an empty ?payload=
  // path; a healthy worker answers non-429 and stays exempt as before).
  // Honest behavior while quota-dead: the zstream cards drop THIS round with a
  // named log line instead of shipping guaranteed-429 playable errors.
  const zstreamHealth = await zstreamHostVerdict();
  if (zstreamHealth.note && _zstreamHealth.notedAt !== zstreamHealth.at) { _zstreamHealth.notedAt = zstreamHealth.at; log_(zstreamHealth.note); }
  // Task 622 (measured 2026-11-25): the 12-slot probe cap used to slice the
  // queue in discovery order, so a wave flooded with URL-known-dead servers
  // (hm-decoy splash shapes / zstream hosts under a quota-dead verdict — both
  // decidable WITHOUT any network call) could consume every slot before the
  // live deliverers were reached; the truncated tail then vanished with no
  // drop log (silent starvation). Partition first: candidates whose URL
  // classifies dead by pattern (the SAME regex probePlayable opens with, plus
  // zstream-under-quota) never take a live slot — their named drops are
  // appended AFTER the live probes so the deliverers are always probed when
  // the queue is over budget. Wave behavior for ≤12-candidate queues is
  // byte-identical.
  const isUrlKnownDead = (c) => {
    const u = String(c.url || '');
    if (/hm-decoy|atlantic\.st\/edge/i.test(u)) return 'decoy-url';
    if (u.includes(ZSTREAM_HOST) && zstreamHealth.verdict === 'quota-dead') return 'zstream-host-quota-dead';
    return null;
  };
  const liveQueue = [];
  const preDropped = [];
  for (const c of probeQueue) {
    const deadWhy = isUrlKnownDead(c);
    if (deadWhy) preDropped.push({ c, v: { ok: false, why: deadWhy } });
    else liveQueue.push(c);
  }
  const probeResults = await Promise.all(liveQueue.slice(0, 12).map(async (c) => {
    if (String(c.url).includes(ZSTREAM_HOST)) {
      // healthy zstream host stays probe-exempt (payload-health-ok law)
      return { c, v: { ok: true, kind: c.kind, exempt: 'payload-health-ok' } };
    }
    const v = await probePlayable(c.url);
    return { c, v };
  }));
  const dropResults = probeResults.concat(preDropped.slice(0, 12));
  for (const { c, v } of dropResults) {
    if (!v.ok) { log_(`engine drop ${c.server}: ${v.why}`); }
  }
  for (const { c, v } of probeResults) {
    if (!v.ok) { continue; }
    // payload-style relays (zstream ?payload=, velora master ?q=) encode the
    // resource IN the query — dedupe on the full URL there; plain CDN masters
    // dedupe on the path (cache-buster params would else split them).
    const key = /[?&](payload|q)=/.test(String(c.url)) ? String(c.url) : String(c.url).split('?')[0];
    if (seenUrl.has(key)) continue;
    seenUrl.add(key);
    const subs = captionToSubs(c.captions);
    const quality = c.height ? (heightToQuality(c.height) || String(c.height)) : 'Auto (HLS)';
    cards.push({
      url: c.url,
      quality,
      server: c.server,
      headers: {},
      subtitles: subs,
    });
  }

  log_(`engine wave ${Date.now() - t0}ms: ${cards.length} cards (${perSource.map((p) => `${p.id}=${p.n}${p.err ? '!' : ''}`).join(' ')})`);
  return cards;
}

// node version sanity (engine needs global fetch + ESM)
const major = Number(process.versions.node.split('.')[0]);
if (major < 18) {
  console.error(`[cinecat-engine] Node ${process.versions.node} too old for the vendored engine (need >=18)`);
}
void PKG_ROOT; void require_;

// Task 338: exported for the offline fixture battery (task338_fixtures.mjs) —
// the engine-fetcher policy gate and the ship-time probe rung.
export { makeGatedEngineFetcher, probePlayable };
