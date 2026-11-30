// src/nuvio/bingebang.cjs — Task 648
// bingeberang — bingebang.sx ticket-gated player stack. The owner-provided
// reference adapter (upload Bingebang.js) ported to the repo's transport +
// measured egress laws, byte-faithful to the reference crypto.
//
// CHAIN: TMDB names/year (passed in from the Source wrapper — the repo's own
// TMDB helpers replace the reference's inline TMDB calls) → site search
// /api/search/multi (tmdb-id match first, then normalized title+year) →
// /play/... page XOR config (k=[...]/d=[...] byte arrays → ticket) →
// /api/player/sources with X-BB-Player/X-BB-Ticket → {"enc": b64url}
// payload → SHA-256-CTR decrypt (seed = v^k arrays + ticket, 16-byte nonce
// skip, big-endian counter — the reference DataView.setUint32 law) →
// per-server /api/player/resolve → {url, subtitles, quality}.
//
// EGRESS-CLASS MEASUREMENT (Task 648, scripts/task648_probe_new_sources.mjs +
// task648_bingebang_diag.mjs + prod /debug/rawfetch): bingebang.sx serves the
// CF managed challenge ("Just a moment", 403) on EVERY transport — sandbox
// undici/got-scraping/curl(SHORT_UA+Accept+Lang/full UA) AND production
// undici — the mkvdrama Task-646 IP-score terminal class. The mkvdrama-class
// unblock path is wired: BINGEBANG_PROXY (source-specific) or ALL_PROXY rides
// got-scraping's proxyUrl — a clean-egress proxy makes the TLS-only handshake
// resolve (the reference adapter works from clean IPs, no JS). Unset = direct
// egress → EGRESS_CHALLENGE → honest empties (never dead cards), and the
// Source declares gatedHosts so the liveness gate never marks the source dead
// for its hosts' gate. The production got-scraping rung is measured via
// /debug/source/bingebang on the first prod verify.
//
// SUBTITLES: the reference filtered to Arabic only — the owner's law is ALL
// languages on every card ("return all servers and providers"), so every
// resolved track ships (lang + label passthrough).

'use strict';

const crypto = require('crypto');
// Task-394 egress-closure law (mkvdrama precedent): every outbound dial
// passes the public-entry policy BEFORE any transport is touched.
const { assertPublicProbeEntry } = require('../utils/guardedProbe.cjs');

const B = 'https://bingebang.sx';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let gotScraping = null; // null = not-yet-loaded, false = load failed (honest fetch fallback)
async function loadGotScraping() {
  if (gotScraping !== null) return gotScraping;
  try { gotScraping = (await import('got-scraping')).gotScraping || false; }
  catch { gotScraping = false; }
  return gotScraping;
}

const _log = [];
function log(msg) {
  _log.push(msg);
  if (_log.length > 24) _log.shift();
  try { console.log(`[bingebang] ${msg}`); } catch { }
}
function getLog() { return _log.slice(); }

class ChallengeError extends Error {
  constructor(msg) { super(msg); this.code = 'EGRESS_CHALLENGE'; }
}

function isChallenge(status, body) {
  return status === 403 || status === 503
    ? /Just a moment|challenge-platform|cf-mitigated|__cf_chl/i.test(body || '')
    : false;
}

async function reqText(url, { headers = {}, timeoutMs = 12000 } = {}) {
  // Task-394 egress-closure law: public-entry policy before ANY transport dial.
  assertPublicProbeEntry(url);
  // Task 648 fix: lazy dynamic import — require('got-scraping') throws in CJS
  // (ESM-only exports) and silently degraded to undici; the AniKage repo pattern.
  const gs = await loadGotScraping();
  if (gs) {
    const proxyUrl = String(process.env.BINGEBANG_PROXY || process.env.ALL_PROXY || '').trim() || undefined;
    const res = await gs({
      url,
      headers,
      timeout: { request: timeoutMs },
      retry: { limit: 1 },
      responseType: 'text',
      ...(proxyUrl ? { proxyUrl } : {}),
    });
    return { status: res.statusCode, text: res.body == null ? '' : String(res.body) };
  }
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  return { status: r.status, text: await r.text() };
}

// ── the reference crypto (byte-faithful port; Node crypto replaces the
// hand-rolled SHA-256 — createHash('sha256') is the identical digest) ──
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest();

const K_SEED = [199, 71, 13, 231, 255, 68, 237];
const V_SEED = [254, 34, 63, 133, 200, 39, 217, 246, 38, 61, 129, 201, 32, 213, 242, 37, 62, 132, 206, 33, 218, 166, 126, 57, 129, 205, 113, 137, 247, 37, 53, 209];

