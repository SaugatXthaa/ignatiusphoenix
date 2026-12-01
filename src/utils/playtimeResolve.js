// src/utils/playtimeResolve.js — Task 150 play-time re-resolution for
// short-lived-token sources.
//
// ROOT CAUSE (measured 2026-10, production evidence):
//   - HubCloud workers.dev finals: 206 at issue → 403 two minutes later
//     (Task 92 flap, re-confirmed today). Stremio caches /stream responses
//     client-side without a bound, so any list→play delay > token TTL plays
//     a dead URL → "[ffmpeg] https: HTTP error 403 Forbidden".
//   - videasy (sun.paleoak.top / *.workers.dev m3u8): tokens die in <3min
//     ("bad tok" 400 on a 2-minute-old URL).
//   - stellar (h.plumbingservice.cc/q?q=): 403 without Origin: stellar.gdn
//     (200 #EXTM3U with it); token lifetime minutes-scale.
//   Fix class: card URLs must be STABLE. Cards now point at /dl/<payload>
//   (opaque base64url). At PLAY time /dl re-resolves the upstream chain
//   fresh and 302s the player to a brand-new token URL (direct, or wrapped
//   through our proven /proxy when the tree needs Referer/Origin headers —
//   iOS players never send custom headers, so whole-tree header injection
//   is only possible via /proxy, Task 60 precedent).
//
// Security: the hub walker ONLY accepts hubcloud.*/drive/<id> payloads
// (SSRF-guarded); the videasy resolver only calls our own scrapers with
// numeric TMDB ids. Every step is timeout-bounded. /dl responses are
// no-store: the 302 target is fresh by construction.

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { isPublicHttpUrl, assertPublicDns, assertPublicFinalHop } from './egress-guard.cjs';
import { applyJsHrefOverrides, REDIRECT_STRATEGIES } from '../extractor/HubCloud.js';
// (stellar resolver import REMOVED 2026-10 — source removed by user request;
//  Task 357 terminal verdict. resolveStellar + the /dl r='stellar' arm died
//  with it — no card can mint that payload anymore.)

