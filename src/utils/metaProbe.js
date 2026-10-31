// src/utils/metaProbe.js
// ─── Task 137: REAL stream-metadata probe (universal, fail-open) ────────────
//
// The enrich layer (StreamResolver.enrichMeta) parses metadata that sources
// STASH IN TITLES. But every source also provides metadata the title never
// carries — and future sources provide it automatically because this module
// reads it straight from the stream itself:
//
//   • HLS master playlists (#EXT-X-STREAM-INF) — the authoritative
//     BANDWIDTH / AVERAGE-BANDWIDTH, RESOLUTION=WxH and CODECS="…"
//     attributes per variant.
//   • Direct files (.mp4/.mkv/…) — the real byte size from a 1-byte Range
//     request (Content-Range total), so {stream.size} is the file's true
//     size instead of a title parse.
//
// CONTRACT (mirrors enrichMeta):
//   • Fill ONLY fields the source didn't provide — never overwrite.
//   • Never touch the URL, format or playability of any stream.
//   • Fail-open everywhere: any error/timeout/garbage → that probe is
//     skipped, the card keeps whatever it had. No probe result can ever
//     break a stream.
//   • Bounded: per-probe deadline + concurrency cap + overall window, so
//     the /stream response budget is never blown.
//
// No source-id lists, no per-source hacks — a stream URL is the only input,
// so every current and future source gets this for free.

const PROBE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// A master-playlist response larger than this is not something we parse
// (variants live in the first KBs; a huge body is an error page / abuse).
const MAX_MANIFEST_BYTES = 192 * 1024;

// Candidates probed per resolve. Task 302: raised 24 → 96 — the probe phase
// is wall-clock bounded (windowMs + per-probe deadline + concurrency 6), so
// the WINDOW is the latency and work bound; the cap is only a backstop.
// Measured on prod (v1.9.88): a 99-card resolve had ~60 HLS candidates from
// early-settling sources alone, so the 24-slot cap gave late-settling
// sources (anichan, ~14s) ZERO slots — 0 speed lines despite masters
// answering in <600ms. With the source-interleaved order below, a raised cap
// lets the window sweep breadth-first across sources (cache hits fill free,
// misses run until the window closes — unchanged latency).
const MAX_CANDIDATES = 96;
const CONCURRENCY = 10;
// Task 302: round-robin cursor — advances once per candidatesFor() call so
// consecutive resolves rotate which source's HLS cards enter the probe slice.
let _rrCursor = 0;
const PER_PROBE_TIMEOUT_MS = 3000;

// Direct-file extensions that carry a meaningful Content-Length total.
const DIRECT_FILE_RE = /\.(mp4|m4v|mkv|avi|ts|webm|mov)(?:$|\?)/i;

function fetchWithTimeout(url, { headers = {}, timeoutMs = PER_PROBE_TIMEOUT_MS, signal = null, range = true } = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error('probe timeout')), Math.max(250, timeoutMs));
  // Chain an external signal (window expiry) into the per-probe one.
  let external = null;
  if (signal) {
    if (signal.aborted) ac.abort(new Error('window closed'));
    else {
      external = () => ac.abort(new Error('window closed'));
      signal.addEventListener('abort', external, { once: true });
    }
  }
  return _fetchWithPolicy(url, { headers, timeoutMs, range, ac, timer, external, signal });
}

// r19 audit fix (security F2): the probes ran RAW `fetch` with
// redirect:'follow' and ZERO egress policy — the only fetch sink in the
// codebase without one. Probe URLs come from extractor-parsed upstream
// listings, so a poisoned page could point the server at internal hosts.
// Same contract as every other sink: public-name check + DNS re-check at
// entry, final-hop re-check after redirects. Probes remain strictly
// fill-if-missing: policy failures just kill the probe.
import { createRequire as _cr } from 'module';
const _egress = _cr(import.meta.url)('./egress-guard.cjs');
async function _fetchWithPolicy(url, { headers, timeoutMs, range, ac, timer, external, signal }) {
  try {
    const u = new URL(url);
    if (!_egress.isPublicHttpUrl(u)) {
      const err = new Error('probe target refused by egress policy');
      err.code = 'EGRESS_PRIVATE';
      throw err;
    }
  } catch (e) {
    if (e?.code === 'EGRESS_PRIVATE') { clearTimeout(timer); if (external) signal?.removeEventListener('abort', external); throw e; }
    /* malformed URL — the fetch below fails on its own */
  }
  try {
    await _egress.assertPublicDns(new URL(url).hostname);
  } catch (e) {
    clearTimeout(timer);
    if (external) signal?.removeEventListener('abort', external);
    if (e?.code === 'EGRESS_PRIVATE') throw e;
    /* DNS failure is the fetch's problem, not a policy block */
  }
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    signal: ac.signal,
    headers: {
      'User-Agent': PROBE_UA,
      Accept: '*/*',
      // Range by default: direct-file probes get a 206 + Content-Range with
      // ONE byte of body. Manifest probes send NO Range — CDNs that honor
      // byte ranges on playlists (e.g. Apple's) would return a truncated
      // "#E" body instead of the full manifest.
      ...(range ? { Range: 'bytes=0-1' } : {}),
      ...headers,
    },
  }).finally(() => {
    clearTimeout(timer);
    if (external) signal?.removeEventListener('abort', external);
  });
  // Final-hop re-check (undici exposes the post-redirect URL on response.url).
  try {
    _egress.assertPublicResponseUrl(res);
    if (res?.url) await _egress.assertPublicDns(new URL(res.url).hostname);
  } catch (e) {
    if (e?.code === 'EGRESS_PRIVATE') {
      try { await res.body?.cancel(); } catch { /* already closed */ }
      throw e;
    }
    /* missing/malformed final url or DNS hiccup — connection already proved reachability */
  }
  return res;
}

