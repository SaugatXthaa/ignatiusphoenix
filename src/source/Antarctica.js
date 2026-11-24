// src/source/Antarctica.js — Antarctica (direct-file aggregator) — Task 489
//
// Source package supplied by the owner (upload/antarctica-source.zip — the
// Sootio addon's "Antarctica" provider package: lib/http-streams/providers/
// pixeldrain + r2mirror). Verified BEFORE a line of integration code:
//
//   • the package's lanes are INDEX-DRIVEN (no site scraping): Pixeldrain
//     direct files via (a) a local SQLite index, (b) remote JSON indexes,
//     (c) curated pixeldrain lists; Cloudflare R2 direct files via a JSON
//     index / static URL template. With no index data every lane returns
//     zero — so "make it work" required building the content seed ourselves.
//   • the package's third lane, VapLayer (streamdata.vaplayer.ru/api.php), is
//     the SAME API our existing PlayImdb source already rides — Task 487
//     measured it as a duplicate and rejected it; the verdict stands here
//     (adding it would ship duplicate cards under a second name).
//   • SEED (verified live 2026-11-08, scripts/task489_*.py): One Pace — the
//     fan recut of One Piece — publishes every arc on pixeldrain. The
//     onepace.net/watch catalog was extracted (38 arcs) and ALL 192 pixeldrain
//     list ids were verified live via the pixeldrain API (0 failures):
//     101 sub + 85 dub packs across 480p/720p/1080p. Per-episode bindings come
//     from the site's own "Covered anime episodes" data (475 episodes with
//     exact original-episode ranges; the one unnumbered row is the "Episode of
//     East Blue" special). TMDB season offsets for One Piece (37854) were
//     verified against the live TMDB season counts (S2E1=62, S4E1=92).
//     The April-fools gag arc + the fan-letter special are EXCLUDED (no
//     honest episode binding). Seed = src/vendor/antarctica/onepace-catalog.json.
//   • pixeldrain direct files: HTTP 206 Range-seekable, NO Referer (the
//     buildStreamResults NO_REFERER_HOSTS class — direct-play CDN). The
//     ?download param flips Content-Disposition to attachment — our Task-92
//     law strips it, the card url is bare https://pixeldrain.dev/api/file/{id}.
//   • SELF-GROWN INDEX (the Sootio pd-index design, ported): src/utils/
//     antarcticaIndex.cjs observes pixeldrain api/file URLs in OUR OWN
//     resolved cards (StreamResolver ship boundary) and records
//     (fileId, name, size, quality, contentId, s/e) in Turso. Antarctica
//     serves those files as instant direct-file cards even when the origin
//     source is slow/dead. Fire-and-forget, fail-open, row-ceilinged.
//   • SUBTITLES / DUB honesty: One Pace packs are MP4s — "En Sub" packs carry
//     burned-in English hardsubs with the Japanese audio; "En Dub" packs carry
//     the English dub track. Cards label audioTracks (Japanese / English) and
//     the sub/dub face in the description. No fake sidecar tracks are invented.
//     Remote-index/R2 rows that DO carry a subUrl ship real sidecar tracks.
//   • 4K honesty: the quality parser handles 2160p/4K names and any self-grown
//     or index row claiming 2160p ships a 4K badge; the seed's ceiling is
//     1080p, so the source never claims 4K the seed cannot deliver (the same
//     law Task 452 applied to vidly's "upto 4K" request).
//
// Env lanes (operator-configurable, Sootio schema):
//   ANTARCTICA_INDEX_URLS      comma-separated remote JSON indexes
//                              (rows: fileId|url, imdbId, tmdbId, type,
//                              season, episode, title, name, size, quality,
//                              languages, subUrl?)
//   ANTARCTICA_LIST_URLS       comma-separated pixeldrain list ids/urls
//                              (runtime title-binding match, Sootio law)
//   ANTARCTICA_R2_INDEX_URLS   comma-separated R2 JSON indexes (rows carry url)
//   ANTARCTICA_R2_URL_TEMPLATE static R2 layout, e.g.
//                              https://pub-xxx.r2.dev/{type}/{imdbId}/{quality}.mkv
//   ANTARCTICA_LIVE_DIRS       comma-separated shared-dir ids — the Task-502
//                              per-title LIVE DIR SEARCH lane (the upstream
//                              2026-11-09 package's artic engine; full env set
//                              documented in antarcticaLibrary.cjs; fires only
//                              when the self-grown index is thin, default <30
//                              rows; records self-grow the index)

import { createRequire } from 'module';
import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, getImdbIdFromTmdbId, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { assertPublicProbeUrl } from '../utils/guardedProbe.cjs';
import { boundedFetchJson } from '../utils/bounded-read.cjs'; // Task 621 audit (run-16, L2): bounded upstream body reads

const require_ = createRequire(import.meta.url);
const antarcticaIndex = require_('../utils/antarcticaIndex.cjs');
// Task 502: the per-title LIVE DIR SEARCH face (the upstream 2026-11-09
// package's pd-live-search, ported into the library module — one fsdir home).
const antarcticaLibrary = require_('../utils/antarcticaLibrary.cjs');
const { liveDirSearch, liveMinLocal } = antarcticaLibrary;

let _seed = null;
function loadSeed() {
  if (_seed) return _seed;
  try { _seed = require_('../vendor/antarctica/onepace-catalog.json'); }
  catch (e) { console.error(`[antarctica] seed load failed: ${e?.message || e}`); _seed = null; }
  return _seed;
}

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const PD_API_BASE = (process.env.ANTARCTICA_PD_API_BASE || 'https://pixeldrain.com/api').replace(/\/+$/, '');
const PD_STREAM_HOST = process.env.ANTARCTICA_PD_STREAM_HOST || 'pixeldrain.dev';
const FETCH_TIMEOUT = 6000;
const INTERNAL_BUDGET_MS = 15000;
// Task 492: MAX_CARDS retired — the cap is now maxStreamsCap()
// (ANTARCTICA_MAX_STREAMS, the updated package's law: unset→500, 0=unlimited).