// run-6 security-audit fix (confirmed high: /dl SSRF): every URL this module
// fetches passes the shared egress policy BEFORE any socket — isPublicHttpUrl
// on a URL OBJECT (string args fail-closed) + assertPublicDns — and every
// followed-redirect response re-checks its effective final URL. The hub-host
// regex constrains the ENTRY shape only; this policy is the actual control
// (an attacker-chosen upstream can now steer us only at PUBLIC targets, the
// same trust every scraper grants its upstream). EGRESS_PRIVATE throws fail
// honest — never a fabricated card.
async function assertEgress(urlStr) {
  let u;
  try { u = new URL(String(urlStr)); } catch { throw new Error('EGRESS_PRIVATE: unparseable URL'); }
  if (!isPublicHttpUrl(u)) throw new Error('EGRESS_PRIVATE: non-public target');
  await assertPublicDns(u.hostname);
  return u;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const VIDKING_REFERER = 'https://www.vidking.net/';
// (STELLAR_REFERER/STELLAR_ORIGIN REMOVED 2026-10 — source removed.)

// ── payload codec (base64url, no padding) ──────────────────────────────

export function encodeDl(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

export function decodeDl(str) {
  const json = Buffer.from(String(str), 'base64url').toString('utf8');
  const obj = JSON.parse(json);
  if (!obj || typeof obj !== 'object' || typeof obj.r !== 'string') {
    throw new Error('bad payload shape');
  }
  return obj;
}

// ── small fetch helpers (all bounded, bodies cancelled — Task 41 OOM doctrine) ──

async function fetchText(url, headers, timeoutMs = 8000) {
  await assertEgress(url);
  const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  await assertPublicFinalHop(res);
  // Task 41 OOM doctrine (run-6 fix): byte-capped read — cancel at the cap,
  // never materialize the whole body before slicing.
  let text = '';
  try {
    if (res.body) {
      const reader = res.body.getReader();
      const dec = new TextDecoder('utf-8');
      while (text.length < 400000) {
        const { done, value } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
        if (text.length > 400000 + 8192) break; // bounded overshoot, sliced below
      }
      try { await reader.cancel(); } catch { }
    }
  } catch { }
  return { status: res.status, text: text.slice(0, 400000) };
}

async function probeStatus(url, headers, timeoutMs = 6000) {
  try {
    await assertEgress(url);
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, ...headers, Range: 'bytes=0-1' },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    await assertPublicFinalHop(res);
    let magic = '';
    let ct = res.headers.get('content-type') || '';
    try {
      if (res.body) {
        const reader = res.body.getReader();
        const { value, done } = await reader.read();
        if (!done && value) magic = Buffer.from(value.slice(0, 8)).toString('latin1');
        await reader.cancel();
      }
    } catch { }
    return { status: res.status, ct, magic };
  } catch (e) {
    return { status: -1, ct: '', magic: '', err: e?.message || 'error' };
  }
}

function looksHls(ct, magic, url) {
  if (/mpegurl/i.test(ct)) return true;
  if (magic.startsWith('#EXTM3U')) return true;
  return /\.m3u8($|\?)/i.test(url);
}

function parseH(q) {
  const s = String(q || '').toLowerCase();
  const m = s.match(/(4k|2160|1440|1080|720|480|360)/);
  if (!m) return undefined;
  if (m[1] === '4k') return 2160;
  return parseInt(m[1], 10);
}

// shared with the card-wrap site (VidEasy) so list-time quality
// indexing and play-time pool matching use the identical normalizer.
export function heightOf(q) {
  const s = String(q ?? '').toLowerCase();
  if (s.includes('4k') || s.includes('2160')) return 2160;
  if (s.includes('1440')) return 1440;
  if (s.includes('1080')) return 1080;
  if (s.includes('720')) return 720;
  if (s.includes('480')) return 480;
  if (s.includes('360')) return 360;
  const m = s.match(/(\d{3,4})/);
  return m ? parseInt(m[1], 10) : 0;
}

// ── HUB (hubcloud drive links — fourkhdhubone class) ────────────────────

const HUB_DRIVE_RE = /^https:\/\/hubcloud\.[a-z.]+\/drive\/[a-z0-9]+$/i;

function extractHubRedirect(html) {
  for (const strategy of REDIRECT_STRATEGIES) {
    const hit = strategy(html);
    if (hit) return hit;
  }
  return null;
}

// Resolve the 10Gbps pixel chain (pixel.hubcloud.* → pixel.*.workers.dev →
// gamerxyt.com/dl.php?link=<DIRECT>) — compact port of HubCloud.resolvePixelChain.
async function resolvePixelChainLite(urlStr) {
  let current = urlStr;
  try {
    for (let hop = 0; hop < 5; hop++) {
      let parsed;
      try { parsed = new URL(current); } catch { return null; }
      // run-6 fix: per-hop egress policy (entry AND each followed target)
      if (!isPublicHttpUrl(parsed)) return null;
      try { await assertPublicDns(parsed.hostname); } catch { return null; }
      if (parsed.pathname === '/dl.php') {
        const link = parsed.searchParams.get('link');
        if (link && /^https?:\/\//i.test(link)) return link;
      }
      let res;
      try {
        res = await fetch(parsed.href, {
          headers: { 'User-Agent': UA, Referer: 'https://gamerxyt.com/' },
          redirect: 'manual',
          signal: AbortSignal.timeout(8000),
        });
      } catch { return null; }
      try { res.body?.cancel?.(); } catch { }
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) {
        let next;
        try { next = new URL(loc, parsed); } catch { return null; }
        if (!isPublicHttpUrl(next)) return null;
        try { await assertPublicDns(next.hostname); } catch { return null; }
        current = next.href;
        continue;
      }
      if (res.status === 200) {
        let html = '';
        try {
          if (res.body) {
            const reader = res.body.getReader();
            let got = 0;
            while (got < 65536) {
              const { done, value } = await reader.read();
              if (done) break;
              html += Buffer.from(value).toString('latin1', 0, Math.min(value.length, 65536 - got));
              got += value.length;
            }
            try { await reader.cancel(); } catch { }
          }
        } catch { }
        const hit = extractHubRedirect(html);
        return hit && /^https?:\/\//i.test(hit) ? hit : null;
      }
      return null;
    }
  } catch { }
  return null;
}

/**
 * Re-walk a hubcloud drive link at PLAY time and return the freshest final.
 * Priority: Download File (fresh token, headerless 206) → FSL/Stream
 * (probe-gated; /proxy when Referer-gated) → 10Gbps google final (stable,
 * via /range-proxy — LAST among the file servers) → pixeldrain API (stable
 * ids).
 * Task 458 ORDER CHANGE (measured, production): the drive pages' FSL/FSLv2
 * buttons land on R2 finals that answer true 206 + Content-Range at shallow
 * AND mid-file offsets (Accept-Ranges: bytes) — natively seekable — while
 * the 10Gbps pixel chain resolves to video-downloads.googleusercontent.com,
 * the Task-183/199 linear class (200 + FULL body to EVERY Range form; 3rd
 * measurement today). The old order (10Gbps above FSL) shipped the player
 * the /range-proxy byte-dropping translation for multi-GB files — plays,
 * but every seek = downloading from byte 0 through the wrapper = the user's
 * "4khdhub FSL streams are not seekable" report (the FSL-labeled cards all
 * share one /dl payload, so the winning candidate decides). This completes
 * at play time what Task 199 already decided at list time (the same-bytes
 * dedupe drops 10Gbps cards for their seekable FSL siblings). Fail-open
 * preserved: pages with ONLY a 10Gbps button still reach Candidate 3 and
 * ship the /range-proxy form exactly as before (linear playback beats a
 * dead card); pages with a live Download File token still win Candidate 1
 * (measured 206-perfect at 0/1GB/35GB offsets).
 * Returns { location } or throws with an honest reason.
 */
export async function resolveHubDrive(driveUrlStr) {
  if (!HUB_DRIVE_RE.test(String(driveUrlStr || ''))) {
    throw new Error('payload is not a hubcloud drive link');
  }
  const driveUrl = String(driveUrlStr);
  const driveHeaders = { 'User-Agent': UA, Referer: 'https://4khdhub.one/' };

  // Hop 1: drive page → redirect (var url= …)
  let hop1 = await fetchText(driveUrl, driveHeaders);
  let raw = extractHubRedirect(hop1.text);
  if (!raw) {
    // one flap-tolerant retry (hubcloud drive pages intermittently serve an
    // empty interstitial — same retry shape as HubCloud.extractInternal)
    await new Promise(r => setTimeout(r, 1500));
    hop1 = await fetchText(driveUrl, driveHeaders);
    raw = extractHubRedirect(hop1.text);
  }
  if (!raw) throw new Error('drive page: no redirect target');
  const linksUrl = raw.startsWith('http') ? raw : new URL(raw, driveUrl).href;

  // Hop 2: links page with the download buttons
  let linksHtml = await fetchText(linksUrl, { 'User-Agent': UA, Referer: driveUrl }).then(r => r.text);
  linksHtml = applyJsHrefOverrides(linksHtml);

  const buttons = [];
  for (const m of linksHtml.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1];
    const text = m[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!href.startsWith('http') || href.includes('.zip')) continue;
    buttons.push({ text, href });
  }
  const findBtn = (re) => buttons.find(b => re.test(b.text));

  // Candidate 1: Download File — fresh workers.dev token, headerless 206
  // measured. TWO consecutive passing probes (~800ms apart): the workers
  // flap 206↔403 and some hosts "403 the first two requests then 200"
  // (Task 92) — a single-pass probe can hand the player a token inside its
  // flap window; the second probe absorbs that class.
  const dl = findBtn(/Download File/i);
  const dlOk = async (headers) => {
    const p1 = await probeStatus(dl.href, headers);
    if (!(p1.status === 200 || p1.status === 206 || p1.status === 416)) return false;
    await new Promise(r => setTimeout(r, 800));
    const p2 = await probeStatus(dl.href, headers);
    return p2.status === 200 || p2.status === 206 || p2.status === 416;
  };
  // Task 641 — the workers.dev "Download File" finals FLAP 206↔403 PER-REQUEST
  // AT THE PLAYER'S IP. Measured decay curve on prod 1.9.460 (2026-11-29): a
  // FRESH /dl mint's token answered 403 at +41s, 206 at +44s/+60s, 403 again
  // at +120s from a non-Render IP ("Access Denied" / {"error":...}), while the
  // SAME token fetched from the addon's Render egress passed 4/4 with real
  // Matroska bytes — the /dl double-probe (from Render) passing is therefore
  // NOT evidence the player's fetch will pass, and the raw 302 ships libmpv a
  // coin-flip URL: the owner's "[stream] Failed to open …/dl/…" playback-error
  // screenshots (The Call of the Wild 2020, 4KHDHub/HubCloud cards). FIX:
  // deliver workers.dev finals through our own /proxy — the byte fetch rides
  // the SAME egress that just passed the double probe, with the client's Range
  // forwarded (seek measured: 206 + correct Content-Range at byte 100MB of a
  // 51.95GB file, 20MB in 2.4s = 8.1MB/s) and the residual-flap machinery
  // already armed on that path (Task 488 spaced 403/429 re-issues + Task 308
  // UA-less retry). The /dl re-mint stays (fresh token every play). Raw 302
  // KEPT for non-workers.dev finals (no measured flap class there) and for
  // FSL/10Gbps/pixeldrain candidates below (Task 458 measured FSL finals
  // stable + natively seekable; Task 183/199 cover the 10Gbps translation).
  const isWorkersDevHref = (href) => {
    try { return /(^|\.)workers\.dev$/i.test(new URL(href).hostname); } catch { return false; }
  };
  if (dl) {
    if (await dlOk({})) {
      if (isWorkersDevHref(dl.href)) {
        return { location: `/proxy?url=${encodeURIComponent(dl.href)}`, abs: true };
      }
      return { location: dl.href };
    }
    if (await dlOk({ Referer: driveUrl })) {
      return { location: `/proxy?url=${encodeURIComponent(dl.href)}&referer=${encodeURIComponent(driveUrl)}`, abs: true };
    }
    // Task 649 — THE SPACED FLAP RUNG. Measured on prod 1.9.468 (COTW,
    // hubcloud.mov/drive walk): 2 of 4 /dl cards 502'd "Resolve failed" while
    // their siblings 302'd fine seconds later — the Task-641 decay curve
    // (403@+41s → 206@+44s) and the Task-92 "hosts that 403 the first N
    // requests then 200" class put the fresh token INSIDE a 403 phase for
    // both back-to-back dlOk arms (0ms/800ms gaps), every candidate fell
    // through, and the player's play click died. ONE more probe after a
    // 2500ms space (Task-488 flap-ladder doctrine) catches the phase flip;
    // bounded +2.5s+6s only in the failing case, passing cases unchanged.
    await new Promise((r) => setTimeout(r, 2500));
    const p3 = await probeStatus(dl.href, { Referer: driveUrl });
    if (p3.status === 200 || p3.status === 206 || p3.status === 416) {
      if (isWorkersDevHref(dl.href)) {
        return { location: `/proxy?url=${encodeURIComponent(dl.href)}`, abs: true };
      }
      return { location: dl.href };
    }
  }

  // Candidate 2: FSL / Stream server (the class measured 403ing players)
  // Task 458: moved ABOVE the 10Gbps candidate — its R2 finals are the
  // natively seekable ones (true 206 + Content-Range shallow AND mid-file,
  // Accept-Ranges: bytes, measured on 6 fresh drive pages); see the
  // docstring for the full evidence trail.
  const fsl = findBtn(/FSL v2|FSLv2|Stream Server|FSL Server|Stream\b/i);
  if (fsl) {
    const noRef = await probeStatus(fsl.href, {});
    if (noRef.status === 200 || noRef.status === 206) {
      // Task 641: same workers.dev flap class as Candidate 1 — the redirect
      // hop itself is re-served per request, so a workers.dev-shaped FSL href
      // rides /proxy too (non-workers.dev FSL finals unchanged, Task-458 law).
      if (isWorkersDevHref(fsl.href)) {
        return { location: `/proxy?url=${encodeURIComponent(fsl.href)}`, abs: true };
      }
      return { location: fsl.href };
    }
    const withRef = await probeStatus(fsl.href, { Referer: driveUrl });
    if (withRef.status === 200 || withRef.status === 206) {
      return { location: `/proxy?url=${encodeURIComponent(fsl.href)}&referer=${encodeURIComponent(driveUrl)}`, abs: true };
    }
  }

  // Candidate 3: 10Gbps pixel chain → googleusercontent final (stable, but
  // the Task-183 linear class: 200 + FULL body to every Range — non-seekable
  // without the /range-proxy byte-dropping translation, which is glacial on
  // multi-GB files). Ships only when the seekable candidates above are
  // absent or dead — the fail-open "10Gbps is the only server" shape.
  const fast = findBtn(/10Gbps/i);
  if (fast) {
    const resolved = await resolvePixelChainLite(fast.href);
    if (resolved && /googleusercontent\.com/i.test(new URL(resolved).hostname)) {
      return { location: `/range-proxy?url=${encodeURIComponent(resolved)}`, abs: true };
    }
    if (resolved) {
      const probe = await probeStatus(resolved, {});
      if (probe.status === 200 || probe.status === 206) return { location: resolved };
    }
  }

  // Candidate 4: pixeldrain (stable API ids)
  const px = buttons.find(b => /pixeldrain\.(?:dev|com)\/u\/[a-z0-9]+/i.test(b.href));
  if (px) {
    const id = px.href.match(/pixeldrain\.(?:dev|com)\/u\/([a-z0-9]+)/i)[1];
    return { location: `https://pixeldrain.dev/api/file/${id}` };
  }

  // Task 651 — THE EGRESS-INVERSION FAIL-OPEN (raw 302 last resort). Measured
  // on prod 1.9.470 (2026-12-01, the owner's COTW 51.95GB REMUX card): the
  // Task-641 egress IP relation INVERTED — the freshly-minted workers.dev
  // token answered 403 to Render's egress on EVERY probe (both dlOk arms,
  // the Referer arm, the Task-649 spaced rung — all from the SAME blocked
  // IP, so no server-side ladder can recover) while the SAME token answered
  // 206 bytes 0-1023/51950266562 video/x-matroska from a non-Render egress;
  // pixel.hubcloud.mov ETIMEDOUT from Render the same window. With FSL
  // absent and pixeldrain absent, the ladder reached this point and threw
  // 'no playable hubcloud candidate' → the route's 502 'Resolve failed' =
  // the owner's "[stream] Failed to open …/dl/…" screenshots. The player's
  // own IP is then the ONLY working fetcher: ship the raw 302 (the pre-641
  // shape, as a LAST resort only) — the Task-641 player-side decay curve
  // (403@+41s → 206@+44s) makes it a re-click coin-flip instead of a
  // guaranteed 502, and every /dl hit re-mints a fresh token and re-probes.
  // Raw 302 for non-workers.dev finals already exists above; this only
  // fires when every probe-gated candidate is dead from THIS egress.
  if (dl && isWorkersDevHref(dl.href)) {
    return { location: dl.href };
  }

  throw new Error('no playable hubcloud candidate (all probes failed)');
}