// Pull a readable string out of a fetch Response without buffering the whole
// body (manifests are small; direct-file probes must NOT read the body).
async function readCappedText(res, capBytes) {
  const len = Number(res.headers?.get('content-length') || 0);
  if (len > capBytes) { try { res.body?.cancel().catch(() => {}); } catch {} return null; } // Task 189: release the socket
  const reader = res.body?.getReader?.();
  if (!reader) return null;
  const chunks = [];
  let total = 0;
  try {
    while (total < capBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
      if (total > capBytes) break;
    }
  } catch { /* partial manifest is still parseable below */ }
  try { await reader.cancel().catch(() => {}); } catch { /* noop */ }
  return Buffer.concat(chunks).subarray(0, capBytes).toString('utf8');
}

// CODECS="hvc1.2.4.L153.B0,mp4a.40.2" → the first entry is the video codec.
function codecFromCodecsAttr(codecs) {
  if (!codecs) return null;
  const first = String(codecs).split(',')[0]?.trim().toLowerCase() || '';
  if (!first) return null;
  if (/^(hvc1|hev1|h265|x265|vp09|av01)/.test(first)) {
    if (first.startsWith('av01')) return 'AV1';
    return 'HEVC';
  }
  if (/^(avc1|h264|x264|vp08)/.test(first)) return 'AVC';
  return null;
}

// Task 285 — the SECOND CODECS entry is the AUDIO codec. Task 285 (user:
// "audios quality … which they have but are not getting or showing"): HLS
// manifests declare it on every master playlist; map the RFC-6381 OTT-1
// codec strings to the same display names enrichMeta's title parse uses.
//   mp4a.40.2 (AAC-LC) / .5 (HE-AAC) / .29 (HE-AACv2) / mhm1+ (xHE-AAC) → AAC
//   ec-3 (E-AC-3) → DD+   ac-3 (AC-3) → DD   opus → Opus   fLaC → FLAC
function audioCodecFromCodecsAttr(codecs) {
  if (!codecs) return null;
  const parts = String(codecs).split(',');
  // First entry that is NOT the video codec family — some manifests list
  // audio first or omit video entirely.
  for (const raw of parts) {
    const p = String(raw).trim().toLowerCase();
    if (!p || /^(hvc1|hev1|h265|x265|vp09|av01|avc1|h264|x264|vp08)/.test(p)) continue;
    if (/^mp4a\.40\./.test(p) || /^mhm1/.test(p)) return 'AAC';
    if (/^ec-3$/.test(p)) return 'DD+';
    if (/^ac-3$/.test(p)) return 'DD';
    if (/^opus$/.test(p)) return 'Opus';
    if (/^flac$/.test(p)) return 'FLAC';
  }
  return null;
}

// Task 285 — multi-language audio metadata from the master playlist's
// #EXT-X-MEDIA:TYPE=AUDIO groups (LANGUAGE="en" NAME="English" CHANNELS="2",
// DEFAULT=YES). Multi-audio HLS manifests literally carry every language the
// stream ships — this is the user's "multi languages metadata which they have
// but are not getting". Returns [{lang, name, channels, isDefault}].
function parseHlsAudioGroups(body) {
  if (typeof body !== 'string' || !body.includes('#EXT-X-MEDIA')) return [];
  const groups = [];
  for (const line of body.split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('#EXT-X-MEDIA:')) continue;
    const attrs = t.slice('#EXT-X-MEDIA:'.length);
    if (!/(^|,)TYPE=AUDIO/i.test(attrs)) continue;
    const lang = /(?:^|,)LANGUAGE="([^"]*)"/i.exec(attrs)?.[1] || null;
    const name = /(?:^|,)NAME="([^"]*)"/i.exec(attrs)?.[1] || null;
    const chRaw = /(?:^|,)CHANNELS="([^"]*)"/i.exec(attrs)?.[1] || null;
    const channels = (() => {
      if (!chRaw) return null;
      // "2", "6", "8", or the RFC form "2/6" — the highest surface wins so
      // the card shows what the rendition can deliver.
      const nums = chRaw.split('/').map((n) => parseInt(n, 10)).filter(Number.isFinite);
      if (!nums.length) return null;
      const n = Math.max(...nums);
      return n >= 8 ? '7.1' : n >= 6 ? '5.1' : n > 2 ? String(n) : '2.0';
    })();
    const isDefault = /(?:^|,)DEFAULT=YES/i.test(attrs);
    if (!lang && !name) continue;
    groups.push({ lang, name, channels, isDefault });
  }
  return groups;
}