function base64UrlDecode(v) {
  const s = String(v).replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  return Buffer.from(s, 'base64');
}

function decryptPayload(body, ticket) {
  const m = /"enc":"([^"]+)"/.exec(body || '');
  if (!m) return body;
  let raw;
  try { raw = base64UrlDecode(m[1]); } catch { return body; }
  if (raw.length <= 48) return body;
  const payload = raw.subarray(16);
  const seed = String.fromCharCode(...V_SEED.map((x, i) => x ^ K_SEED[i % K_SEED.length]));
  const block = Buffer.alloc(52);
  sha256(Buffer.from(seed + ticket)).copy(block, 0);
  raw.subarray(0, 16).copy(block, 32);
  const out = Buffer.alloc(payload.length);
  // Big-endian counter — the reference DataView.setUint32 default.
  for (let pos = 0, counter = 0; pos < payload.length; pos += 32, counter++) {
    block.writeUInt32BE(counter, 48);
    const stream = sha256(block);
    const n = Math.min(32, payload.length - pos);
    for (let i = 0; i < n; i++) out[pos + i] = payload[pos + i] ^ stream[i];
  }
  return out.toString('utf8');
}

function decryptXorBlock(html) {
  if (!html) return null;
  const km = /k\s*=\s*\[([0-9,\s]+)\]/.exec(html);
  const dm = /d\s*=\s*\[([0-9,\s]+)\]/.exec(html);
  if (!km || !dm) return null;
  const key = km[1].split(',').map((x) => parseInt(x, 10)).filter((x) => !Number.isNaN(x));
  const data = dm[1].split(',').map((x) => parseInt(x, 10)).filter((x) => !Number.isNaN(x));
  if (!key.length || !data.length) return null;
  return Buffer.from(data.map((x, i) => (x ^ key[i % key.length]) & 255)).toString('utf8');
}

function norm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function normalizeQuality(raw) {
  const s = String(raw || '').toLowerCase();
  if (s.includes('2160') || s.includes('4k')) return { label: '2160p', rank: 4 };
  if (s.includes('1440')) return { label: '1440p', rank: 3 };
  if (s.includes('1080') || s.includes('full hd')) return { label: '1080p', rank: 3 };
  if (s.includes('720')) return { label: '720p', rank: 2 };
  return null;
}

const pageHeaders = () => ({
  'User-Agent': UA,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  Referer: `${B}/`,
});
const apiHeaders = () => ({
  'User-Agent': UA,
  Accept: 'application/json, text/plain, */*',
  Referer: `${B}/`,
});

async function searchWatchUrl(name, year, tmdbId, isTv) {
  try {
    const { status, text } = await reqText(`${B}/api/search/multi?query=${encodeURIComponent(name)}`, { headers: apiHeaders(), timeoutMs: 12000 });
    if (status !== 200) { if (isChallenge(status, text)) throw new ChallengeError(`challenge on search (http ${status})`); return null; }
    let d;
    try { d = JSON.parse(text); } catch { log(`search non-JSON (${String(text).slice(0, 80)})`); return null; }
    const rawResults = Array.isArray(d.results) ? d.results : (Array.isArray(d) ? d : []);
    if (!rawResults.length) log(`search "${name}": 0 raw results (keys ${Object.keys(d).slice(0, 6).join(',') || 'array'})`);
    else log(`search "${name}": ${rawResults.length} raw; sample ${JSON.stringify(rawResults.slice(0, 2).map((r) => ({ t: r.title || r.name, mt: r.media_type, id: r.id, tmdb: r.tmdb_id, url: String(r.url || '').slice(0, 40) }))).slice(0, 220)}`);
    const res = rawResults.filter((r) => r && r.url && (r.media_type === 'tv') === isTv);
    const byId = res.find((r) => String(r.id) === String(tmdbId) || String(r.tmdb_id) === String(tmdbId));
    if (byId) return byId.url;
    const wanted = norm(name);
    let best = null;
    let bestScore = 0;
    for (const r of res) {
      const t = norm(r.title || r.name);
      let score = 0;
      if (t === wanted) score = 100;
      else if (t.startsWith(wanted) || wanted.startsWith(t)) score = 60;
      if (score && year && r.year && Math.abs(r.year - year) <= 1) score += 20;
      if (score > bestScore) { bestScore = score; best = r; }
    }
    return bestScore >= 60 ? best.url : null;
  } catch (e) {
    if (e && e.code === 'EGRESS_CHALLENGE') throw e;
    return null;
  }
}

