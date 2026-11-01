// src/nuvio/tenies.cjs
// tenies.space — Multi-Server Stream Extractor (direct playable MP4)
//
// Onboarded Task 419 (2026-10-31, user: "Also add this source and make it
// work upto 4k... make sure to get all servers and provider from this
// source... only add if it works. Don't just guess only.").
//
// tenies.space (Vercel SPA, TMDB-native) plays every title through exactly
// three embed servers (measured from its own client bundle 2026-10-31):
//   server1  vidy.st   — ALREADY IN THE ADDON as the 'vidy' source (Task 248);
//                        prod egress still CF-blocked (Task 416b/417a matrix
//                        re-measured 2026-10-31: sandbox seed 200 via
//                        got-scraping while prod seed 403 — honest note stays).
//   server2  videodb.cloud — THIS FILE. Verified end-to-end from the
//                        datacenter sandbox BEFORE any code landed:
//                        player.php HTML ships the full per-title file list
//                        inline ([SD]/[HD]/[4K] buckets × {Language}URL;),
//                        splayer.php returns the WHOLE SEASON (one entry per
//                        episode), cdn3-videodb.online serves direct MP4
//                        bytes to this egress (HTTP 206, no Referer needed),
//                        anime present (Attack on Titan S1E1 measured),
//                        nonexistent ids → HTTP 404 + no file list (honest
//                        zero). Subtitles: the embed's "subtitle" field
//                        measured EMPTY on every title checked — none are
//                        claimed here.
//   server3  avitaminosis-as.allarknow.online — measured BROWSER-ATTESTATION
//                        TERMINAL (full trail in worklog Task 419 + Task 425):
//                        /sarn → {challenge,nonce,uap}; uap == sha256(UA)
//                        (verified); POST /vorf {challenge,
//                        proof: sha256(`${nonce}|${fpHash}|${uap}|${origin}|${origin}`),
//                        parentOrigin: origin, referrer: tenies} + header
//                        'accepts-block': fpHash → {ok,token} (Task 425:
//                        VERIFIED LIVE from pure Node — the proof formula
//                        GREW the origin twice since Task 419's `||` trail;
//                        acceptis = `${fpHash}.${fileId}`). The stream step
//                        POST /bnsi/{movies|serials}/<fileId> requires the
//                        'Borth' header = `${fpHash}|${Ms(MM(MJ(seed),false),false)}`
//                        where seed = the per-render `viewporti` meta value and
//                        fpHash = sha256(components.join('||')) over TQ(UA)
//                        (version runs stripped), timezone, screen WxH,
//                        language, deviceMemory, hardwareConcurrency, canvas
//                        dataURL, WebGL vendor|renderer, audio-buffer length.
//                        Task 425 REPLICATED THE FULL PROTOCOL in pure Node
//                        (scripts/ak_*): the MJ/MM/Ms chain decoded from the
//                        bundle and proven BYTE-EXACT against the real browser
//                        (same seed → identical Borth chain part), sarn+vorf
//                        answering 200 {ok:true}. RESULT: /bnsi still 404s
//                        ("content not found / region") FOR THE REAL BROWSER
//                        TOO from this datacenter egress — movies, serials,
//                        every title tried, and the browser's OWN request
//                        bytes replayed with Chrome TLS — a REGION/LICENSE
//                        gate at the content step, not an attestation gap.
//                        Same operator-flip class as vidy: a permitted-region
//                        egress (residential/ISP proxy) is the only path.
//                        NOT shipped as a source per "only add if it works".
//
// THIS ENGINE (server2 only):
//   1. GET videodb.cloud/embed/player.php?type=movie&id=<tmdb>&lang=ka
//        or /embed/splayer.php?type=serial&id=<tmdb>&season=<s>&episode=<e>
//      (Referer: https://tenies.space/ — the embed answers 200 without it,
//      the header is kept as honest attribution; got-scraping rung with
//      Task-390 entry/final-hop egress policy, guarded-probe fallback rung)
//   2. Parse every "file": "[QUALITY]{Lang}url;{Lang}url;..." value.
//      Serials: one "file" per episode → pick by /EP(\d+)/ in the URL.
//   3. One card per (url, language). Quality: filename marker FIRST
//      (_4K/_2160, _HD, _SD), else the site's own bucket — EXCEPT the 4K
//      bucket alone NEVER claims 4K: measured on Inception (tmdb 27205) the
//      [4K] bucket lists the same *_HD.mp4 URLs as the HD bucket (the site's
//      quality labels are UI buckets, not file facts). Real bytes/bitrate
//      arrive later from the probe layer (Task 416c machinery) — nothing is
//      fabricated here.
//   4. cdn3-videodb.online is verified plain-206 — cards ship a browser UA
//      only (no Referer → no /proxy hop; direct playback).