// Task 285 — map audio-group ISO codes into the card's countryCodes alphabet
// (same table buildTitle's flag renderer consumes). `findCountryCodes` is
// imported by StreamResolver — here keep a local minimal mapping to avoid a
// new import cycle: the resolver's languageFromCountryCode works on the SAME
// codes, so pass the raw 2-letter ISO through and let the resolver's existing
// table render it. Groups without a LANGUAGE attr fall back to their NAME via
// a tiny word-scan (the resolver also parses names, so duplication is bounded).
function audioLangCodesFromGroups(groups) {
  if (!Array.isArray(groups)) return [];
  const codes = new Set();
  for (const g of groups) {
    if (g?.lang && /^[a-z]{2,3}(-|$)/i.test(g.lang)) codes.add(g.lang.split('-')[0].toLowerCase());
  }
  return [...codes];
}

function audioChannelsFromGroups(groups) {
  if (!Array.isArray(groups) || !groups.length) return null;
  // The DEFAULT group describes what the player actually falls back to;
  // otherwise the richest group (what the rendition can deliver).
  const dflt = groups.find((g) => g.isDefault && g.channels);
  if (dflt) return dflt.channels;
  const withCh = groups.filter((g) => g.channels);
  if (!withCh.length) return null;
  const order = ['7.1', '5.1', '2.0'];
  for (const label of order) if (withCh.some((g) => g.channels === label)) return label;
  return withCh[0].channels;
}

// Parse a (master) playlist body into variant entries.
// Returns [] when the body is a MEDIA playlist (no #EXT-X-STREAM-INF) —
// probing a variant playlist yields nothing and that's fine.
function parseHlsVariants(body) {
  if (typeof body !== 'string' || !body.includes('#EXT-X-STREAM-INF')) return [];
  // NOTE: intentionally unchanged return shape (array of variant objects) —
  // task137_e2e asserts it. Audio groups parse separately (parseHlsAudioGroups).
  const variants = [];
  const lines = body.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const attrs = line.slice('#EXT-X-STREAM-INF:'.length);
    const bw = Number(/(?:^|,)(?:AVERAGE-BANDWIDTH|BANDWIDTH)=([0-9.]+)/i.exec(attrs)?.[1]);
    const avgBw = Number(/(?:^|,)AVERAGE-BANDWIDTH=([0-9.]+)/i.exec(attrs)?.[1]);
    const res = /(?:^|,)RESOLUTION=(\d{2,5})x(\d{2,5})/i.exec(attrs);
    const codecs = /(?:^|,)CODECS=("([^"]*)"|[^,]*)/i.exec(attrs)?.[2] || null;
    // The variant URI is the next non-empty, non-comment line.
    let uri = null;
    for (let j = i + 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (!t || t.startsWith('#')) continue;
      uri = t;
      break;
    }
    variants.push({
      bandwidth: Number.isFinite(bw) && bw > 0 ? bw : (Number.isFinite(avgBw) && avgBw > 0 ? avgBw : null),
      avgBandwidth: Number.isFinite(avgBw) && avgBw > 0 ? avgBw : null,
      height: res ? parseInt(res[2], 10) : null,
      codecs: codecs || null,
      uri,
    });
  }
  return variants;
}

// Probe an HLS stream: only a MASTER playlist carries variant metadata.
// Task 285: the SAME manifest body also carries the audio groups — return
// both so one fetch serves bandwidth/height/codec AND audio
// languages/channels/codec. Returns null for media playlists / unreachable.
async function probeHlsVariants(url, timeoutMs, windowSignal, probeHeaders = null) {
  const res = await fetchWithTimeout(url, { timeoutMs, signal: windowSignal, range: false, ...(probeHeaders ? { headers: probeHeaders } : {}) });
  if (!res.ok || (res.status !== 200 && res.status !== 206)) {
    // Task 189: cancel — the 403/404 gate-page class is the COMMON outcome
    // here; leaving those bodies unread pins one undici socket per probe.
    try { res.body?.cancel().catch(() => {}); } catch {}
    return null;
  }
  const body = await readCappedText(res, MAX_MANIFEST_BYTES);
  if (!body) return null;
  const variants = parseHlsVariants(body);
  if (!variants.length) return null; // media playlist → nothing to learn
  const audioGroups = parseHlsAudioGroups(body);
  return { variants, audioGroups };
}