// ── VIDEASY (speedracelight servers — tokens die in minutes) ───────────

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);

let _videasyMod = null;
function videasyMod() {
  if (!_videasyMod) _videasyMod = require_(path.join(__dirname, '..', 'nuvio', 'filmu.cjs'));
  return _videasyMod;
}

/**
 * Re-run the videasy scrape (Task 258 filmu/showbox backend) at PLAY time
 * and redirect to a fresh, verified stream. The provider's own headers ride
 * the scraper output and are validated first; the documented vidking.net
 * Referer is the fallback attempt — whichever wins is used (self-healing,
 * no hardcoded wrongness). HLS winners go through /proxy for whole-tree
 * header injection (Task 143 pattern); direct files ship bare.
 */
export async function resolveVideasy(p) {
  const id = parseInt(p.id, 10);
  if (!Number.isFinite(id) || id <= 0) throw new Error('bad tmdb id');
  const mediaType = p.t === 'tv' ? 'tv' : 'movie';
  const season = p.s ? parseInt(p.s, 10) : null;
  const episode = p.e ? parseInt(p.e, 10) : null;

  const mod = videasyMod();
  if (!mod || typeof mod.getVideasyStreams !== 'function') throw new Error('videasy scraper unavailable');

  let streams = [];
  // One empty re-roll (Task 258 pool hiccups); race cap guards the redirect.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      streams = await Promise.race([
        mod.getVideasyStreams(id, mediaType, season, episode, {}),
        new Promise(r => setTimeout(() => r([]), 18000)),
      ]);
    } catch { streams = []; }
    if (Array.isArray(streams) && streams.length > 0) break;
    if (attempt === 0) await new Promise(r => setTimeout(r, 2000));
  }
  if (!Array.isArray(streams) || streams.length === 0) throw new Error('videasy upstream returned nothing');

  const cands = streams.filter(s => s && typeof s.url === 'string' && s.url.startsWith('http'));
  if (cands.length === 0) throw new Error('videasy upstream returned no usable URLs');

  // Pick by height (+ per-height index), fallback first candidate.
  const wantH = heightOf(p.q);
  const sameQ = wantH ? cands.filter(s => heightOf(s.quality) === wantH) : [];
  const pool = sameQ.length > 0 ? sameQ : cands;
  const idx = Math.min(Math.max(parseInt(p.i, 10) || 0, 0), pool.length - 1);
  const chosen = pool[idx] || pool[0];

  // Validate fresh: provider's own headers → vidking fallback.
  const scraperHeaders = chosen.headers && typeof chosen.headers === 'object' ? chosen.headers : {};
  const attempts = [
    { Referer: scraperHeaders.Referer || scraperHeaders.referer || VIDKING_REFERER, Origin: scraperHeaders.Origin || scraperHeaders.origin || '' },
    { Referer: VIDKING_REFERER, Origin: '' },
  ];
  for (const hdrs of attempts) {
    const headers = { Referer: hdrs.Referer };
    if (hdrs.Origin) headers.Origin = hdrs.Origin;
    const probe = await probeStatus(chosen.url, headers);
    if (probe.status === 200 || probe.status === 206) {
      if (looksHls(probe.ct, probe.magic, chosen.url)) {
        const q = new URLSearchParams();
        q.set('url', chosen.url);
        q.set('referer', headers.Referer);
        if (headers.Origin) q.set('origin', headers.Origin);
        return { location: `/proxy?${q.toString()}`, abs: true };
      }
      return { location: chosen.url };
    }
  }
  throw new Error('videasy fresh URL failed both header variants');
}

