// src/utils/subSanitize.cjs — Task 143: subtitle content sanitizer.
//
// EVIDENCE (user report: "subtitles showing random words"; verified live):
// the granite provider (cache.vdrk.site) ships VTT files that contain AD-SPAM
// cue blocks — e.g. at 00:00:06 in Breaking Bad S1E1 and Frieren S1E1, in
// EVERY language variant:
//     "Visit hoofoot.ru to watch all sports livestream and highlights for free"
// Some files also carry empty cue blocks. These ship on every card from every
// source (Task 49 universal merge) → the user sees spam/"random words" the
// moment playback starts.
//
// FIX: /subfix?url=… (added in src/index.js) fetches the upstream subtitle
// once, strips spam + empty cue blocks, caches the CLEAN body (6h) and serves
// it with long-lived public cache headers. siteSubtitles rewrites granite /
// natsuki / subtitlecat track URLs through /subfix so every universal track
// is sanitized at playback.
//
// Parser design: format-tolerant block splitter (NOT a strict parser).
//   VTT: blocks separated by blank lines; a cue = block containing "-->"
//        (optional Cue Settings after timestamps are preserved verbatim).
//        WEBVTT header / NOTE / STYLE / REGION blocks pass through untouched.
//   SRT: blocks whose first line is a number; same text filtering; block
//        indices renumbered after drops so players don't choke on gaps.
// Cue timings/text are never rewritten — only whole blocks are dropped.

'use strict';

const zlib = require('zlib');
const { boundedGotBuffer } = require('./bounded-read.cjs');
const { isPublicHttpUrl, assertPublicDns, isPrivateHost } = require('./egress-guard.cjs');
// Task 151 (subtitle fix 4): format normalization — upstreams ship SRT
// dialects (comma decimals, short hours, 2-digit ms), gzipped or ad-spam
// bodies; Stremio's strict WebVTT parse zero-renders anything without a
// WEBVTT header (measured live on v1.9.127: 17/19 subtitle languages on an
// anime episode served RAW SRT as text/plain|text/srt while the materialized
// /subtitle-file path is 100% WebVTT — the movie path was already green).
const { toWebVtt } = require('./subtitle-normalize.cjs');

const SUBS_FETCH_TIMEOUT_MS = 8000;
const CLEAN_CACHE_TTL = 6 * 60 * 60 * 1000;   // subtitle sets are stable
const CLEAN_CACHE_MAX = 500;                  // secondary count cap
// Task 253 run-2 (confirmed low: subfix-cache-aggregate-bound-exceeds-instance-memory):
// 500 entries x 2MB admission = ~1GB retained strings vs the 512MB tier — the
// product of the two caps was never reconciled with deployment memory. The
// cache now carries an aggregate BYTE budget with oldest-first eviction.
const CLEAN_CACHE_BYTES = 128 * 1024 * 1024;
let cleanCacheBytes = 0;
const cleanCache = new Map();                 // url → { ts, ct, body }
const cleanInflight = new Map();              // url → Promise

// Ad/spam signatures observed in the wild (measured 2026-09/10). Targeted —
// legitimate dialogue lines never match these.
const SPAM_LINE_RE = new RegExp([
  'hoofoot',
  'sports\\s*livestream',
  'livestream\\s+and\\s+highlights',
  'watch\\s+all\\s+sports',
  'to\\s+watch\\s+(all\\s+)?(sports|hd|free)',
  'stream\\s+(movies|sports|anime)\\s+(for\\s+)?free',
  // Task 201b: OpenSubtitles' own download files open with a full-length
  // "Become OpenSubtitles.org VIP" promo cue (measured on prod through the
  // wrapped dl.opensubtitles.org tracks) — same random-words class.
  'become\\s+open\\s?subtitles',
  'open\\s?subtitles(\\.org)?\\s+vip',
  // r19 audit fix: the middle token must be DOMAIN-shaped — the old
  // catch-all dropped legit dialogue ("went to visit relatives for…").
  '\\bvis(it|ta)\\s+[a-z0-9.-]+\\.(com|net|org|ru|su|xyz|to|me|cc|tv|info|site|online|club|link|vip|pro|icu|top|biz|store|website|space|fun|live|click|buzz|cfd|sbs|cyou|io|co)\\S*\\s+(to|for)\\s+',
  '\\bvis(it|ta)\\s+\\S*\\.(com|net|org|ru|xyz|me|tv|cc|site|online|store|top|website|buzz|cfd|sbs|cyou|info|io)\\b',
  '\\b(free|full)\\s+(movies?|streams?|series|anime|hd)\\b[^.!?]{0,40}\\b(vis(it|ta)|click|watch|download|stream)\\b',
  '\\b(subscribe|follow\\s+us|join\\s+us)\\b.{0,30}\\b(for\\s+more|channel|telegram|site)\\b',
].join('|'), 'i');