// Task 285 — audio-side meta from the probed manifest groups.
function hlsAudioMeta(audioGroups, codecsAttr) {
  const out = {};
  const ac = audioCodecFromCodecsAttr(codecsAttr);
  if (ac) out.audioCodec = ac;
  if (!Array.isArray(audioGroups) || !audioGroups.length) return Object.keys(out).length ? out : null;
  const langs = audioLangCodesFromGroups(audioGroups);
  if (langs.length) out.audioLangCodes = langs;
  const ch = audioChannelsFromGroups(audioGroups);
  if (ch) out.audioChannels = ch;
  return Object.keys(out).length ? out : null;
}

// Pick the variant closest to what the card claims; otherwise the top
// rendition (players auto-select the highest variant on master URLs, so
// the top one is what actually plays).
function hlsMetaFromVariants(variants, preferHeight) {
  if (!Array.isArray(variants) || !variants.length) return null;
  const withHeight = variants.filter((v) => v.height);
  let pick = null;
  if (preferHeight && withHeight.length) {
    pick = withHeight.reduce((best, v) =>
      Math.abs(v.height - preferHeight) < Math.abs(best.height - preferHeight) ? v : best);
  }
  if (!pick) {
    pick = variants.reduce((best, v) =>
      (v.avgBandwidth || v.bandwidth || 0) > (best.avgBandwidth || best.bandwidth || 0) ? v : best);
  }
  if (!pick) return null;

  const out = {};
  if (pick.height && Number.isFinite(pick.height)) out.height = pick.height;
  const bw = pick.avgBandwidth || pick.bandwidth;
  if (bw && Number.isFinite(bw) && bw > 0) out.bandwidth = Math.round(bw);
  const codec = codecFromCodecsAttr(pick.codecs);
  if (codec) out.codec = codec;
  // Task 285: hand the RAW codecs attr to the audio-side mapper — the audio
  // codec lives in the SAME attr's second entry.
  if (pick.codecs) out.codecsAttr = pick.codecs;
  return Object.keys(out).length ? out : null;
}

// Probe a direct file's true byte size via a 1-byte Range request.
// The body is aborted immediately after headers — never downloaded.
//
// "Only real metadata" guards: an error page served with 200 + a small
// Content-Length (or a bogus Content-Range total) must never become a card
// size. Adopt the total only when it looks like an actual video file:
// ≥ MIN_DIRECT_BYTES and a non-text Content-Type.
const MIN_DIRECT_BYTES = 8 * 1024 * 1024;

function looksLikeVideoContentType(res) {
  const ct = String(res.headers?.get('content-type') || '').toLowerCase();
  if (!ct || ct.startsWith('video/') || ct.includes('octet-stream') || ct.includes('mpegurl')) return true;
  return !/^text\/|html|json|xml/.test(ct);
}

// Task 416c — the SNIFF. A manifest served without a .m3u8-shaped URL (cinecat's
// zstream ?payload= relays, API-playlist routes) carries NO usable byte size,
// but its body is a master playlist with REAL BANDWIDTH/RESOLUTION/CODECS.
// Parse it from the same single request instead of voiding it on the 8MB guard.
function parseSniffedManifest(body) {
  if (typeof body !== 'string' || !body.includes('#EXTM3U')) return null;
  const variants = parseHlsVariants(body);
  if (!variants.length) return null; // media playlist → nothing to learn
  return { hls: { variants, audioGroups: parseHlsAudioGroups(body) } };
}

