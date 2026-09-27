// src/nuvio/dahmermovies.cjs — DahmerMovies-4K (a.111477.xyz) clean scraper
// ─────────────────────────────────────────────────────────────────────────────
// Reverse-engineered from the deobfuscated Nuvio provider
// (download/deobfuscated/dahmermovies-4k.deobfuscated.js) + re-verified LIVE
// from the sandbox before re-integration (Task 110 probe 2):
//
//   1. GET  https://a.111477.xyz/movies/<Title (year)>/      (movies)
//           https://a.111477.xyz/tvs/<Title>/Season%20NN/    (TV, padded then
//                                                             unpadded fallback)
//      → HTML directory table of .mkv/.mp4/.avi/.webm links (verified: 200,
//        28 files for Inception (2010), incl. 2160p DV HDR10 + multi-audio)
//   2. TV: filter entries by E<NN> episode regex; 4K-first sort; top 5 files
//   3. The plain file URL 307-redirects to
//      https://p.111477.xyz/bulk?u=<urlencoded a.111477.xyz file URL>
//      which then streams the file.
//
// ⚠️ EGRESS REALITY (Task 110, verified): p.111477.xyz serves a FULL
// Cloudflare "Just a moment…" challenge to DATACENTER IPs (403 even via curl
// with browser TLS). The upstream Nuvio provider always shipped this flow for
// on-device players — residential/mobile IPs typically pass managed
// challenges. Therefore:
//   - Cards ship the ORIGINAL a.111477.xyz URL DIRECT (no /proxy hop — a
//     server-side proxy would itself hit the challenge and 403);
//   - No custom headers are baked (players follow the 307 themselves);
//   - a.111477.xyz + p.111477.xyz join GATED_HOST_RE (streamGate.cjs) so the
//     server-side liveness probe returns 'unknown' (never 'dead') for the
//     challenge page — same treatment as the documented workers.dev
//     datacenter-IP-gate class (Task 44 precedent).

'use strict';

const { env } = require('../utils/site-secrets.cjs');

const DAHMER_BASE = env('DAHMER_API_BASE', 'https://a.111477.xyz');
const LISTING_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const FILE_CAP = 5;

function log(...a) { if (process.env.DAHMER_DEBUG) console.log('[dahmer]', ...a); }