const { boundedFetchText } = require('../utils/bounded-read.cjs');
const { guardedProbeFetch, assertPublicProbeEntry, assertPublicFinalHopUrl } = require('../utils/guardedProbe.cjs');

const EMBED_BASE = 'https://videodb.cloud';
const SITE_REFERER = 'https://tenies.space/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const REQUEST_TIMEOUT_MS = 12000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 300;

// Russian embed tokens → English audio labels (measured set; unknown tokens
// pass through unchanged — never guessed).
const LANG_MAP = {
  'Грузинский': 'Georgian',
  'Русский': 'Russian',
  'Английский': 'English',
  'Украинский': 'Ukrainian',
  'Казахский': 'Kazakh',
  'Немецкий': 'German',
  'Французский': 'French',
  'Испанский': 'Spanish',
  'Итальянский': 'Italian',
  'Японский': 'Japanese',
  'Корейский': 'Korean',
  'Турецкий': 'Turkish',
  'Польский': 'Polish',
  'Армянский': 'Armenian',
  'Хинди': 'Hindi',
};
function langLabel(raw) {
  const t = String(raw || '').trim();
  if (!t) return null;
  return LANG_MAP[t] || t;
}

// got-scraping loader (Chrome TLS fingerprint — repo convention)
let _gs = null;
async function getGs() {
  if (_gs !== null) return _gs;
  try { _gs = (await import('got-scraping')).gotScraping; }
  catch { _gs = false; }
  return _gs;
}

async function fetchEmbed(path, { timeout = REQUEST_TIMEOUT_MS } = {}) {
  const url = new URL(path, EMBED_BASE);
  const headers = { 'User-Agent': UA, 'Referer': SITE_REFERER, 'Accept': 'text/html,*/*' };
  const gs = await getGs();
  if (gs) {
    assertPublicProbeEntry(url.href); // Task 390: assert the host we CONNECT to
    const res = await gs.get(url.href, { headers, timeout: { request: timeout }, throwHttpErrors: false });
    assertPublicFinalHopUrl(res && res.url);
    return { status: res.statusCode, body: String(res.body || '') };
  }
  const r = await guardedProbeFetch(url.href, { headers, signal: AbortSignal.timeout(timeout) });
  return { status: r.status, body: await boundedFetchText(r) };
}

// ── Parsing ──────────────────────────────────────────────────────────────────
// One "file" value looks like (real Inception sample, unescaped):
//   "[SD]{Русский}https://cdn3-videodb.online/.../Inception_2010_RUS_HD.mp4;{Грузинский}...;{Английский}...;,[HD]{...}...;,[4K]{...}...;"
// Grammar: bucket segments "[BUCKET]{Lang}URL;{Lang}URL;" — a URL may repeat
// across buckets (measured). Returns [{ bucket, lang, url }].

const FILE_KEY_RE = /"file"\s*:\s*"((?:[^"\\]|\\.)*)"/g;

function parseFileString(value) {
  const out = [];
  const s = String(value || '');
  if (!s) return out;
  const segRe = /\[([^\[\]]+)\]([^\[]*)/g;
  let seg;
  while ((seg = segRe.exec(s)) !== null) {
    const bucket = seg[1].trim();
    const body = seg[2];
    const itemRe = /\{([^}]*)\}\s*(https?:\/\/[^\s;]+)\s*;?/g;
    let item;
    while ((item = itemRe.exec(body)) !== null) {
      const url = item[2].trim().replace(/[)\]],*$/, '');
      if (!/^https?:\/\//i.test(url)) continue;
      out.push({ bucket, lang: langLabel(item[1]), url });
    }
  }
  return out;
}