async function probeDirectFileSize(url, timeoutMs, windowSignal, probeHeaders = null) {
  let res = await fetchWithTimeout(url, { timeoutMs, signal: windowSignal, ...(probeHeaders ? { headers: probeHeaders } : {}) });
  // Task 285b: some CDNs answer byte-range requests with 428 (Precondition
  // Required) while serving plain GETs normally — vidlink's bcdn measured 428
  // on EVERY request from datacenter egress, other hosts may range-gate only.
  // Retry once WITHOUT the Range header and fall through to the 200+
  // Content-Length path (body still cancelled immediately).
  if (res.status === 428) {
    try { await res.body?.cancel?.(); } catch { /* noop */ }
    res = await fetchWithTimeout(url, { timeoutMs, signal: windowSignal, range: false, ...(probeHeaders ? { headers: probeHeaders } : {}) });
  }
  try {
    // Task 416c sniff (BEFORE the video-content-type guard — mpegurl IS a
    // "video" content-type to looksLikeVideoContentType, but a tiny manifest
    // body can never satisfy MIN_DIRECT_BYTES, so the old path silently voided
    // every wrapped-relay master). A small mpegurl response is read capped and
    // parsed: real bandwidth/resolution/codec from ONE request.
    const ct = String(res.headers?.get('content-type') || '').toLowerCase();
    const declaredLen = Number(res.headers?.get('content-length') || 0);
    if (ct.includes('mpegurl') && (!declaredLen || declaredLen <= MAX_MANIFEST_BYTES)) {
      const body = await readCappedText(res, MAX_MANIFEST_BYTES);
      return parseSniffedManifest(body);
    }
    if (!looksLikeVideoContentType(res)) return null;
    if (res.status === 206) {
      const cr = res.headers?.get('content-range') || '';
      const total = Number(/\/(\d+)\s*$/.exec(cr)?.[1]);
      if (Number.isFinite(total) && total >= MIN_DIRECT_BYTES) return { bytes: total };
      return null;
    }
    if (res.status === 200) {
      // Server ignored the Range header. Content-Length is still the real
      // file size — abort the body before it downloads.
      const total = Number(res.headers?.get('content-length') || 0);
      if (Number.isFinite(total) && total >= MIN_DIRECT_BYTES) return { bytes: total };
      // Task 416c: a small/unknown-length 200 with a video-ish content-type
      // can still be a manifest (some CDNs serve text/plain masters). Sniff a
      // 4KB head — bounded, body cancelled in the finally below either way.
      const body = await readCappedText(res, 4096);
      return parseSniffedManifest(body);
    }
    return null;
  } finally {
    try { await res.body?.cancel?.(); } catch { /* noop */ }
  }
}