// ─── pixeldrain API (lists + file info), cached + single-flight ───
const listCache = new Map();   // listId → { data, ts }
const listInflight = new Map();
const LIST_TTL = 6 * 60 * 60 * 1000;      // lists are near-immutable
const infoCache = new Map();   // fileId → { name, size } | null
const INFO_TTL = 24 * 60 * 60 * 1000;

async function pdFetch(path) {
  const url = `${PD_API_BASE}${path}`;
  try { assertPublicProbeUrl(url); } catch { return null; }
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT),
    });
    if (!res.ok) return null;
    return await boundedFetchJson(res); // Task 621 audit (run-16, L2): bounded read
  } catch { return null; }
}

async function pdList(listId) {
  const cached = listCache.get(listId);
  if (cached && Date.now() - cached.ts < LIST_TTL) return cached.data;
  const running = listInflight.get(listId);
  if (running) return running;
  const p = (async () => {
    try {
      const d = await pdFetch(`/list/${encodeURIComponent(listId)}`);
      const data = d && d.files ? d : null;
      if (data) listCache.set(listId, { data, ts: Date.now() });
      if (listCache.size > 400) listCache.clear();
      return data;
    } finally { listInflight.delete(listId); }
  })();
  listInflight.set(listId, p);
  return p;
}

async function pdFileInfo(fileId) {
  const cached = infoCache.get(fileId);
  if (cached !== undefined) return cached;
  const d = await pdFetch(`/file/${encodeURIComponent(fileId)}/info`);
  const out = d && d.success !== false && d.name ? { name: String(d.name), size: Number(d.size) || null } : null;
  if (infoCache.size > 2000) infoCache.clear();
  infoCache.set(fileId, out);
  return out;
}

// ─── name parsing — CANONICAL implementations (Task 491) live in
// src/utils/antarcticaParse.cjs: the UPDATED Sootio package's laws ported
// once and shared with the library/harvest modules so the lanes can never
// drift. Key deltas vs the previous inline copies:
//   • parseSeasonEpisodeFromName accepts 1–4-digit bracketed ABSOLUTE episodes
//     (One Piece is past ep 1100 — the old 3-digit cap made "[1000]" files
//     match ANY episode of a bound series), rejects year-like and bare
//     resolution numbers, and parses the "Wano 54 [480p]" suffix form.
//   • parseQualityTagsFromName surfaces Remux / HDR10+ / DV / HDR / Atmos /
//     Lossless premium tags for the badge.
//   • qualityRank/sortByQuality — the 4K/remux-first ordering law.
//   • detectLanguagesFromName — wider map (en sub/dub needles, kdrama +
//     indian-language coverage).
//   • isJunkStreamName — button-label/boilerplate filter (upstream fix #5).
const antarcticaParse = require_('../utils/antarcticaParse.cjs');
const parseQuality = antarcticaParse.parseQualityFromName;
const detectLangs = antarcticaParse.detectLanguagesFromName;
const parseSeasonEpisode = antarcticaParse.parseSeasonEpisodeFromName;
const isJunkStreamName = antarcticaParse.isJunkStreamName;
const qualityRankOf = antarcticaParse.qualityRank;
const sortByQuality = antarcticaParse.sortByQuality;
const qualityTagsOf = antarcticaParse.parseQualityTagsFromName;
const parseListRef = antarcticaParse.parsePixeldrainListRef;

const heightToQuality = { 2160: '2160p', 1440: '1440p', 1080: '1080p', 720: '720p', 540: '540p', 480: '480p', 360: '360p' };

const heightOf = (q) => ({ '2160p': 2160, '1440p': 1440, '1080p': 1080, '720p': 720, '540p': 540, '480p': 480, '360p': 360 }[q] || null);

// ─── seed (One Pace) matching ───

// Requested TMDB (S,E) → original absolute episode via the VERIFIED offsets
// (bundled from the live TMDB season counts; see the seed header).
function absoluteEpisodeOf(seed, season, episode) {
  if (!Number.isFinite(Number(season))) return null;
  const offs = seed?.tmdb?.seasonOffsets || {};
  const s = Number(season);
  if (s <= 1) return Number(episode) || null; // S1 has no offset
  const off = Number(offs[String(s)]);
  if (!Number.isFinite(off)) return null;
  return off + (Number(episode) || 0);
}

function rangesContain(ranges, ep) {
  if (!Number.isFinite(ep)) return false;
  for (const [a, b] of (ranges || [])) {
    const na = Number(a), nb = Number(b == null ? a : b);
    if (Number.isFinite(na) && Number.isFinite(nb) && ep >= na && ep <= nb) return true;
  }
  return false;
}

// find the One Pace episode of an arc whose covered range contains `ep`
// (first match in arc order — One Pace's own overlap convention).
function episodeFor(arc, ep) {
  for (const e of (arc.episodes || [])) {
    if (rangesContain(e.covers, ep)) return e;
  }
  return null;
}

function bestListFor(arc, kind) {
  const prefs = [kind, `${kind}-extended`];
  const qOrder = ['1080p', '720p', '480p'];
  for (const b of prefs) {
    const bucket = arc.lists?.[b];
    if (!bucket) continue;
    for (const q of qOrder) if (bucket[q]) return { id: bucket[q], quality: q, kind: b };
    // any quality present
    const firstQ = Object.keys(bucket)[0];
    if (firstQ) return { id: bucket[firstQ], quality: firstQ, kind: b };
  }
  return null;
}