async function resolveRaw(src, headers, ticket) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { status, text } = await reqText(`${B}/api/player/resolve?src=${encodeURIComponent(src)}`, { headers, timeoutMs: 12000 });
      if (isChallenge(status, text)) throw new ChallengeError(`challenge on resolve (http ${status})`);
      const r = JSON.parse(decryptPayload(text, ticket));
      if (r && r.url) return r;
    } catch (e) {
      if (e && e.code === 'EGRESS_CHALLENGE') throw e;
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

async function getStreams(name, year, tmdbId, mediaType, season, episode, opts = {}) {
  try {
    const isTv = mediaType === 'tv';
    if (isTv && (season == null || episode == null)) return [];
    if (!name) return [];

    const watch = await searchWatchUrl(name, year, tmdbId, isTv);
    if (!watch) { log(`no watch url for "${name}" (${year || '?'})`); return []; }

    const playBase = String(watch).startsWith('http') ? String(watch).replace('/watch/', '/play/') : `${B}${String(watch).replace('/watch/', '/play/')}`;
    const playUrl = isTv ? `${playBase}/${season}/${episode}` : playBase;

    const p1 = await reqText(playUrl, { headers: pageHeaders(), timeoutMs: 12000 });
    if (isChallenge(p1.status, p1.text)) throw new ChallengeError(`challenge on play page (http ${p1.status})`);
    const cfg = decryptXorBlock(p1.text);
    const tm = cfg && /ticket:\s*"([^"]+)"/.exec(cfg);
    if (!tm) { log(`no ticket in play config (${playUrl})`); return []; }
    const ticket = tm[1];

    const playerHeaders = {
      'User-Agent': UA,
      Accept: 'application/json, text/plain, */*',
      Referer: playUrl,
      Origin: B,
      'X-BB-Player': '1',
      'X-BB-Ticket': ticket,
    };
    const s2 = await reqText(`${B}/api/player/sources`, { headers: playerHeaders, timeoutMs: 12000 });
    if (isChallenge(s2.status, s2.text)) throw new ChallengeError(`challenge on sources (http ${s2.status})`);
    let servers = [];
    try { servers = JSON.parse(decryptPayload(s2.text, ticket)).servers || []; } catch { servers = []; }
    if (!servers.length) { log(`sources: 0 servers (${playUrl})`); return []; }

    const hostUrl = String(opts.hostUrl || '');
    const settled = await Promise.allSettled(servers.map(async (sv, i) => {
      const src = sv && sv.source_url;
      if (!src) return null;
      const r = await resolveRaw(src, playerHeaders, ticket);
      if (!r) return null;
      const subtitles = (r.subtitles || [])
        .filter((s) => s && s.url)
        .map((s) => ({
          url: hostUrl && !/^https?:/i.test(String(s.url))
            ? `${hostUrl.replace(/\/$/, '')}/proxy?url=${encodeURIComponent(s.url.startsWith('http') ? s.url : B + (s.url[0] === '/' ? s.url : '/' + s.url))}&referer=${encodeURIComponent(`${B}/`)}`
            : String(s.url),
          lang: String(s.lang || s.language || 'en').toLowerCase().slice(0, 8) || 'en',
          label: String(s.label || s.lang || 'Subtitle').slice(0, 40),
        }));
      const label = sv.label || `Server ${i + 1}`;
      const quality = normalizeQuality(sv.quality || r.quality);
      if (!quality) return null; // the site's own roster — undeclared tiers ship nothing (the reference law)
      const tag = quality.label;
      return {
        name: `Bingebang · ${label} · ${tag}`,
        title: `Bingebang · ${label} · ${tag}`,
        url: r.url,
        quality: quality.label,
        _rank: quality.rank,
        headers: { Referer: `${B}/`, 'User-Agent': UA },
        subtitles,
      };
    }));

    const streams = settled.filter((x) => x.status === 'fulfilled' && x.value).map((x) => x.value);
    const seen = new Set();
    const deduped = streams.filter((v) => (seen.has(v.url) ? false : (seen.add(v.url), true)));
    deduped.sort((a, b) => b._rank - a._rank);
    log(`${deduped.length} card(s) for "${name}" (${servers.length} servers declared)`);
    return deduped;
  } catch (e) {
    if (e && e.code === 'EGRESS_CHALLENGE') {
      log(`EGRESS_CHALLENGE: ${String(e.message).slice(0, 90)}${process.env.BINGEBANG_PROXY || process.env.ALL_PROXY ? '' : ' — set BINGEBANG_PROXY/ALL_PROXY for the clean-egress path'}`);
      return [];
    }
    log(`getStreams error: ${String(e && e.message || e).slice(0, 120)}`);
    return [];
  }
}

module.exports = { getStreams, getLog, decryptPayload, decryptXorBlock, normalizeQuality, isChallenge };