// Some sources hand back the addon's own /proxy(…)?url=<encoded> URL (the
// card loop builds those). For probing, the INNER target is the real stream.
function unwrapProxiedUrl(href) {
  try {
    const u = new URL(href);
    if (!/\/(range-)?proxy(\?|$|\/)/.test(u.pathname)) return href;
    const inner = u.searchParams.get('url');
    if (inner && /^https?:\/\//i.test(inner)) return inner;
  } catch { /* keep original */ }
  return href;
}

// Task 416c — is this the ADDON'S OWN /dl/<payload> card URL (playtime law:
// re-resolved fresh at play time, never probed)? The payload segment is
// base64url JSON {r,u} — decoding and checking the SHAPE is the discriminator,
// because upstream hosts legitimately use /dl/ paths of their own (measured:
// desiflix's herokuapp /dl/<opaque-token> direct files must STILL be probed;
// the first-cut path-prefix regex silently voided them). An opaque token fails
// JSON.parse → not self-routed → probe it.
function isSelfDlPayload(href) {
  try {
    const u = new URL(href);
    const m = /^\/dl\/([A-Za-z0-9_-]+)$/.exec(u.pathname);
    if (!m) return false;
    const json = JSON.parse(Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return !!(json && typeof json === 'object' && typeof json.u === 'string' && /^https?:/i.test(json.u));
  } catch { return false; }
}

// ── Probe-result cache (per stream URL) ─────────────────────────────────
// resolve() rebuilds its urlResults on EVERY request (warm requests included),
// so without a cache the same manifests would be re-fetched per request.
// Results (including failures) are cached per target URL.
// Task 416c (user: "make every source return with sizes and bitrates"):
// a probe result is a property of the URL, not of the moment — a file's byte
// size NEVER changes and a master playlist's BANDWIDTH is as static as the
// content it serves — so positives now cache 12h (was 10min). The cache key
// is the resolved stream URL itself, so short-lived-token sources (atlantic,
// movielinkbd…) rotate keys every resolve and re-probe naturally; nothing
// stale can attach to a live card. Negatives 60s → 3min: a dead/429ing host
// is retried soon but stops being hammered on EVERY resolve of the same
// title. Map raised 600 → 4000 entries (each entry is a tiny object;
// ~4000 × <300B ≈ ~1MB) so a busy instance doesn't LRU-thrash its coverage
// — the whole point is that coverage ACCUMULATES across opens.
const POSITIVE_TTL_MS = 12 * 60 * 60 * 1000;
const NEGATIVE_TTL_MS = 3 * 60 * 1000;
const PROBE_CACHE_MAX = 4000;
const probeCache = new Map(); // url → { ts, data } (data = object or null)

function cacheGet(url) {
  const e = probeCache.get(url);
  if (!e) return undefined;
  const ttl = e.data ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS;
  if (Date.now() - e.ts > ttl) { probeCache.delete(url); return undefined; }
  return e.data;
}
function cachePut(url, data) {
  if (probeCache.size >= PROBE_CACHE_MAX) {
    const oldest = probeCache.keys().next().value;
    if (oldest) probeCache.delete(oldest);
  }
  probeCache.set(url, { ts: Date.now(), data });
}

// Task 298: the stream's OWN request headers (Referer/UA the source said the
// CDN demands — nuvioReferer/nuvioUserAgent/nuvioOrigin in meta, or the
// extractor's requestHeaders on the urlResult). The probe asks the same host
// the player will fetch, with the same headers — gated CDNs (hubcloud-family
// Referer gates) then answer the probe like they answer the player. Absent
// headers → null → the bare PROBE_UA request exactly as before (fill-only).
function probeHeadersFor(r) {
  const meta = r?.meta || {};
  const rh = r?.requestHeaders || {};
  const referer = meta.nuvioReferer || rh.Referer || rh.referer;
  const ua = meta.nuvioUserAgent || rh['User-Agent'] || rh['user-agent'];
  const origin = meta.nuvioOrigin || rh.Origin || rh.origin;
  const headers = {};
  if (referer) headers.Referer = String(referer).slice(0, 300);
  if (ua) headers['User-Agent'] = String(ua).slice(0, 300);
  if (origin) headers.Origin = String(origin).slice(0, 300);
  return Object.keys(headers).length ? headers : null;
}

// Choose probe targets for a batch of enriched urlResults.
function candidatesFor(results) {
  // Task 298 (user: "most of all sources are not returning metadata, even if
  // they have they're not showing sizes"): the capped candidate list used to
  // take streams in RESOLVE-COMPLETION order, so the 24 slots were diluted
  // across ~40 HLS embed cards (which can only add bandwidth/codec — fields
  // the title parse mostly already has) while DIRECT-FILE cards — the only
  // streams where a TRUE size is obtainable (1-byte Range → Content-Range
  // total) — often fell outside the cap entirely (measured: 20/82 cards
  // carried size; persianstremio's 13 direct .mkv cards got 0). Direct-file
  // candidates now fill the cap FIRST (stable order preserved), HLS second.
  // Same cap, same window, same cache — zero latency change; the probe
  // budget just lands where it can actually add what templates render.
  // Task 416c (user: "make every sources return with sizes and bitrates"):
  //   • /dl/<payload> cards are NEVER probed — /dl re-resolves the upstream
  //     chain FRESH at play time (playtime law, Task 150), so a probe would
  //     mint real hub walks per resolve against upstream rate limits for a
  //     size figure that belongs to a URL the player will never see.
  //   • The UN-CLASSED remainder (Format.unknown cards: cinecat's zstream
  //     ?payload= relays, workers.dev /d/ links, API-playlist routes — URL
  //     shapes with no .mp4/.mkv/.m3u8 evidence) joins the size-seeker half
  //     with kind 'unknown' and the SNIFF probe: a manifest body yields real
  //     bandwidth/resolution/codec, a video body yields real bytes — measured,
  //     never guessed.
  const direct = [];
  const hls = [];
  for (const r of results) {
    if (!r || r.error || !r.url?.href) continue;
    const meta = r.meta || {};
    const href = String(r.url.href || '');
    if (isSelfDlPayload(href)) continue; // Task 416c: playtime law — ONLY the self-routed {r,u} payload form
    const target = unwrapProxiedUrl(href);
    const isHls = r.format === 'hls' || /\.m3u8(?:$|\?)/i.test(target);
    const isDirect = !isHls && (r.format === 'mp4' || DIRECT_FILE_RE.test(target));
    if (isHls) {
      // Real bandwidth/resolution/codec come from the master manifest.
      // Task 285: audio codec/channels/languages ride the SAME manifest, so
      // a card missing those is a probe candidate too (fill-if-missing;
      // the per-URL probe cache keeps warm requests free).
      if (meta.bandwidth == null || meta.height == null || (meta.codec == null && meta.codecs == null)
        || meta.audioCodec == null || meta.audioChannels == null
        || !Array.isArray(meta.countryCodes) || meta.countryCodes.length === 0) {
        hls.push({ r, kind: 'hls', target });
      }
    } else if (isDirect) {
      if (meta.bytes == null && meta.folderSize == null && meta.bandwidth == null) {
        direct.push({ r, kind: 'direct', target });
      }
    } else if (meta.bytes == null && meta.folderSize == null && meta.bandwidth == null) {
      direct.push({ r, kind: 'unknown', target }); // Task 416c: sniff class, size-seeker half
    }
  }
  // Task 302: source-interleave the HLS remainder. The completion-order HLS
  // list let early-settling sources fill the entire cap (prod-measured:
  // anichan's 12 late-settling masters got 0 of 24 slots in a 99-card
  // resolve → 0 speed lines on cards whose masters answer in <600ms).
  // Round-robin one card per source (meta.sourceId) guarantees per-source
  // representation inside the same cap/window — the wall-clock window stays
  // the only latency bound, and the 10-min per-URL cache keeps warm
  // requests free. Direct files stay first (Task 298 doctrine unchanged).
  const bySource = new Map();
  for (const c of hls) {
    const sid = c.r.meta?.sourceId || '';
    if (!bySource.has(sid)) bySource.set(sid, []);
    bySource.get(sid).push(c);
  }
  const groups = [...bySource.values()];
  // Task 302: per-resolve rotation of the group start. The probe window
  // (1.8-3.5s) only completes the first ~15-30 probes, so a FIXED order
  // would probe the same first groups forever and starve the rest.
  // Rotating the round-robin start each call spreads the window across
  // different sources per resolve, and the 10-min per-URL positive cache
  // ACCUMULATES the coverage: after a few opens every reachable source's
  // masters are cached and their cards render speed lines.
  const start = groups.length > 1 ? (_rrCursor++ % groups.length) : 0;
  const rotatedGroups = groups.slice(start).concat(groups.slice(0, start));
  const interleaved = [];
  let added = true;
  while (added) {
    added = false;
    for (const arr of rotatedGroups) {
      if (arr.length) { interleaved.push(arr.shift()); added = true; }
    }
  }
  // Task 302: 1:1 class interleave. Pure direct-first ordering let the direct
  // group fill the head of the miss list on EVERY resolve — prod-measured on
  // a 159-card partial round (the COMMON case: windowMs=1200, ~15-20 probes
  // complete): 40 direct candidates consumed the first 40 slots and NOT ONE
  // HLS card was reached → 0 speed lines on any card, any resolve, even
  // though the same masters answer in <600ms in isolation. Zipping the two
  // classes 1:1 keeps both doctrines honest — sizes AND speeds progress
  // within whatever window the resolve has, with within-class order
  // preserved (direct files keep their Task-298 priority inside their own
  // half; HLS keeps the source-interleave breadth inside the other half).
  const zipped = [];
  const maxLen = Math.max(direct.length, interleaved.length);
  for (let i = 0; i < maxLen; i++) {
    if (i < direct.length) zipped.push(direct[i]);
    if (i < interleaved.length) zipped.push(interleaved[i]);
  }
  return zipped.slice(0, MAX_CANDIDATES);
}

// Merge a probe result into a stream's meta — ONLY missing fields, never
// overwriting what the source (or title parse) already provided.
// Task 217: the probed height also stamps mediaInfoQuality — the quality
// label MEASURED off the stream (HLS RESOLUTION attribute), which
// {stream.mediaInfoQuality} renders. Distinct provenance from
// {stream.resolution}, whose height may come from a title parse.
const heightToQualityLabel = (h) => (h >= 2160 ? '2160p' : h >= 1440 ? '1440p' : h >= 1080 ? '1080p' : h >= 720 ? '720p' : h >= 480 ? '480p' : h >= 360 ? '360p' : null);
function mergeProbeMeta(r, kind, probed) {
  if (!probed) return;
  if (!r.meta) r.meta = {};
  const meta = r.meta;
  if (probed.height != null && meta.height == null) meta.height = probed.height;
  if (probed.height != null && meta.mediaInfoQuality == null) {
    const label = heightToQualityLabel(probed.height);
    if (label) meta.mediaInfoQuality = label;
  }
  if (probed.bandwidth != null && meta.bandwidth == null) meta.bandwidth = probed.bandwidth;
  if (probed.codec != null && meta.codec == null && meta.codecs == null) meta.codec = probed.codec;
  // Task 416c: the unknown (sniffed) class merges bytes exactly like direct —
  // a video-body answer IS the file's true size, whatever shape the URL had.
  if ((kind === 'direct' || kind === 'unknown') && probed.bytes != null && meta.bytes == null) meta.bytes = probed.bytes;
  // Task 285 — audio-side fills (fill-if-missing, same contract):
  if (probed.audioCodec != null && meta.audioCodec == null) meta.audioCodec = probed.audioCodec;
  if (probed.audioChannels != null && meta.audioChannels == null) meta.audioChannels = probed.audioChannels;
  if (Array.isArray(probed.audioLangCodes) && probed.audioLangCodes.length
    && (!Array.isArray(meta.countryCodes) || meta.countryCodes.length === 0)) {
    meta.countryCodes = probed.audioLangCodes;
  }
}

// Public entry: probe a batch of urlResults inside a wall-clock window.
// `windowMs` bounds the WHOLE phase; each probe additionally has its own
// deadline. Results are cached per target URL (positives 10min, negatives
// 60s), so warm requests fill from cache with ZERO network traffic.
// Returns the number of streams whose meta gained real fields.
export async function probeMissingMeta(results, { windowMs = 3000, signal = null } = {}) {
  if (!Array.isArray(results) || results.length === 0) return 0;
  if (!Number.isFinite(windowMs) || windowMs < 1200) return 0; // too tight — skip, fail-open
  const candidates = candidatesFor(results);
  if (!candidates.length) return 0;

  let enriched = 0;
  const apply = (c, probed) => {
    const before = `${c.r.meta?.height}|${c.r.meta?.bandwidth}|${c.r.meta?.codec}|${c.r.meta?.bytes}|${c.r.meta?.audioCodec}|${c.r.meta?.audioChannels}|${(c.r.meta?.countryCodes || []).join(',')}`;
    mergeProbeMeta(c.r, c.kind, probed);
    const after = `${c.r.meta?.height}|${c.r.meta?.bandwidth}|${c.r.meta?.codec}|${c.r.meta?.bytes}|${c.r.meta?.audioCodec}|${c.r.meta?.audioChannels}|${(c.r.meta?.countryCodes || []).join(',')}`;
    if (after !== before) enriched++;
  };

  // Cache hits fill immediately — no window needed for them. Task 416c:
  // SHAPE-driven, not kind-driven — a direct/unknown candidate whose cached
  // entry turned out to be a sniffed manifest ({hls}) takes the variant path
  // exactly like an HLS candidate would.
  const misses = [];
  for (const c of candidates) {
    const cached = cacheGet(c.target);
    if (cached !== undefined) {
      if (cached) {
        let probed = null;
        if (cached.hls?.variants?.length) {
          probed = hlsMetaFromVariants(cached.hls.variants, c.r.meta?.height ?? null);
          if (probed) {
            const audio = hlsAudioMeta(cached.hls.audioGroups, probed.codecsAttr);
            Object.assign(probed, audio || {});
          }
        } else if (cached.bytes != null) {
          probed = { bytes: cached.bytes };
        }
        if (probed) apply(c, probed);
      }
    } else {
      misses.push(c);
    }
  }
  if (!misses.length) return enriched;

  const window = new AbortController();
  const windowTimer = setTimeout(() => window.abort(new Error('probe window closed')), windowMs);
  try {
    let cursor = 0;
    const worker = async () => {
      while (cursor < misses.length && !window.signal.aborted) {
        const c = misses[cursor++];
        if (!c) return;
        try {
          const timeoutMs = Math.min(PER_PROBE_TIMEOUT_MS, Math.max(500, windowMs));
          // Task 298: gated CDNs (hubcloud-family Referer gates, 429-class
          // hosts) answer the probe the same way they answer the PLAYER —
          // with the stream's own headers. Fill-only: absent headers keep
          // the bare PROBE_UA request exactly as before.
          const probeHeaders = probeHeadersFor(c.r);
          if (c.kind === 'hls') {
            const probed0 = await probeHlsVariants(c.target, timeoutMs, window.signal, probeHeaders);
            cachePut(c.target, probed0 ? { hls: probed0 } : null);
            const probed = hlsMetaFromVariants(probed0?.variants || [], c.r.meta?.height ?? null);
            if (probed && !window.signal.aborted) {
              const audio = hlsAudioMeta(probed0?.audioGroups, probed.codecsAttr);
              Object.assign(probed, audio || {});
              apply(c, probed);
            }
          } else {
            // Task 416c: direct AND unknown classes share the sniff-capable
            // probe — its result can be {bytes} OR a sniffed {hls} manifest;
            // both shapes cache and merge the same way.
            const probed = await probeDirectFileSize(c.target, timeoutMs, window.signal, probeHeaders);
            cachePut(c.target, probed ? probed : null);
            if (probed && !window.signal.aborted) {
              if (probed.hls?.variants?.length) {
                const m = hlsMetaFromVariants(probed.hls.variants, c.r.meta?.height ?? null);
                if (m) {
                  const audio = hlsAudioMeta(probed.hls.audioGroups, m.codecsAttr);
                  Object.assign(m, audio || {});
                  apply(c, m);
                }
              } else if (probed.bytes != null) {
                apply(c, { bytes: probed.bytes });
              }
            }
          }
        } catch { /* fail-open: unreachable/slow/garbage target → keep meta as-is */ }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, misses.length) }, worker));
  } finally {
    clearTimeout(windowTimer);
  }
  return enriched;
}

// Exported for tests only.
export const __internals = {
  parseHlsVariants,
  parseHlsAudioGroups,
  audioCodecFromCodecsAttr,
  hlsAudioMeta,
  codecFromCodecsAttr,
  unwrapProxiedUrl,
  candidatesFor,
  mergeProbeMeta,
  hlsMetaFromVariants,
  cacheGet,
  cachePut,
  probeCache,
  parseSniffedManifest,
  isSelfDlPayload,
  probeDirectFileSize,
  probeHlsVariants,
  probeHeadersFor,
};