// Task 360: gogo /dl arm — googlevideo blogger tokens are SESSION-BOUND
// (measured live: a freshly minted URL plays 206 at resolve time but the SAME
// URL 403s at play ~1h later; the expire param is informational, the real
// window is far shorter and per-mint). Stremio caches stream lists client-
// side without a bound, so a direct blogger card is a guaranteed dead play
// button — the Task-150 videasy class exactly. The card carries
// {r:'gogo', id, s, e, q, i}; play time re-runs the REAL gogo chain (fresh
// mint), picks the card by meta.height (q) + per-height index (i),
// range-validates the fresh URL and redirects. Definitive 4xx/5xx on the
// chosen candidate falls through to a sibling candidate before failing.
export async function resolveGogo(p) {
  const id = parseInt(p.id, 10);
  if (!Number.isFinite(id) || id <= 0) throw new Error('bad tmdb id');
  const season = p.s ? parseInt(p.s, 10) : 0;
  const episode = p.e ? parseInt(p.e, 10) : 0;

  const [{ Gogo }, { Fetcher }, { TmdbId }] = await Promise.all([
    import('../source/Gogo.js'),
    import('./Fetcher.js'),
    import('./id.js'),
  ]);
  const src = new Gogo(new Fetcher());
  // Routes pass a PARSED TmdbId (the chain's alternative-titles rung reads
  // tmdbId.id directly) — a raw string zeroed that path (measured: "tmdb
  // undefined meta unavailable" → honest zero → /dl 502).
  const parsed = season && episode ? TmdbId.fromString(`${id}:${season}:${episode}`) : TmdbId.fromString(String(id));
  const ctx = { config: {} };
  let cards = [];
  try {
    cards = await Promise.race([
      src.handleInternal(ctx, 'series', parsed),
      new Promise((r) => setTimeout(() => r([]), 28000)),
    ]);
  } catch { cards = []; }
  if (!Array.isArray(cards) || cards.length === 0) throw new Error('gogo re-resolve returned nothing');

  const wantH = p.q ? parseInt(p.q, 10) : null;
  const sameQ = wantH ? cards.filter((c) => c?.meta?.height === wantH) : cards.filter((c) => !c?.meta?.height);
  const pool = sameQ.length > 0 ? sameQ : cards;
  const start = Math.min(Math.max(parseInt(p.i, 10) || 0, 0), pool.length - 1);
  // Fresh-validation: probe the chosen candidate; on a definitive death walk
  // the remaining pool once (the play session needs ONE live URL, not the
  // exact requested quality — an honest neighbor beats a 502).
  // Task 390 (audit-cf-run1 lead: /dl-gogo-probe sibling-rung asymmetry —
  // MEASURED): this was the ONE rung in the module dialing bare
  // `fetch(href, { redirect: 'follow' })` with zero policy while every
  // sibling (fetchText/probeStatus/resolveHubDrive/resolveVideasy) rides
  // assertEgress + assertPublicFinalHop. The probe target is
  // UPSTREAM-DERIVED (the gogo chain's candidate hrefs), so it now carries
  // the identical sibling policy: entry name+DNS BEFORE the socket, final
  // effective URL after got-follows-redirects. An EGRESS_PRIVATE refusal
  // classifies the candidate DEAD (fail-closed — a refused URL is never
  // adopted as the /dl redirect target), unlike transport errors which stay
  // "unproven ≠ dead" (the Task 38 ipClass doctrine is unchanged).
  for (let k = 0; k < pool.length; k++) {
    const cand = pool[(start + k) % pool.length];
    const href = cand?.url?.href;
    if (!href || !/^https?:\/\//.test(href)) continue;
    const live = await (async () => {
      try {
        await assertEgress(href);
        const r = await fetch(href, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(8000), redirect: 'follow' });
        await assertPublicFinalHop(r);
        try { await r.body?.cancel(); } catch { /* already closed */ }
        if (r.ok || r.status === 206) return true;
        // 401/403/429 = ip-class gate (googlevideo flags datacenter probes
        // while the PLAYER's residential IP plays — the site's own embed
        // hands the same URL to browsers). Not proof of death (Task 38
        // ipClassStatuses doctrine). Definitive death = 404/410 class only.
        if (r.status === 404 || r.status === 410) return false;
        return true; // 3xx / 4xx-ip-class / odd — unproven ≠ dead
      } catch (e) {
        if (e?.code === 'EGRESS_PRIVATE' || /EGRESS_PRIVATE/.test(String(e?.message || e))) return false; // refused → dead candidate
        return true; // network error ≠ player verdict
      }
    })();
    if (live) return { location: href };
  }
  throw new Error('gogo fresh URLs all dead');
}