// Lines that are pure promo URLs (keep dialogue that merely MENTIONS a site —
// rare, and this pattern requires the line to be almost only a URL).
const URL_ONLY_LINE_RE = /^\s*(?:[-–—•>]+\s*)?(?:https?:\/\/|www\.)\S{4,}\s*$/i;

function isSpamText(text) {
  if (!text) return false;
  return SPAM_LINE_RE.test(text) || URL_ONLY_LINE_RE.test(text);
}

// Split into blocks on blank lines while keeping the trailing terminator.
function splitBlocks(text) {
  const out = [];
  let cur = [];
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  for (const line of lines) {
    if (line.trim() === '') {
      if (cur.length) { out.push(cur); cur = []; }
      else if (out.length) out.push([]); // preserve single blank separators loosely
    } else {
      cur.push(line);
    }
  }
  if (cur.length) out.push(cur);
  return out.filter((b, i) => b.length > 0 || (i === out.length - 1));
}

const isTimingBlock = (b) => b.some(l => l.includes('-->'));
const isIndexBlock = (b) => /^\s*\d+\s*$/.test(b[0]) && b.length >= 2 && b.slice(1).some(l => l.includes('-->'));

function blockText(b) {
  // text lines = everything after the timing (and optional index) line
  const start = isIndexBlock(b) ? 2 : (isTimingBlock(b) ? 1 : 0);
  return b.slice(start).join(' ').trim();
}

function isHeaderBlock(b) {
  const first = (b[0] || '').trim();
  return /^(WEBVTT|NOTE\b|STYLE\b|REGION\b)/.test(first) && !isTimingBlock(b);
}

function sanitizeVtt(text) {
  const blocks = splitBlocks(text);
  const kept = [];
  let dropped = 0;
  for (const b of blocks) {
    if (b.length === 0) continue;
    if (isHeaderBlock(b) || !isTimingBlock(b)) { kept.push(b); continue; }
    const txt = blockText(b);
    // r19 audit fix: entity-whitespace-only blocks ("&nbsp;", bare NBSP) are
    // blank lines in the player — the granite class the engine's sanitizeCues
    // drops; the /subfix ladder (Gogo, CineLite, wrapped opensubtitles
    // tracks) strips them here too.
    if (!txt || /^(?:&nbsp;|&NBSP;|[\s\u00a0])+$/.test(txt) || isSpamText(txt)) { dropped++; continue; }
    kept.push(b);
  }
  const body = kept.map(b => b.join('\n')).join('\n\n');
  return { body: (body.trim() + '\n').replace(/\n{3,}/g, '\n\n'), dropped };
}

function sanitizeSrt(text) {
  const blocks = splitBlocks(text);
  const kept = [];
  let dropped = 0;
  let idx = 1;
  for (const b of blocks) {
    if (b.length === 0) continue;
    if (isHeaderBlock(b) || (!isTimingBlock(b) && !isIndexBlock(b))) {
      // stray header line — keep only if it looks like content; usually skip
      continue;
    }
    const txt = blockText(b);
    // r19 audit fix: entity-whitespace-only blocks — see sanitizeVtt above.
    if (!txt || /^(?:&nbsp;|&NBSP;|[\s\u00a0])+$/.test(txt) || isSpamText(txt)) { dropped++; continue; }
    if (isIndexBlock(b)) kept.push([String(idx++)].concat(b.slice(1)));
    else kept.push(b);
  }
  const body = kept.map(b => b.join('\n')).join('\n\n');
  return { body: (body.trim() + '\n').replace(/\n{3,}/g, '\n\n'), dropped };
}

