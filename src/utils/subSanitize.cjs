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

const SUBS_FETCH_TIMEOUT_MS = 8000;
const SUBS_MAX_BYTES = 2 * 1024 * 1024;      // SECURITY-002: subtitles are tiny; a larger body is hostile
const CLEAN_CACHE_TTL = 6 * 60 * 60 * 1000;   // subtitle sets are stable
const CLEAN_CACHE_MAX = 500;                  // hard cap (512MB Render tier)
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
  '\\bvis(it|ta)\\s+\\S+\\s+(to|for)\\s+',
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
    if (!txt || isSpamText(txt)) { dropped++; continue; }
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
    if (!txt || isSpamText(txt)) { dropped++; continue; }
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
  if (cached && Date.now() - cached.ts < CLEAN_CACHE_TTL) return cached;

  const running = cleanInflight.get(url);
  if (running) return running;

  const p = (async () => {
    let ct = 'text/vtt; charset=utf-8';
    let body = null;
    const headers = { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}), ...(origin ? { Origin: origin } : {}) };
    try {
      const egressGuard = require('./egressGuard.cjs');
      const res = await egressGuard.guardedFetch(url, { headers, signal: AbortSignal.timeout(SUBS_FETCH_TIMEOUT_MS) });
      if (res.status >= 200 && res.status < 300) {
        const capped = await egressGuard.readCapped(res, SUBS_MAX_BYTES);
        if (capped.capped) {
          cappedOut = true; // hostile/oversize body — refuse, no fallback
        } else {
          body = capped.buf.toString('utf8');
          const rawCt = (capped.headers['content-type'] || '').toLowerCase();
          if (rawCt.includes('srt') || /\.srt(\?|$)/i.test(url)) ct = 'application/x-subrip; charset=utf-8';
        }
      }
    } catch { /* transport failed */ }
    // SECURITY-002: NO Fetcher fallback. Fetcher (gotScraping.get) buffers
    // the entire body before any size check — a host that rejects undici's
    // fingerprint but accepts got-scraping's could still OOM the instance
    // through it. The bounded guardedFetch above is the only transport.
    if (body == null) return { status: 502, ct, body: 'Upstream subtitle fetch failed' };

    const { body: clean } = sanitizeSubtitle(body, url);
    const entry = { ts: Date.now(), ct, body: clean };
    cleanCache.set(url, entry);
    if (cleanCache.size > CLEAN_CACHE_MAX) {
      const entries = [...cleanCache.entries()].sort((a, b) => a[1].ts - b[1].ts);
      for (let i = 0; i < 100; i++) cleanCache.delete(entries[i][0]);
    }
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