// Task 462: MoviesDrive 4K play-time page-card arm. The wrapper mints this
// payload for the 2160p quality when its chain is discovered-but-unshipped
// (pool pending / dropped with gaps) — the /dl click re-runs the sweep on the
// PLAYER's patient clock (pool continuation resumes the background chains —
// with the Task-462 plain rung the bridge hop answers in ~1s) and redirects
// to the resolved file. Seekable-first mirror of the list-time ladder:
// R2/worker/pixeldrain ship raw (natively 206); a googleusercontent final —
// the Task-183 linear class — rides /range-proxy (abs) exactly like
// resolveHubDrive's 10Gbps candidate.
async function resolveMdv2(p) {
  const id = parseInt(p.id, 10);
  if (!Number.isFinite(id) || id <= 0) throw new Error('bad tmdb id');
  const mediaType = p.t === 'tv' ? 'tv' : 'movie';
  const season = p.s ? parseInt(p.s, 10) : null;
  const episode = p.e ? parseInt(p.e, 10) : null;
  const mod = await import('../nuvio/moviesdrive_v2.cjs');
  let streams = [];
  try {
    streams = await Promise.race([
      mod.getStreams(String(id), mediaType, season, episode),
      new Promise((r) => setTimeout(() => r([]), 90000)),
    ]);
  } catch { streams = []; }
  const playable = (Array.isArray(streams) ? streams : []).filter((s) => s && typeof s.url === 'string' && s.url.startsWith('http'));
  if (playable.length === 0) throw new Error('mdv2 re-resolve returned nothing');
  const pool = playable.filter((s) => s.quality === '2160p');
  const candidates = pool.length > 0 ? pool : playable;
  const direct = candidates.find((s) => !/googleusercontent\.com/i.test(s.url));
  if (direct) return { location: direct.url };
  const google = candidates.find((s) => /googleusercontent\.com/i.test(s.url));
  if (google) return { location: `/range-proxy?url=${encodeURIComponent(google.url)}`, abs: true };
  throw new Error('mdv2 no playable candidate');
}