function escapeReg(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Match a pack file to the requested One Pace episode ordinal.
// Files look like: "[One Pace][69-71] Arlong Park 01 [1080p][En Sub][HASH].mp4"
// — arc title + zero-padded ordinal as separate words; "01.5" specials carry a
// dot (must NOT match a plain "01" request and vice versa); extended cuts run
// "02 - Extended Cut".
function ordinalRegex(arcTitle, ordinal) {
  const num = parseFloat(String(ordinal));
  if (!Number.isFinite(num)) return null;
  const isFloat = !Number.isInteger(num);
  // zero-padding: 0*(num); "01" request must not match "01.5" (the (?![\d.])
  // lookahead rejects a trailing dot) and never "10"/"11" (the word boundary
  // is enforced by the lookahead, not by \b, so "0*1(?![\d.])" rejects "10").
  const ord = isFloat ? `0*${String(num).replace('.', '\\.')}(?![\\d.])` : `0*${num}(?![\\d.])`;
  try { return new RegExp(`${escapeReg(arcTitle)}\\s+${ord}`, 'i'); }
  catch { return null; }
}

// ─── card building (OneTouchTV shape — the measured merged-pipeline contract) ───

function pdFileUrl(fileId) {
  return `https://${PD_STREAM_HOST}/api/file/${encodeURIComponent(fileId)}`;
}

// Task 493 (owner: "fix the formatter for antartica audio it showing japanes
// and english for all kinds of movies, series, animes while movies has
// english, hindi, and other different language, make it show the real formats
// fetched not hardcoded for any of the formats, also for all sources not
// hardcoded formats"): the Audio: card face renders ONLY real, fetched
// language data —
//   1. an explicit audio face (One Pace lanes: En Sub packs = Japanese audio,
//      En Dub packs = English dub — real pack-kind data) maps EVERY language
//      through LANG_CC (the old inline map recognized english/japanese only
//      and silently dropped anything else);
//   2. lanes without an explicit face derive it from the REAL detected
//      languages (index row.languages / detectLangs(releaseName) — hindi,
//      tamil, telugu, korean, …);
//   3. when NOTHING is known the face is [multi] alone — the old hardcoded
//      [multi, en, ja] fallback stamped "English, Japanese" onto every card
//      regardless of the actual audio (the reported bug). StreamResolver §10
//      re-derives languages from the release name downstream when a card
//      ships [multi]-only, so nothing is lost — and nothing is invented.
const LANG_CC = {
  english: CountryCode.en, 'english dub': CountryCode.en,
  japanese: CountryCode.ja, hindi: CountryCode.hi, tamil: CountryCode.ta,
  telugu: CountryCode.te, malayalam: CountryCode.ml, kannada: CountryCode.kn,
  korean: CountryCode.ko, spanish: CountryCode.es, french: CountryCode.fr,
  german: CountryCode.de, italian: CountryCode.it, portuguese: CountryCode.pt,
  russian: CountryCode.ru, arabic: CountryCode.ar, chinese: CountryCode.zh,
  polish: CountryCode.pl, vietnamese: CountryCode.vi, thai: CountryCode.th,
  indonesian: CountryCode.id,
};

function buildCard({ fileId, url, name, size, quality, langs, audio, kindLabel, title, description, subtitles, serverLabel }) {
  const finalUrl = url || pdFileUrl(fileId);
  let u;
  try { u = new URL(finalUrl); } catch { return null; }
  try { assertPublicProbeUrl(u.href); } catch { return null; }
  const q = quality || parseQuality(name) || null;
  const height = heightOf(q);
  const detected = (langs && langs.length ? langs : detectLangs(name)) || [];
  // Task 491: premium release tags (Remux/HDR10+/DV/HDR/Atmos/Lossless) parsed
  // from the release name surface in the badge — 4K/remux/high-bitrate
  // releases stand out exactly like on the updated package's stream cards.
  const tags = qualityTagsOf(name || q || '');
  const tagStr = tags.length ? ` · ${tags.join(' ')}` : '';
  const backend = serverLabel || 'Pixeldrain';
  // The Audio: face — REAL data only (law in the LANG_CC header comment):
  // explicit audio wins, then detected release-name languages, then [multi].
  const faceLangs = (Array.isArray(audio) && audio.length ? audio : detected)
    .map((l) => LANG_CC[String(l || '').toLowerCase().trim()])
    .filter(Boolean);
  const countryCodes = [CountryCode.multi, ...new Set(faceLangs)];
  const meta = {
    countryCodes,
    title: `${title} — Antarctica · ${backend}${q ? ` · ${q}` : ''}${tagStr}${kindLabel ? ` · ${kindLabel}` : ''}`,
    description,
    sourceId: 'antarctica',
    sourceLabel: 'Antarctica',
    nuvioProvider: true,          // NuvioExtractor no-Referer direct pass-through
    serverName: backend,
    ...(height && { height }),
    ...(Number(size) > 0 && { bytes: Number(size) }),
    ...(name && { releaseName: name }),   // enrichMeta codec/sourceType/audio grammar
    ...(detected.length && { detectedLanguages: detected }),
    ...(Array.isArray(audio) && audio.length && { audioTracks: audio }),
    ...(Array.isArray(subtitles) && subtitles.length && {
      subtitles: subtitles
        .filter((s) => s && s.url && /^https?:\/\//i.test(s.url))
        .slice(0, 12)
        .map((s, i) => ({ id: `antarctica-${i}`, url: s.url, lang: s.lang || 'en' })),
    }),
  };
  return { url: u, format: Format.mp4, meta };
}

// ─── remote JSON index lanes (Sootio schema) ───
const remoteCache = new Map(); // url → { rows, ts }
const REMOTE_TTL = 30 * 60 * 1000;

async function fetchRemoteJson(url, timeoutMs = 8000) {
  const cached = remoteCache.get(url);
  if (cached && Date.now() - cached.ts < REMOTE_TTL) return cached.rows;
  try { assertPublicProbeUrl(url); } catch { return []; }
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) { remoteCache.set(url, { rows: [], ts: Date.now() }); return []; }
    const json = await boundedFetchJson(res); // Task 621 audit (run-16, L2): bounded read
    const entries = Array.isArray(json) ? json : (Array.isArray(json?.items) ? json.items : []);
    const rows = entries.filter((e) => e && (e.fileId || e.file_id || e.url || e.listId || e.list_id));
    if (remoteCache.size > 20) remoteCache.clear();
    remoteCache.set(url, { rows, ts: Date.now() });
    return rows;
  } catch {
    remoteCache.set(url, { rows: [], ts: Date.now() });
    return [];
  }
}

