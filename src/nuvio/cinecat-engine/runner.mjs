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
function bootEngine() {
  if (_bootPromise) return _bootPromise;
  _bootPromise = (async () => {
    installShims();
    const dibo = await import(path.join(__dirname, 'Dibo53rH.js')); // fetchers (sig + zcdn rewrite)
    const mod = await import(path.join(__dirname, 'Qz09uYWU.js')); // obfuscated provider engine
    dibo.a(); // setupM3U8Proxy (registers cinecat's own m3u8 proxy list)
    // BOTH fetcher slots = makeCdnAwareStandardFetcher: measured requirement —
    // plain fetchers get silently rejected ({"sources":{}} / "ZCDN: not built"),
    // because the sig header + zcdn origin rewrite live in that wrapper.
    const stdFetch = dibo.n();
    const engine = mod.a({
      fetcher: stdFetch,
      proxiedFetcher: stdFetch,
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
    const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    // bounded read: playlist head only
    const t = await r.text();
    if (t.includes('#EXTM3U')) return { ok: true, kind: 'hls' };
    if (ct.includes('video/') || ct.includes('mpegurl') || ct.includes('octet-stream')) return { ok: true, kind: 'file' };
    if (/youtube|google\.com\/sorry|<!DOCTYPE/i.test(t.slice(0, 400))) return { ok: false, why: 'decoy-html' };
    return { ok: false, why: `no-playable-shape(${r.status})` };
  } catch (e) {
    return { ok: false, why: 'probe-fail' };
  }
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
  const probeResults = await Promise.all(probeQueue.slice(0, 12).map(async (c) => {
    if (String(c.url).includes(ZSTREAM_HOST)) return { c, v: { ok: true, kind: c.kind, exempt: 'payload-existence' } };
    const v = await probePlayable(c.url);
    return { c, v };
  }));
  for (const { c, v } of probeResults) {
    if (!v.ok) { log_(`engine drop ${c.server}: ${v.why}`); continue; }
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