function sanitizeSubtitle(text, url) {
  const looksSrt = /^\s*\d+\s*\n\s*\d{1,2}:\d{2}:\d{2}[,.]\d{3}\s*-->/.test(String(text).slice(0, 4000));
  const looksVtt = /^\s*(?:\uFEFF)?WEBVTT/.test(String(text).slice(0, 200));
  const isSrt = looksSrt || (!looksVtt && /\.srt(\?|$)/i.test(String(url || '')));
  return isSrt ? sanitizeSrt(text) : sanitizeVtt(text);
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchClean(url, { referer, origin, fetcher, ctx } = {}) {
  const cached = cleanCache.get(url);
  // Task 178 CRITICAL: the cache hit used to return the raw { ts, ct, body }
  // entry — NO status field — so the /subfix route called res.status(undefined)
  // and Node threw "Invalid status code: undefined" → 502 "subfix failed".
  // MEASURED: /subfix only ever worked ONCE per track per 6h (the first,
  // cache-miss fetch); every player re-open, retry, guard re-validation and
  // second user got 502. This was the dominant production cause of dead/missing
  // subtitle tracks ("only 2-3 subtitles"). Shape it like a fresh 200.
  if (cached && Date.now() - cached.ts < CLEAN_CACHE_TTL) {
    return { status: 200, ct: cached.ct, body: cached.body };
  }

  const running = cleanInflight.get(url);
  if (running) return running;

  const p = (async () => {
    let ct = 'text/vtt; charset=utf-8';
    // Task 201: transports collect a BUFFER + upstream content-encoding so a
    // GZIPPED subtitle file (OpenSubtitles SubDownloadLink ships .gz by
    // design; measured 200 with binary garbage served before this fix) is
    // decompressed BEFORE sanitizing — players can never parse raw gzip.
    let bodyBuf = null;
    let upstreamEnc = '';
    const headers = { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}), ...(origin ? { Origin: origin } : {}) };
    // Transport ladder mirrors siteSubtitles.transportGet: Fetcher first
    // (Render-storm safe), bare fetch fallback for local tooling.
    if (fetcher && ctx) {
      try {
        const r = await fetcher.fetchWithTimeout(ctx, new URL(url), { timeout: SUBS_FETCH_TIMEOUT_MS, headers });
        if (r.status >= 200 && r.status < 300 && r.data) {
          // The Fetcher stringifies responses (utf8). A GZIPPED subtitle file
          // arrives MANGLED (0x8b → U+FFFD) — the magic bytes are destroyed
          // and no later rung can recover them. Discard binary-looking reads
          // so the byte-safe got-scraping rung below re-fetches instead of
          // serving garbage (measured: OpenSubtitles dl URLs hit exactly this).
          const head = String(r.data).slice(0, 64);
          if (/[\uFFFD\u0000-\u0008\u000E-\u001F]/.test(head)) {
            bodyBuf = null; // fall through — binary-safe transports handle it
          } else {
            bodyBuf = Buffer.from(String(r.data), 'utf8');
            upstreamEnc = String(r.headers?.['content-encoding'] || r.headers?.get?.('content-encoding') || '');
          }
        }
      } catch { /* fall through */ }
    }
    // Task 178: got-scraping step — the Chrome-TLS transport /proxy uses.
    // MEASURED 502 root cause on prod: the guard's track validation bursts
    // ~32 /subfix fetches per title; Cloudflare answers the datacenter IP
    // with challenges, the repeated evidence poisons cfProtectedDomains for
    // 60min (Task 166 cache), the Fetcher then fast-fails BlockedError AND
    // bare undici fetch is challenged too → /subfix 502s → every guarded
    // granite/subtitlecat track dropped → user sees 2-3 subtitles. The same
    // host through /proxy (got-scraping) measured 200 in the very same
    // window — so that transport belongs in this ladder.
    if (bodyBuf == null) {
      try {
        // Task 253 run-2: bounded buffered read (counting destroyer) — the old
        // responseType:'buffer' let transport auto-decompress inflate a gzip
        // bomb to full size BEFORE the 8MB gunzipSync cap below could run
        // (measured 65KB compressed → 64MB in-memory). got.stream counts the
        // DECOMPRESSED bytes and destroys past the cap, so the guarded
        // gunzipSync below only ever sees bodies within bounds.
        const resp = await boundedGotBuffer(url, {
          headers,
          timeout: { request: SUBS_FETCH_TIMEOUT_MS },
          throwHttpErrors: false,
        }, 8 * 1024 * 1024);
        // Task 253 run-2 (confirmed high: subfix-unauth-ssrf): post-redirect
        // final-URL check — the transports followed redirects into private
        // space with no destination check.
        // Task 265 (CF/security audit): a NAME-ONLY check cannot see private
        // RESOLUTIONS on redirect hops (measured live: public-name→loopback
        // 302 relayed the internal body) — add the DNS re-check of the final
        // host, same primitive as assertEgressFinalHop. DNS lookup FAILURE is
        // not a block (the connection already proved reachability).
        if (resp.url) {
          const finalHost = new URL(resp.url).hostname;
          if (isPrivateHost(finalHost)) return { status: 400, ct, body: 'EGRESS_PRIVATE' };
          try { await assertPublicDns(finalHost); } catch (e) {
            if (e?.code === 'EGRESS_PRIVATE') return { status: 400, ct, body: 'EGRESS_PRIVATE' };
          }
        }
        if (resp.statusCode >= 200 && resp.statusCode < 300 && resp.body) {
          bodyBuf = Buffer.from(resp.body);
          upstreamEnc = String(resp.headers?.['content-encoding'] || '');
        }
      } catch (e) {
        // r14 wave-2 (R14-07): a body-cap refusal is a deterministic upstream
        // property — terminal, not a fall-through. Re-dialing the SAME URL on
        // the bare-fetch rung doubles the egress cost of every oversized body
        // (the run-13 'cap refusal routes into the next rung' class). The 413
        // shape below is the SAME honest answer the bare rung's own 8MB cap
        // produces for the identical condition.
        if (e?.code === 'EGRESS_PAYLOAD_TOO_LARGE') {
          return { status: 413, ct, body: 'Upstream subtitle exceeds the 8MB decompressed limit' };
        }
        /* else fall through to bare fetch */
      }
    }
    if (bodyBuf == null) {
      try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(SUBS_FETCH_TIMEOUT_MS) });
        // Task 265: name + DNS final-hop re-check (public-name→private-IP
        // redirect rebinding class, measured on loopback).
        if (res.url) {
          const finalHost2 = new URL(res.url).hostname;
          if (isPrivateHost(finalHost2)) {
            try { res.body?.cancel().catch(() => {}); } catch {}
            return { status: 400, ct, body: 'EGRESS_PRIVATE' };
          }
          try { await assertPublicDns(finalHost2); } catch (e) {
            if (e?.code === 'EGRESS_PRIVATE') {
              try { res.body?.cancel().catch(() => {}); } catch {}
              return { status: 400, ct, body: 'EGRESS_PRIVATE' };
            }
          }
        }
        if (res.ok) {
          // Task 253 run-2: bounded read — res.arrayBuffer() accumulated the
          // whole (auto-decompressed) body with no cap.
          const reader = res.body.getReader(); const bChunks = []; let bTotal = 0; let bOver = false;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bTotal += value.byteLength;
            if (bTotal > 8 * 1024 * 1024) { bOver = true; try { await reader.cancel(); } catch {} break; }
            bChunks.push(Buffer.from(value));
          }
          if (bOver) return { status: 413, ct, body: 'Upstream subtitle exceeds the 8MB decompressed limit' };
          bodyBuf = Buffer.concat(bChunks); // bytes — text() would mangle gzip
          upstreamEnc = String(res.headers.get('content-encoding') || '');
        } else { try { res.body?.cancel().catch(() => {}); } catch {} } // Task 189: release the socket
      } catch { /* all transports failed */ }
    }
    if (bodyBuf == null) return { status: 502, ct, body: 'Upstream subtitle fetch failed' };

    // Task 201: decompress gzip — either by the declared content-encoding or
    // by magic bytes (1f 8b: OpenSubtitles serves a .gz FILE without a
    // content-encoding header).
    // Task 252 security-audit run-1 (confirmed medium): gunzipSync with no
    // maxOutputLength on attacker-influenced bytes = single-request gzip-bomb
    // OOM on the 512MB tier. Subtitle files are KB-MB — an 8MB decompressed
    // cap refuses bombs with a 413 while real subtitles pass unchanged.
    if (/gzip/i.test(upstreamEnc) || (bodyBuf.length > 2 && bodyBuf[0] === 0x1f && bodyBuf[1] === 0x8b)) {
      try { bodyBuf = zlib.gunzipSync(bodyBuf, { maxOutputLength: 8 * 1024 * 1024 }); }
      catch { return { status: 413, ct, body: 'Upstream subtitle exceeds the 8MB decompressed limit' }; }
    }
    let body;
    body = bodyBuf.toString('utf8');

    // content-type is URL-derived for every transport (srt vs vtt); a
    // decompressed SRT with a non-.srt URL (the src-api download path) is
    // sniffed so players get the right parser.
    if (/\.srt(\?|$)/i.test(url)) ct = 'application/x-subrip; charset=utf-8';
    else if (/^\s*\d+\s*\r?\n\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->/.test(body)) ct = 'application/x-subrip; charset=utf-8';

    const { body: sanitized } = sanitizeSubtitle(body, url);
    // Task 151 (subtitle fix 4): convert every non-WebVTT cue-bearing body
    // into VALID WebVTT (idempotent — real WebVTT passes through with only
    // timestamp normalization; unknown/garbled formats still get a WEBVTT
    // header so the player at least renders). Conversion happens HERE so the
    // 6h cache stores the converted body once per upstream and every caller
    // (player, second user, re-open) gets text/vtt without re-converting.
    let clean = sanitized;
    if (/-->/.test(clean) && !/^\uFEFF?WEBVTT/i.test(clean)) {
      clean = toWebVtt(clean);
      ct = 'text/vtt; charset=utf-8';
    }
    // Task 252: cache admission is size-bounded too — the 6h-TTL count-capped
    // map used to admit unbounded entries (storage bloat by distinct URLs).
    if (Buffer.byteLength(clean) > 2 * 1024 * 1024) {
      return { status: 200, ct, body: clean };
    }
    const entry = { ts: Date.now(), ct, body: clean };
    // Task 253 run-2: aggregate byte budget — evict oldest until the new entry
    // fits (the old count-only eviction admitted ~1GB before it ever fired).
    const entryBytes = Buffer.byteLength(clean);
    while ((cleanCacheBytes + entryBytes > CLEAN_CACHE_BYTES || cleanCache.size >= CLEAN_CACHE_MAX) && cleanCache.size) {
      const oldestKey = [...cleanCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0][0];
      cleanCacheBytes -= Buffer.byteLength(cleanCache.get(oldestKey).body);
      cleanCache.delete(oldestKey);
    }
    cleanCache.set(url, entry);
    cleanCacheBytes += entryBytes;
    return { status: 200, ct: entry.ct, body: entry.body };
  })().finally(() => cleanInflight.delete(url));

  cleanInflight.set(url, p);
  return p;
}

// Rewrite an upstream track URL into its /subfix form. Returns the ORIGINAL
// url string when hostUrl is missing (never breaks a track).
function toSubfixUrl(url, hostUrl, { referer, origin } = {}) {
  if (!url || !hostUrl) return url;
  try {
    const out = new URL('/subfix', hostUrl);
    out.searchParams.set('url', String(url));
    if (referer) out.searchParams.set('referer', referer);
    if (origin) out.searchParams.set('origin', origin);
    return out.href;
  } catch { return url; }
}

module.exports = { fetchClean, sanitizeSubtitle, toSubfixUrl, isSpamText, SPAM_LINE_RE };