// ── parsing ──────────────────────────────────────────────────────────────────
function parseDirectoryLinks(html) {
  const links = [];
  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gis;
  const aRe = /<a[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/i;
  let m;
  while ((m = trRe.exec(html)) !== null) {
    const a = m[1].match(aRe);
    if (!a) continue;
    const href = a[1];
    const text = a[2].replace(/<[^>]*>/g, '').trim();
    if (!text || href === '../') continue;
    if (!/\.(mkv|mp4|avi|webm)$/i.test(text)) continue;
    links.push({ href, text });
  }
  return links;
}

function stripTitle(title) {
  return String(title || '').replace(/:/g, '').trim();
}

function parseHeightFromName(name) {
  const n = String(name);
  if (/2160p|4k|uhd/i.test(n)) return 2160;
  const m = n.match(/(\d{3,4})p/i);
  if (m) { const h = parseInt(m[1], 10); if ([480, 576, 720, 1080, 1440, 2160].includes(h)) return h; }
  return undefined;
}

// Enriched-metadata extraction from release-style filenames
function parseMetaFromFilename(name) {
  const n = String(name);
  const meta = {};
  if (/x265|h\.?265|hevc/i.test(n)) meta.codec = 'HEVC';
  else if (/x264|h\.?264|avc/i.test(n)) meta.codec = 'AVC';
  if (/remux/i.test(n)) meta.sourceType = 'BluRay Remux';
  else if (/bluray|bdrip|bdremux/i.test(n)) meta.sourceType = 'BluRay';
  else if (/web-?dl|webrip|web\b/i.test(n)) meta.sourceType = 'WEB-DL';
  if (/dolby.?vision|\bdv\b(?![a-z])/i.test(n) && /hdr10\+?/i.test(n)) meta.hdr = 'DV,HDR10';
  else if (/hdr10\+/i.test(n)) meta.hdr = 'HDR10+';
  else if (/dolby.?vision|\bdv\b(?![a-z])/i.test(n)) meta.hdr = 'DolbyVision';
  else if (/hdr/i.test(n)) meta.hdr = 'HDR';
  if (/multi|dual|2audio|2 audio/i.test(n)) meta.multiAudio = true;
  const audio = n.match(/(DTS-?HD( [\w.]+)?|TrueHD[ .][\d.]+|DDP?[ .]?[\d.]+|DD[ .]?[\d.]+|EAC3|AC3|AAC(?:[ .][\d.]+)?|FLAC|Opus)/i);
  if (audio) meta.audio = audio[1].replace(/\s+/g, ' ').trim();
  const group = n.match(/-([A-Za-z0-9]+)(?:\.mkv|\.mp4|\.avi|\.webm)?$/);
  if (group) meta.releaseGroup = group[1];
  return meta;
}

function fileSizeLabel(text) {
  const m = String(text).match(/([\d.]+)\s*(GB|MB|TB)/i);
  return m ? `${m[1]} ${m[2].toUpperCase()}` : undefined;
}

// ── listing fetch ────────────────────────────────────────────────────────────

// ── Transport ladder (Task 110) ──────────────────────────────────────────────
// PROD EVIDENCE: a.111477.xyz answers its directory 200 from the sandbox but
// 403s Render's egress IP class (CF IP-rule). Ladder per guide §4.4:
// got-scraping (Chrome TLS + header generator) → curl → plain fetch.
let _got = null;
async function loadGot() {
  if (_got !== null) return _got;
  try { const m = await import('got-scraping'); _got = m.gotScraping || m.default || m.got; }
  catch { _got = false; }
  return _got;
}
let _curlStatus = null;
async function loadCurlStatus() {
  if (_curlStatus !== null) return _curlStatus;
  try { _curlStatus = require('../utils/cf-fetch.cjs').fetchWithCurlStatus; }
  catch { _curlStatus = false; }
  return _curlStatus;
}


// Strike circuit: upstream IP-gates (CF WAF) can't be solved by transports.
// After 3 consecutive ladder failures skip got-scraping/curl for 10 minutes
// (bounds wave-0 slot cost; a single success resets immediately → self-heals).
let _gateStrikes = 0;
let _gateUntil = 0;
const GATE_STRIKES = 3;
const GATE_COOLDOWN_MS = 10 * 60 * 1000;
function ladderEnabled() { return Date.now() >= _gateUntil; }
function noteLadderFailure() {
  if (++_gateStrikes >= GATE_STRIKES) { _gateUntil = Date.now() + GATE_COOLDOWN_MS; _gateStrikes = 0; }
}
function noteLadderSuccess() { _gateStrikes = 0; _gateUntil = 0; }

async function fetchTextSmart(url, headers) {
  const timeout = 12000;
  const gs = ladderEnabled() ? await loadGot() : null;
  if (gs) {
    try {
      const res = await gs(url, { headers, timeout: { request: timeout }, throwHttpErrors: false, http2: false, retry: { limit: 0 } });
      if (res.statusCode < 400) return { status: res.statusCode, text: res.body };
    } catch { /* fall through */ }
  }
  const curlStatus = await loadCurlStatus();
  if (curlStatus) {
    try {
      const r = await curlStatus(url, { headers, maxTimeSec: Math.ceil(timeout / 1000) });
      if (r.status < 400) return { status: r.status, text: r.text };
    } catch { /* fall through */ }
  }
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
  const text = await res.text();
  if (res.status < 400) noteLadderSuccess(); else noteLadderFailure();
  return { status: res.status, text };
}

async function fetchDirectory(path, refererPath) {
  const url = `${DAHMER_BASE}${path}`;
  try {
    const { status, text } = await fetchTextSmart(url, { 'User-Agent': LISTING_UA, ...(refererPath ? { Referer: `${DAHMER_BASE}${refererPath}` } : {}) });
    if (status >= 400) { console.log(`[dahmermovies4k] listing ${path} → HTTP ${status}`); return null; }
    return { html: text, baseUrl: url };
  } catch (e) {
    // Task 110: always-on — Render egress diagnostics (IP-gate class)
    console.log(`[dahmermovies4k] listing ${path} failed: ${e.message}`);
    return null;
  }
}

function toAbsoluteFileUrl(href, listingUrl) {
  let full;
  if (/^https?:\/\//i.test(href)) full = href;
  else if (href.includes('/movies/') || href.includes('/tvs/')) {
    full = `${DAHMER_BASE}${href.startsWith('/') ? '' : '/'}${href}`;
  } else full = `${listingUrl}${href.startsWith('/') ? '' : '/'}${href}`;
  return full.replace(/([^:/]\/)\/+/g, '$1');
}

// ── main ─────────────────────────────────────────────────────────────────────
// getStreams({title, year}, type, season, episode) → stream objects
async function getStreams(descriptor, type = 'movie', season = null, episode = null) {
  const isTv = String(type) === 'tv';
  const titleNoColons = stripTitle(descriptor.title);
  if (!titleNoColons) return [];

  // 1. Locate the directory (movie: title+year; TV: title + Season NN/N)
  let listing = null;
  let listingUrl = null;
  const candidates = isTv
    ? [
        `/tvs/${encodeURIComponent(titleNoColons)}/Season%20${String(season).padStart(2, '0')}/`,
        `/tvs/${encodeURIComponent(titleNoColons)}/Season%20${season}/`,
        `/tvs/${encodeURIComponent(titleNoColons)}/Season ${season}/`,
      ]
    : [`/movies/${encodeURIComponent(`${titleNoColons} (${descriptor.year || ''})`.replace(' ()', ''))}/`];
  for (const path of candidates) {
    listing = await fetchDirectory(path);
    if (listing) { listingUrl = `${DAHMER_BASE}${path}`; break; }
  }
  if (!listing) { log('no accessible directory'); return []; }

  // 2. Parse + episode filter
  let links = parseDirectoryLinks(listing.html);
  if (isTv && episode) {
    const epPadded = String(episode).padStart(2, '0');
    const epRe = new RegExp(`E${epPadded}(?!\\d)|E${episode}(?!\\d)|\\bS\\d{2}E${epPadded}`, 'i');
    const filtered = links.filter(l => epRe.test(l.text));
    if (filtered.length > 0) links = filtered;
  }
  if (links.length === 0) { log('no files after filters'); return []; }

  // 3. 4K-first ordering + height ordering (deterministic, upstream spirit)
  const heightOf = (l) => parseHeightFromName(l.text) || 0;
  links.sort((a, b) => heightOf(b) - heightOf(a) || a.text.localeCompare(b.text));
  links = links.slice(0, FILE_CAP);

  // 4. Cards — DIRECT URLs (see header: no redirect resolution, no baked
  //    headers; the player follows the 307 to the bulk endpoint itself)
  const isTvDisplay = isTv && season && episode;
  const displayTitle = isTvDisplay
    ? `${descriptor.title} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`
    : `${descriptor.title}${descriptor.year ? ` (${descriptor.year})` : ''}`;

  const streams = [];
  const seen = new Set();
  for (const link of links) {
    const url = toAbsoluteFileUrl(link.href, listingUrl);
    if (seen.has(url)) continue;
    seen.add(url);
    const height = parseHeightFromName(link.text) || 1080;
    const meta = parseMetaFromFilename(link.text);
    const size = fileSizeLabel(link.text) || fileSizeLabel(url);
    const audioBits = [meta.audio, meta.multiAudio ? 'Multi' : null].filter(Boolean).join(' ');
    streams.push({
      name: `DahmerMovies - ${height === 2160 ? '4K' : `${height}p`}`,
      title: `${displayTitle} — ${height === 2160 ? '4K' : `${height}p`}${meta.sourceType ? ` ${meta.sourceType}` : ''}${meta.codec ? ` ${meta.codec}` : ''}${meta.hdr ? ` ${meta.hdr}` : ''}${audioBits ? ` · ${audioBits}` : ''}${size ? ` · ${size}` : ''}`,
      url,
      quality: height === 2160 ? '4K' : `${height}p`,
      size,
      filename: link.text,
      provider: 'dahmermovies4k',
      _height: height,
      _meta: meta,
    });
  }
  log(`returning ${streams.length} streams`);
  return streams;
}

module.exports = { getStreams, parseDirectoryLinks, parseHeightFromName, parseMetaFromFilename, toAbsoluteFileUrl };