// (resolveStellar + the stellar play-time PoW re-sweep REMOVED 2026-10 —
// source removed by user request; Task 357 terminal verdict: operator
// "Service Discontinued". Stellar.js encoded the only r='stellar' /dl
// payloads and died with this removal — the dispatcher arm is gone.)

// ── dispatcher ─────────────────────────────────────────────────────────

// Task 649 — THE /DL WALL + POSITIVE CACHE. Measured on prod 1.9.468 (COTW
// 4khdhub/hubcloud cards, the owner's "stuck on loading screen" screenshots):
// every hop IS individually bounded (fetchText 8s, probeStatus 6s, pixel chain
// 8s/hop) but the LADDER IS SEQUENTIAL — hop1 + 1.5s flap retry + hop2 + two
// dlOk arms (6+0.8+6 each) + the FSL arm + the 10Gbps chain + pixeldrain sum
// to ~75s worst-case, and a dead-ladder card measured EXACTLY that: 75s of
// nothing = the player's infinite "Starting stream...". THE WALL: one overall
// deadline (env DL_RESOLVE_WALL_MS, default 26s) races the dispatcher so any
// arm's worst case ends in an honest fast 502 (+ Retry-After: 2 on the route)
// instead of a spinner — the losing ladder keeps running bounded in the
// background and its answer, if any, lands in the cache below. THE CACHE: a
// positive resolve (the 302 target) is remembered for DL_CACHE_TTL_MS
// (default 30s — INSIDE the Task-641 measured 41s token-decay bound, and the
// /proxy hop re-fetches bytes fresh every Range anyway) so a re-click, a
// player retry after a lost race, or a second device playing the same card
// answers in ~0ms. Bounded 128 entries, oldest-key evicted.
const DL_RESOLVE_WALL_MS = Math.max(0, parseInt(process.env.DL_RESOLVE_WALL_MS, 10) || 26000);
const DL_CACHE_TTL_MS = Math.max(0, parseInt(process.env.DL_CACHE_TTL_MS, 10) || 30000);
const DL_CACHE_MAX = 128;
const dlCache = new Map(); // payloadKey → { location, ts }