function qualityFor(url, bucket) {
  const u = String(url || '');
  if (/_4K|[_\-.]2160p?/i.test(u)) return '4K';
  if (/[_\-.]HD(?:[_\-.]|\.mp4|$)/i.test(u)) return 'HD';
  if (/[_\-.]SD(?:[_\-.]|\.mp4|$)/i.test(u)) return 'SD';
  const b = String(bucket || '').trim().toUpperCase();
  // Measured upstream behavior (Inception tmdb 27205): the [4K] bucket lists
  // the same *_HD.mp4 files as the HD bucket — a bucket alone never claims 4K.
  if (b === '4K' || b === '2160P') return 'HD';
  if (b === 'HD' || b === '1080P') return 'HD';
  if (b === 'SD' || b === '480P') return 'SD';
  return b || 'Auto';
}

function parseEmbedHtml(html) {
  const out = [];
  FILE_KEY_RE.lastIndex = 0;
  let m;
  while ((m = FILE_KEY_RE.exec(String(html || ''))) !== null) {
    let val;
    try { val = JSON.parse(`"${m[1]}"`); } catch { continue; }
    out.push(...parseFileString(val));
  }
  return out;
}

function episodeOf(url) {
  const m = /EP(\d{1,3})/i.exec(String(url || ''));
  return m ? parseInt(m[1], 10) : null;
}

// ── Cache (success-only, repo convention) ────────────────────────────────────
const cache = new Map(); // key → { at, entries }
function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) { cache.delete(key); return null; }
  return hit.entries;
}
function cachePut(key, entries) {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), entries });
}

// ── Public API ───────────────────────────────────────────────────────────────
async function getStreams({ tmdbId, mediaType, season, episode } = {}) {
  const id = String(tmdbId || '').trim();
  if (!id) return [];
  const isSeries = mediaType === 'series' || (season !== undefined && season !== null);
  const s = Math.max(1, parseInt(season, 10) || 1);
  const e = Math.max(1, parseInt(episode, 10) || 1);
  const key = `${id}:${isSeries ? 'tv' : 'movie'}:${isSeries ? s : '-'}`;
  const cached = cacheGet(key);
  if (cached) return filterEp(cached, isSeries, e);

  const path = isSeries
    ? `/embed/splayer.php?type=serial&id=${encodeURIComponent(id)}&color=5e68f2&season=${s}&episode=${e}&lang=ka&rl=`
    : `/embed/player.php?type=movie&id=${encodeURIComponent(id)}&color=5e68f2&lang=ka&rl=`;

  let status, body;
  try {
    ({ status, body } = await fetchEmbed(path));
  } catch (err) {
    console.log(`[tenies] embed fetch failed: ${String(err?.message || err).slice(0, 90)}`);
    return [];
  }
  if (status !== 200 || !body) {
    console.log(`[tenies] embed HTTP ${status} (honest zero)`);
    return [];
  }

  const entries = parseEmbedHtml(body);
  if (entries.length === 0) {
    console.log(`[tenies] tmdb ${id}: no file list (honest zero)`);
    return [];
  }

  // One card per (url, lang); a URL repeating across buckets keeps its FIRST
  // quality verdict (filename marker wins by construction of qualityFor).
  const seen = new Map();
  for (const ent of entries) {
    const q = qualityFor(ent.url, ent.bucket);
    const k = `${ent.url}|${ent.lang || ''}`;
    if (seen.has(k)) continue;
    seen.set(k, {
      url: ent.url,
      quality: q,
      name: 'Tenies',
      audioLang: ent.lang || undefined,
    });
  }
  const rows = [...seen.values()];
  cachePut(key, rows);
  return filterEp(rows, isSeries, e);
}

function filterEp(rows, isSeries, ep) {
  if (!isSeries) return rows;
  const picked = rows.filter((r) => episodeOf(r.url) === ep);
  // Honest zero when the season list has no such episode — no guessing.
  return picked;
}

module.exports = {
  getStreams,
  parseFileString,
  parseEmbedHtml,
  qualityFor,
  langLabel,
  episodeOf,
  LANG_MAP,
  cache,
};