// Task 492 — the UPDATED package's matchesMedia law (BF1 + BF2), verbatim:
// id-first (imdb/tmdb overlap), then a normalized-title fallback with a year
// check — entries carrying neither an id hit nor an overlapping title can
// never prove they belong to the request and are rejected (BF1). Series
// narrowing is RANGE-AWARE: remote rows may carry arc-pack ranges
// (episode..episodeEnd, e.g. [3-5]) exactly like index rows (BF2).
function rowMatchesMedia(row, { rawId, tmdbNum, type, season, episode, titleNorm, year }) {
  const rowImdb = String(row.imdbId || row.imdb_id || '').toLowerCase();
  const rowTmdb = Number(row.tmdbId || row.tmdb_id);
  const idHit = (rawId && rowImdb && rowImdb === String(rawId).toLowerCase()) ||
    (Number.isFinite(Number(tmdbNum)) && rowTmdb && rowTmdb === Number(tmdbNum));
  let titleHit = false;
  if (!idHit && titleNorm) {
    const rowTitle = String(row.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    titleHit = Boolean(rowTitle) && (rowTitle.includes(titleNorm) || titleNorm.includes(rowTitle)) &&
      !(year && row.year != null && Number(row.year) !== Number(year));
  }
  if (!idHit && !titleHit) return false;
  const rowType = String(row.type || '').toLowerCase();
  if (rowType === 'movie' && type !== 'movie') return false;
  if (rowType === 'series') {
    if (type !== 'series') return false;
    if (Number.isFinite(Number(season)) && row.season != null && Number(row.season) !== Number(season)) return false;
    if (Number.isFinite(Number(episode)) && row.episode != null) {
      const start = Number(row.episode);
      const end = row.episodeEnd != null && row.episodeEnd !== '' ? Number(row.episodeEnd) : start;
      if (Number(episode) < start || Number(episode) > end) return false;
    }
  }
  return true;
}

// Task 492 — the updated package's per-provider cap law (PIXELDRAINHUB_MAX_
// STREAMS analogue): quality-sorted cards are capped AFTER the sort so
// premium entries always survive truncation. Unset → 500 (the package README's
// documented default); 0 = unlimited (naturally bounded by the index row
// ceiling + a hard guard). Previously a hard 30-card slice regardless of
// index size — the owner bar "returns more than 100's of playable streams"
// asked for exactly the package behaviour.
function maxStreamsCap() {
  const raw = parseInt(process.env.ANTARCTICA_MAX_STREAMS, 10);
  if (!Number.isFinite(raw) || raw < 0) return 500;
  return Math.min(raw, 2000);
}

// static R2 URL template expansion (Sootio r2mirror law; {year} placeholder
// added in the updated package)
function templateRows(template, { rawId, tmdbNum, type, season, episode, title, year }) {
  if (!template) return [];
  const out = [];
  for (const q of ['2160p', '1080p', '720p', '480p']) {
    let url = template
      .replace('{type}', type === 'series' ? 'series' : 'movies')
      .replace('{imdbId}', String(rawId || ''))
      .replace('{tmdbId}', tmdbNum != null ? String(tmdbNum) : '')
      .replace('{title}', String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-'))
      .replace('{year}', year != null ? String(year) : '')
      .replace('{season}', String(season ?? 1).padStart(2, '0'))
      .replace('{episode}', String(episode ?? 1).padStart(2, '0'))
      .replace('{quality}', q);
    if (/[{}]/.test(url)) continue;
    out.push({
      url,
      name: `${title || rawId} ${q}${type === 'series' ? ` S${String(season ?? 1).padStart(2, '0')}E${String(episode ?? 1).padStart(2, '0')}` : ''}.mkv`,
      quality: q,
      type,
      season, episode,
    });
  }
  return out;
}

export class Antarctica extends Source {
  constructor(fetcher) {
    super();
    this.id = 'antarctica';
    this.label = 'Antarctica';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en, CountryCode.ja];
    this.baseUrl = 'https://pixeldrain.com';
    this.fetcher = fetcher;
    // Direct-file URLs are stable (no tokens); the self-grown index refreshes
    // per resolve. 15min non-empty TTL (Source base cap) is plenty.
    this.ttl = 15 * 60 * 1000;
    // Task 490: the 'OnePace' tag selects the monitor's One Pace probe pool
    // (SourceMonitor ONEPACE_PROBES — the Task-416 tag-driven pool precedent).
    // Without it the general basket structurally zeroed on this content-scoped
    // source (it carries ONLY One Pace / One Piece direct files — 0/8 on the
    // standard probes) and the /stream monitor-down gate then skipped the
    // source in EVERY real round while isolated probes kept delivering.
    this.tags = ['Direct', '1080p', 'Anime', 'Subtitles', 'Dub', 'OnePace'];
    this.animeOnly = false;
    // The merged card pipeline needs the Nuvio routing flag (Task 487 law):
    // pixeldrain answers bare (no Referer) — NuvioExtractor ships it DIRECT.
    this.usesNuvioExtractor = true;
  }

  async handleInternal(ctx, type, id) {
    const t0 = Date.now();
    const budgetLeft = () => INTERNAL_BUDGET_MS - (Date.now() - t0);
    const rawId = id?.id || String(id || '');
    if (!rawId) return [];
    const seed = loadSeed();

    // Resolve the TMDB identity (cheap; also drives the One Piece seed match).
    let tmdbId = null;
    try { tmdbId = await getTmdbId(this.fetcher, ctx, id); } catch { tmdbId = null; }
    if (tmdbId && !tmdbId.id) tmdbId = null;
    const [name, year] = tmdbId ? await getTmdbNameAndYear(this.fetcher, ctx, tmdbId) : [null, null];
    const isTv = Boolean(tmdbId?.season);
    const season = isTv ? (tmdbId.season || 1) : undefined;
    const episode = isTv ? (tmdbId.episode || 1) : undefined;
    const title = name
      ? (name + (isTv ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year || ''})`)).trim()
      : String(rawId);
    const tmdbNum = tmdbId ? Number(tmdbId.id) : NaN;

    // Task 491: imdb alias of the same title — library rows are Cinemeta-bound
    // to imdb ids while some rounds request the tmdb form; the index query
    // searches both (cheap: the TMDB external_ids lookup is cached upstream).
    let imdbAlias = null;
    if (/^tt\d+/i.test(String(rawId))) imdbAlias = String(rawId);
    else if (tmdbId) {
      try { imdbAlias = (await getImdbIdFromTmdbId(this.fetcher, ctx, tmdbId))?.id || null; } catch { imdbAlias = null; }
    }

    const cards = [];
    const seenFiles = new Set();

    // Task 504-r2: does THIS request bind the One Pace seed title? The vendor
    // seed's One Pace rows (and any captured One Pace files) name episodes in
    // ABSOLUTE space ([One Pace][1091-1092]) — the refinement's reconciliation
    // below keys on this, because every row query() returns for an One Pace
    // request is One Pace-bound (the content_id filter guarantees it).
    const onePaceRequest = Boolean(seed
      && (String(rawId).toLowerCase() === String(seed.tmdb?.imdb || '').toLowerCase()
        || tmdbNum === Number(seed.tmdb?.onePiece)));

    // ── Lane 1: One Pace seed (the verified content path) ──
    // Binds when the request IS One Piece (raw imdb form or the tmdb form).
    if (onePaceRequest) {
      try {
        const abs = isTv ? absoluteEpisodeOf(seed, season, episode) : null;
        const arcs = [];
        if (isTv && Number.isFinite(abs)) {
          for (const arc of (seed.arcs || [])) {
            if (rangesContain(arc.arcEps, abs) && arc.lists && Object.keys(arc.lists).length) arcs.push(arc);
          }
        }
        for (const arc of arcs.slice(0, 2)) {
          const ep = episodeFor(arc, abs);
          if (!ep) continue;
          // Task 489 r2 (prod-measured, /debug/source timedOut durationMs=35001
          // with zero logs): the per-kind list expansions were SEQUENTIAL —
          // Render's egress makes a pixeldrain list call cost its full 8s
          // bound, so 2 arcs × 2 kinds burned 32s inside the 35s debug/
          // resolve budget and the source shipped nothing. Both kinds' lists
          // now resolve in PARALLEL per arc (arcs stay sequential — usually
          // one), and the whole lane rides the internal budget below.
          const kinds = ['sub', 'dub'];
          const bests = kinds.map((kind) => ({ kind, best: bestListFor(arc, kind) }));
          const lists = await Promise.all(bests.map(({ best }) => (best ? pdList(best.id) : Promise.resolve(null))));
          for (let i = 0; i < bests.length; i++) {
            const { kind, best } = bests[i];
            if (!best) continue;
            const list = lists[i];
            const files = Array.isArray(list?.files) ? list.files : [];
            const re = ordinalRegex(arc.title, ep.n);
            let hit = null;
            if (re) {
              for (const f of files) {
                if (!f?.id || seenFiles.has(f.id)) continue;
                if (re.test(String(f.name || ''))) { hit = f; break; }
              }
            }
            // single-file packs (Gaimon class) serve for any episode of the arc
            if (!hit && files.length === 1 && files[0]?.id && !seenFiles.has(files[0].id)) hit = files[0];
            if (!hit) continue;
            seenFiles.add(hit.id);
            const kindLabel = kind === 'dub' ? 'En Dub' : 'En Sub (hardsub)';
            const audio = kind === 'dub' ? ['English'] : ['Japanese'];
            const card = buildCard({
              fileId: hit.id,
              name: String(hit.name || ''),
              size: Number(hit.size) || null,
              quality: best.quality,
              audio,
              kindLabel,
              title,
              description: `One Pace recut · ${arc.title}${ep.title ? ` — “${ep.title}”` : ''} · direct pixeldrain file (seekable) · ${kind === 'dub' ? 'English dubbed audio' : 'Japanese audio with burned-in English subs'}`,
            });
            if (card) cards.push(card);
          }
        }
        if (!cards.length) {
          console.log(`[antarctica] seed: no One Pace file for ${title} (abs ep ${abs})`);
        }
      } catch (e) {
        console.log(`[antarctica] seed lane error: ${e?.message || e}`);
      }
    }

    let indexRowCount = 0; // Task 502: the live-search MIN_LOCAL gate input
    // ── Lane 2: self-grown index (pixeldrain files observed in our own rounds
    // + Task-491 library/harvest/remote-lane ingests) ──
    if (budgetLeft() > 3000) try {
      const rows = await antarcticaIndex.query(rawId, type, season, episode,
        { extraContentIds: imdbAlias && imdbAlias !== rawId ? [imdbAlias] : [] });
      indexRowCount = Array.isArray(rows) ? rows.length : 0;
      // Task 491: the index can now hold many rows per title (library ingest) —
      // enrich only the TOP-QUALITY rows (previously: the first 12 in insertion
      // order, which could crowd out 4K rows behind low-quality ones).
      const rankable = rows.filter((r) => r && (r.file_id || r.url) && !seenFiles.has(r.file_id || r.url)
        && !(r.name && isJunkStreamName(r.name)));
      rankable.sort((a, b) => qualityRankOf({ quality: b.quality, name: b.name || '', size: b.size || 0 })
        - qualityRankOf({ quality: a.quality, name: a.name || '', size: a.size || 0 }));
      // Task 492: the package's cap law — the quality-sorted rows are capped
      // AFTER the sort (maxStreamsCap law), not at a fixed 12. Named rows need
      // NO network and are unlimited; only NAMELESS pixeldrain ids get an
      // info lookup (rs:/url rows are not pd files).
      const cap = maxStreamsCap();
      const slice = cap > 0 ? rankable.slice(0, cap) : rankable.slice(0, 2000);
      // Task 489 r2: name enrichment was SEQUENTIAL (≤12 × 8s = 96s worst case
      // — the same prod hang class). Enrich in PARALLEL, capped at 12 —
      // Render's egress makes a pixeldrain call cost its FULL timeout bound.
      const needInfo = slice.filter((r) => !r.name && !r.url && /^[A-Za-z0-9]{4,16}$/.test(String(r.file_id || '')))
        .slice(0, 12);
      const infos = new Map();
      await Promise.all(needInfo.map(async (r) => {
        try { infos.set(r.file_id, await pdFileInfo(r.file_id)); } catch { infos.set(r.file_id, null); }
      }));
      for (const r of slice) {
        const info = infos.get(r.file_id) || null;
        let name = r.name;
        let size = r.size;
        if (info) { name = info.name; size = size || info.size; }
        seenFiles.add(r.file_id || r.url);
        // Task 492: the package's post-enrichment filename refinement — a
        // revealed name can contradict the id-binding (e.g. a nameless row
        // whose info turns out to be S03E07 while the request is S03E01);
        // series rounds skip contradictory rows (the package law verbatim).
        // Task 504-r2: the vendor seed's ONE PACE names mark ABSOLUTE pack
        // episodes in the [One Pace][NNN(-NNN)] bracket (1,275 of the 1,370
        // bound rows use the range-bracket form; parse reads it as an episode
        // RANGE in absolute space) while the store binding is TMDB-translated
        // — the parsed name numbers live in a DIFFERENT space, so for an One
        // Pace request the contradiction check reconciles them through the
        // SAME catalog law: parsed absolute → (season, episode[, end])
        // locating INSIDE the requested season keeps the row (the query
        // filter already enforced each row's own store binding; only a
        // DIFFERENT located season stays a real contradiction). Non-One-Pace
        // requests keep the Task-492 law byte-verbatim.
        // Measured defect without this: the seed's One Pace supply served only
        // S1 (abs 1 == E1 by coincidence); every later season was dropped
        // (live 1.9.306: S22E3 = 2 seed-lane cards, all 6 vendor pack rows
        // dropped at serve time).
        if (type === 'series' && season != null && name) {
          const se = parseSeasonEpisode(name);
          let drop = false;
          if (se.season != null && Number(se.season) !== Number(season)) drop = true;
          if (!drop && Number.isFinite(Number(episode)) && se.episode != null) {
            const start = se.episode;
            const end = se.episodeEnd != null ? se.episodeEnd : start;
            if (Number(episode) < start || Number(episode) > end) drop = true;
          }
          if (drop && onePaceRequest && se.episode != null) {
            const offs = seed?.tmdb?.seasonOffsets;
            const locStart = antarcticaIndex.seedLocateSeasonEpisode(offs, Number(se.episode));
            const locEnd = antarcticaIndex.seedLocateSeasonEpisode(offs,
              se.episodeEnd != null ? Number(se.episodeEnd) : Number(se.episode));
            if (locStart && locEnd && Number(locStart.season) === Number(season)
              && Number(locEnd.season) === Number(season)
              && (!Number.isFinite(Number(episode))
                || (Number(episode) >= Number(locStart.episode) && Number(episode) <= Number(locEnd.episode)))) {
              drop = false;
            }
          }
          // Task 617 — the wrong-content class measured on Doraemon 65733: the
          // index bound the title's MOVIE files ("…Castle.of.UnderSea.Devil.2026",
          // "…Little.Star.Wars.2021") under the series content_id and the
          // refinement kept them — they parse NO episode anchor, so neither
          // contradiction branch could fire, and 12 movie cards shipped as
          // "Doraemon S01E01" (with movie years as the parsed {stream.year}).
          // A revealed name that parses NEITHER a season NOR an episode cannot
          // evidence ANY episode — for a series request that is unbindable →
          // honest drop (same doctrine as the contradiction law above: wrong
          // content is worse than zero). Episode files always carry an anchor
          // in this ecosystem (SxxExx / EP NN / Episodes NN / [abs] / "NN [").
          if (!drop && se.season == null && se.episode == null) drop = true;
          if (drop) continue;
        }
        const card = buildCard({
          fileId: r.file_id || undefined,
          url: r.url || undefined,
          name: name || undefined,
          size,
          quality: r.quality,
          langs: r.langs ? r.langs.split(',') : undefined,
          title,
          description: r.url
            ? 'Direct file (seekable) · learned from this addon\'s own index'
            : 'Direct pixeldrain file (seekable) · learned from this addon\'s own resolved streams (self-grown index)',
        });
        if (card) cards.push(card);
      }
    } catch (e) {
      console.log(`[antarctica] index lane error: ${e?.message || e}`);
    }

    // ── Lane 2b: PER-TITLE LIVE DIR SEARCH (Task 502 — the upstream
    // 2026-11-09 package's artic engine) ──
    // Fires ONLY when the self-grown index is thin for this title (rows <
    // ANTARCTICA_LIVE_MIN_LOCAL, default 30): each shared pixeldrain dir
    // (env-configured + index-mined lib-dir:/live-dir: sources) is searched
    // SERVER-SIDE (`?search=`, 1 fast request per dir, ≤8s parallel),
    // matching media files become DIRECT seekable https cards in THIS
    // request, and the records are upserted into the index so the next play
    // of the same title is instant (self-growth, upstream law). Never
    // throws; rides the same internal budget gate as lanes 3-5.
    if (budgetLeft() > 3000 && indexRowCount < liveMinLocal()) try {
      const liveRecords = await liveDirSearch({ title, year, type, season, episode });
      const fresh = liveRecords.filter((r) => r?.url && !seenFiles.has(r.url) && !(r.name && isJunkStreamName(r.name)));
      if (fresh.length) {
        console.log(`[antarctica] live dir search: +${fresh.length} direct files for "${title}"`);
        for (const r of fresh) {
          seenFiles.add(r.url);
          const card = buildCard({
            url: r.url,
            name: r.name || undefined,
            size: r.size,
            quality: r.quality,
            langs: Array.isArray(r.languages) ? r.languages : undefined,
            title,
            description: 'Direct file (seekable) · live shared-directory search · self-grows the index',
          });
          if (card) cards.push(card);
        }
        // Persist (fire-and-forget): rows bind to THIS request's id so the
        // next round serves them from the index instantly. ingestRows
        // junk-filters + drops unbound rows itself (fail-open).
        antarcticaIndex.ingestRows(fresh.map((r) => ({
          url: r.url,
          name: r.name || null,
          size: r.size,
          quality: r.quality,
          languages: Array.isArray(r.languages) ? r.languages : null,
          contentId: rawId,
          type,
          season: r.season,
          episode: r.episode,
          episodeEnd: r.episodeEnd,
          source: r.source,
        })));
      }
    } catch (e) {
      console.log(`[antarctica] live dir search error: ${e?.message || e}`);
    }

    // ── Lane 3: remote JSON indexes (env-configured) ──
    // Task 489 r2: lanes 3-5 run ONLY inside the internal budget — the seed +
    // index lanes above own the response; env lanes are supplementary.
    const indexUrls = (process.env.ANTARCTICA_INDEX_URLS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const titleNorm = name ? String(name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() : null;
    const remoteMatches = []; // Task 491 request-time self-growth
    const preboundLists = new Set(); // Task 492 BF3: remote whole-list bindings
    for (const u of (budgetLeft() > 2000 ? indexUrls.slice(0, 4) : [])) {
      try {
        const rows = await fetchRemoteJson(u);
        for (const row of rows) {
          if (!rowMatchesMedia(row, { rawId, tmdbNum, type, season, episode, titleNorm, year })) continue;
          if (row.name && isJunkStreamName(row.name)) continue;
          const fileId = row.fileId || row.file_id || null;
          const url = row.url || null;
          // Task 492 (BF3): remote entries may bind a WHOLE list
          // ("{"listId":"…","imdbId":"tt…"}" without fileId) — those used to be
          // fetched by fetchRemoteJson then silently dropped here. They are
          // expanded below without the title gate (the entry itself carries
          // the binding), and their files persist (the toPersist law).
          const rowListId = row.listId || row.list_id || null;
          if (!fileId && !url && rowListId) { preboundLists.add(String(rowListId)); continue; }
          if (!fileId && !url) continue;
          const dedupeKey = fileId || url;
          if (seenFiles.has(dedupeKey)) continue;
          seenFiles.add(dedupeKey);
          remoteMatches.push({
            fileId: fileId || undefined,
            url: url || undefined,
            imdbId: rawId,
            type,
            season: type === 'series' ? season : null,
            episode: type === 'series' ? episode : null,
            title: row.title || name,
            name: row.name || null,
            size: row.size != null ? Number(row.size) : null,
            quality: row.quality || null,
            languages: Array.isArray(row.languages) ? row.languages : undefined,
            source: 'remote',
          });
          const card = buildCard({
            fileId,
            url,
            name: row.name || null,
            size: row.size != null ? Number(row.size) : null,
            quality: row.quality || null,
            langs: Array.isArray(row.languages) ? row.languages : undefined,
            title,
            description: 'Direct file (seekable) · Antarctica remote index',
            subtitles: row.subUrl ? [{ url: row.subUrl, lang: row.subLang || 'en' }] : undefined,
          });
          if (card) cards.push(card);
        }
      } catch { /* fail-open lane */ }
    }
    // Task 492 (BF3): expand the remote-bound whole lists — budget-gated,
    // season/episode narrowed from the file names (the package law: no title
    // gate — the binding came from the matched entry itself).
    for (const listId of (budgetLeft() > 2000 ? [...preboundLists].slice(0, 6) : [])) {
      if (!/^[A-Za-z0-9]{4,16}$/.test(listId)) continue;
      try {
        const list = await pdList(listId);
        if (!list || !Array.isArray(list.files)) continue;
        for (const f of list.files) {
          if (!f?.id || seenFiles.has(f.id)) continue;
          if (f.name && isJunkStreamName(f.name)) continue;
          const se = parseSeasonEpisode(f.name);
          if (type === 'series') {
            if (Number.isFinite(Number(season)) && se.season != null && Number(se.season) !== Number(season)) continue;
            if (Number.isFinite(Number(episode)) && se.episode != null) {
              const start = se.episode;
              const end = se.episodeEnd != null ? se.episodeEnd : start;
              if (Number(episode) < start || Number(episode) > end) continue;
            }
            // Task 617 — same wrong-content law as lane 2: an anchorless
            // revealed name cannot evidence an episode (the Doraemon movie-file
            // class) — honest drop for series, movies untouched.
            if (se.season == null && se.episode == null) continue;
          }
          seenFiles.add(f.id);
          remoteMatches.push({
            fileId: f.id,
            imdbId: rawId,
            type,
            season: type === 'series' ? (se.season ?? season) : null,
            episode: type === 'series' ? (se.episode ?? episode) : null,
            episodeEnd: se.episodeEnd ?? null,
            title: name,
            name: String(f.name || ''),
            size: Number(f.size) || null,
            quality: parseQuality(f.name),
            languages: detectLangs(f.name),
            source: `list:${listId}`,
          });
          const card = buildCard({
            fileId: f.id,
            name: String(f.name || ''),
            size: Number(f.size) || null,
            quality: parseQuality(f.name),
            title,
            description: 'Direct pixeldrain file (seekable) · Antarctica remote-bound list',
          });
          if (card) cards.push(card);
        }
      } catch { /* fail-open lane */ }
    }
    // Task 491 self-growth (the upstream package's toPersist law): matched
    // remote rows persist into the index so later rounds serve them instantly.
    // Task 492: no src override — each row keeps its own source tag
    // ('remote' vs 'list:{id}', the package's persisted-source law).
    if (remoteMatches.length) antarcticaIndex.ingestRows(remoteMatches);

    // ── Lane 4: R2 mirror (env JSON index + static template) ──
    const r2Urls = (process.env.ANTARCTICA_R2_INDEX_URLS || '').split(',').map((s) => s.trim()).filter(Boolean);
    for (const u of (budgetLeft() > 2000 ? r2Urls.slice(0, 4) : [])) {
      try {
        const rows = await fetchRemoteJson(u);
        for (const row of rows) {
          if (!row?.url) continue;
          if (!rowMatchesMedia(row, { rawId, tmdbNum, type, season, episode, titleNorm, year })) continue;
          if (seenFiles.has(row.url)) continue;
          seenFiles.add(row.url);
          const card = buildCard({
            url: row.url,
            name: row.name || null,
            size: row.size != null ? Number(row.size) : null,
            quality: row.quality || null,
            langs: Array.isArray(row.languages) ? row.languages : undefined,
            title,
            serverLabel: 'R2',
            description: 'Direct file (seekable) · Antarctica R2 mirror',
            subtitles: row.subUrl ? [{ url: row.subUrl, lang: row.subLang || 'en' }] : undefined,
          });
          if (card) cards.push(card);
        }
      } catch { /* fail-open lane */ }
    }
    const r2Template = process.env.ANTARCTICA_R2_URL_TEMPLATE || '';
    if (r2Template) {
      for (const row of templateRows(r2Template, { rawId, tmdbNum, type, season, episode, title: name, year })) {
        if (seenFiles.has(row.url)) continue;
        seenFiles.add(row.url);
        const card = buildCard({
          url: row.url, name: row.name, quality: row.quality,
          title, serverLabel: 'R2',
          description: 'Direct file (seekable) · Antarctica R2 mirror (static layout)',
        });
        if (card) cards.push(card);
      }
    }

    // ── Lane 5: env-configured pixeldrain lists (Sootio title-binding law) ──
    const envLists = (process.env.ANTARCTICA_LIST_URLS || '')
      .split(',').map((s) => s.trim()).filter(Boolean);
    for (const entry of (budgetLeft() > 2000 ? envLists.slice(0, 6) : [])) {
      try {
        // Task 492 (BF4): canonical list-ref parse — bare ids, /l/{id} AND
        // /api/list/{id} forms (the old inline regex passed a whole
        // /api/list/... url string to the list API as an "id" → 404).
        const listId = parseListRef(entry);
        if (!listId) continue;
        const list = await pdList(listId);
        if (!list || !Array.isArray(list.files)) continue;
        const listNorm = String(list.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const bound = Boolean(titleNorm && listNorm && (
          titleNorm === listNorm ||
          listNorm.includes(titleNorm) ||
          titleNorm.includes(listNorm.split(' ').slice(0, 2).join(' '))
        ));
        if (!bound) continue;
        const listMatches = []; // Task 491 request-time self-growth
        for (const f of list.files) {
          if (!f?.id || seenFiles.has(f.id)) continue;
          if (f.name && isJunkStreamName(f.name)) continue;
          const se = parseSeasonEpisode(f.name);
          if (type === 'series') {
            if (Number.isFinite(Number(season)) && se.season != null && Number(se.season) !== Number(season)) continue;
            if (Number.isFinite(Number(episode)) && se.episode != null) {
              const start = se.episode;
              const end = se.episodeEnd != null ? se.episodeEnd : start;
              if (Number(episode) < start || Number(episode) > end) continue;
            }
            // Task 617 — same wrong-content law as lane 2: an anchorless
            // revealed name cannot evidence an episode (the Doraemon movie-file
            // class) — honest drop for series, movies untouched.
            if (se.season == null && se.episode == null) continue;
          }
          seenFiles.add(f.id);
          listMatches.push({
            fileId: f.id,
            imdbId: rawId,
            type,
            season: type === 'series' ? (se.season ?? season) : null,
            episode: type === 'series' ? (se.episode ?? episode) : null,
            episodeEnd: se.episodeEnd ?? null,
            title: name,
            name: String(f.name || ''),
            size: Number(f.size) || null,
            quality: parseQuality(f.name),
            languages: detectLangs(f.name),
            source: `list:${listId}`,
          });
          const card = buildCard({
            fileId: f.id,
            name: String(f.name || ''),
            size: Number(f.size) || null,
            title,
            description: 'Direct pixeldrain file (seekable) · Antarctica curated list',
          });
          if (card) cards.push(card);
        }
        if (listMatches.length) antarcticaIndex.ingestRows(listMatches, 'list');
      } catch { /* fail-open lane */ }
    }

    // Task 491 (owner bar: "Give high properties for 4k and high qualities
    // first"): quality-first ordering BEFORE the cap slice — resolution tier
    // + Remux/HDR tags + bitrate proxy from size (the updated package's
    // sortByQuality law, upstream applied it before its provider caps for the
    // same reason: premium entries always survive truncation).
    const cardRank = (c) => qualityRankOf({
      quality: (c?.meta?.height && heightToQuality[c.meta.height]) || parseQuality(c?.meta?.releaseName || ''),
      name: c?.meta?.releaseName || '',
      size: c?.meta?.bytes || 0,
    });
    cards.sort((a, b) => cardRank(b) - cardRank(a));
    // Task 492: the package's cap law — slice AFTER the quality sort
    // (maxStreamsCap: unset→500, 0=unlimited; was a hard MAX_CARDS=30).
    const cap = maxStreamsCap();
    const out = cards.slice(0, cap > 0 ? cap : cards.length);
    console.log(`[antarctica] ${type} ${title} → ${out.length} direct-file card(s), 4K/remux-first sorted (cap ${cap || '∞'}, seed ${tmdbNum === Number(seed?.tmdb?.onePiece) || String(rawId).toLowerCase() === String(seed?.tmdb?.imdb || '').toLowerCase() ? 'bound' : 'n/a'})`);
    return out;
  }
}