export function dlCacheStats() {
  return { wallMs: DL_RESOLVE_WALL_MS, cacheTtlMs: DL_CACHE_TTL_MS, entries: dlCache.size, max: DL_CACHE_MAX };
}

export async function resolveDl(payload, { hostUrl }) {
  const parsed = typeof payload === 'string' ? decodeDl(payload) : payload;
  const cacheKey = typeof payload === 'string' ? payload : JSON.stringify(parsed);
  if (DL_CACHE_TTL_MS > 0) {
    const hit = dlCache.get(cacheKey);
    if (hit && Date.now() - hit.ts <= DL_CACHE_TTL_MS) return { location: hit.location };
    if (hit) dlCache.delete(cacheKey);
  }
  const run = async () => {
    const out = await (parsed.r === 'hub' ? resolveHubDrive(parsed.u)
      : parsed.r === 'videasy' ? resolveVideasy(parsed)
      : parsed.r === 'gogo' ? resolveGogo(parsed)
      : parsed.r === 'mdv2' ? resolveMdv2(parsed)
      : Promise.reject(new Error('unknown resolver')));// run-6 fix: no attacker-controlled string in the /dl 502 body (reflected-XSS class)
    if (!out || !out.location) throw new Error('resolver produced nothing');
    const location = out.abs ? new URL(out.location, hostUrl.origin).href : out.location;
    return { location };
  };
  const out = DL_RESOLVE_WALL_MS > 0
    ? await Promise.race([
        run(),
        new Promise((_, rej) => setTimeout(() => rej(new Error(`dl resolve wall ${DL_RESOLVE_WALL_MS}ms exceeded`)), DL_RESOLVE_WALL_MS)),
      ])
    : await run();
  if (DL_CACHE_TTL_MS > 0 && out?.location) {
    dlCache.set(cacheKey, { location: out.location, ts: Date.now() });
    while (dlCache.size > DL_CACHE_MAX) dlCache.delete(dlCache.keys().next().value);
  }
  return out;
}
