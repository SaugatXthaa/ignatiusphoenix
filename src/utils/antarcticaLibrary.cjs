// src/utils/antarcticaLibrary.cjs — Task 491
//
// ANTARCTICA WIDE-LIBRARY INGESTION — pixeldrain-native "vast library" growth,
// ported from the owner's UPDATED source package (upload/antarctica-source.zip,
// lib/util/pd-library.js, the 2026-11-08 revision). Grows the Antarctica index
// (antarcticaIndex.cjs → Turso) from public pixeldrain-native structures, fully
// independent of any third-party aggregator:
//
//   1. Public pixeldrain LISTS           — GET /api/list/{id}
//      (season packs, 4K/remux movie collections, anime arc packs)
//   2. Shared pixeldrain FILESYSTEM DIRS — GET /api/filesystem/{dirId}
//      (community open directories with movies/series/anime/dramas trees;
//       recursive crawl of children)
//
// Discovered files are auto-bound to IMDb entries by guessing title+year from
// the release/file name and resolving via the Cinemeta catalog search
// (verified live 2026-11-08, scripts/task491_feasibility*.py). An explicit
// env binding (ANTARCTICA_LIBRARY_IMDB) always wins.
//
// Torrent-free guarantee: every record is a pixeldrain file id or a direct
// https url — never a magnet/infoHash.
//
// FEASIBILITY STATUS (measured, not assumed — iron rule):
//   • list API + Cinemeta search: LIVE (probes passed; the built-in default
//     list 5nba5B6M "HOTD season 3" = 8× 4K S03E01-E08 files 4.6-7.5GB,
//     Cinemeta binds House of the Dragon → tt11198330)
//   • filesystem endpoint: contract verified (JSON error shape on dummy id);
//     the crawl path-form law (fsFileUrl) rides the upstream's live-verified
//     fix — child nodes carry ABSOLUTE /{dirId}/... paths while the API
//     addresses paths RELATIVE to the shared root, and only the path form
//     streams (200 + 206, upstream bug-fix #2)
//
// Env lanes (operator-configurable, Sootio schema, ANTARCTICA_-prefixed):
//   ANTARCTICA_LIBRARY_LISTS          comma-separated public list ids / /l/ urls
//   ANTARCTICA_LIBRARY_DIRS           comma-separated shared dir ids / /d/ urls
//   ANTARCTICA_LIBRARY_IMDB           optional explicit imdb binding
//   ANTARCTICA_LIBRARY_TYPE           movie | series (optional)
//   ANTARCTICA_LIBRARY_TITLE          optional explicit title binding
//   ANTARCTICA_LIBRARY_REFRESH_HOURS  scheduler cadence (default 6)
//   ANTARCTICA_LIBRARY_DEFAULTS       '0' disables the built-in default list
//   ANTARCTICA_FS_MAX_DEPTH / ANTARCTICA_FS_MAX_FILES  crawl limits (3 / 1500)

const antarcticaIndex = require('./antarcticaIndex.cjs');
const {
  parseQualityFromName,
  parseSeasonEpisodeFromName,
  detectLanguagesFromName,
  isJunkStreamName,
  normalizeTitle,
  parsePixeldrainListRef,
  urlRecordId,
} = require('./antarcticaParse.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const PD_API_BASE = (process.env.ANTARCTICA_PD_API_BASE || 'https://pixeldrain.com/api').replace(/\/+$/, '');
const CINEMETA_SEARCH_BASE = (process.env.CINEMETA_SEARCH_URL || 'https://v3-cinemeta.strem.io').replace(/\/+$/, '');
const FS_TIMEOUT_MS = 15000;
// The verified built-in default list (README-verified by the upstream, re-verified
// live by Task 491 before shipping): 8× 4K House of the Dragon S03 files.
const DEFAULT_LIBRARY_LISTS = ['5nba5B6M'];
// soft wall-clock guard for one dir crawl (the file-count cap bounds it too)
const CRAWL_MAX_MS = 8 * 60 * 1000;

const summary = {
  lastRunAt: 0,
  lastOk: null,
  lastError: null,
  runs: 0,
  upserts: 0,
  lists: 0,
  dirs: 0,
  movies: 0,
  series: 0,
};

// ---------------------------------------------------------------- utilities

async function fetchJson(url, timeoutMs = FS_TIMEOUT_MS) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

const NOISE_WORDS = /\b(2160p|1080p|720p|540p|480p|360p|4k|uhd|hdr|hdr10\+?|dolby|vision|dv|atmos|truehd|dts[- ]?hd(?:[ .]?x)?|dts|x265|x264|hevc|avc|aac|ac3|eac3|10bit|remux|web[- ]?dl|web[- ]?rip|bluray|blu[- ]?ray|bdrip|brrip|hdtv|web|nf|amzn|atvp|dsnp|hmax|max|netflix|multi|dual|dubbed|subbed|hq|proper|repack|extended|unrated|complete|season|episode)\b/gi;

/**
 * Guess { title, year } from a release/file name (upstream law).
 * "House.Of.The.Dragon.S03e01.4k.mp4" → { title: "House Of The Dragon" }
 * "Oppenheimer.2023.2160p.Remux.mkv"  → { title: "Oppenheimer", year: 2023 }
 */
function guessTitleFromName(name) {
  const raw = String(name || '').replace(/\.[a-z0-9]{2,4}$/i, '');
  const yearMatch = raw.match(/\b(19\d{2}|20\d{2})\b/);
  let cleaned = raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bS\d{1,2}\s*[.\-_ ]?\s*E(?:P)?\d{1,3}\b/gi, ' ')
    .replace(/\b\d{1,2}x\d{1,3}\b/gi, ' ')
    .replace(NOISE_WORDS, ' ')
    .replace(new RegExp(`\\b${yearMatch ? yearMatch[1] : '____'}\\b`), ' ')
    .replace(/[._\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  cleaned = cleaned.replace(/\s+\d{1,3}$/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length < 2) return { title: null, year: null };
  return { title: cleaned, year: yearMatch ? parseInt(yearMatch[1], 10) : null };
}

// ---------------------------------------------------------- cinemeta lookup

const imdbLookupCache = new Map();
const IMDB_CACHE_MAX = 5000;

async function cinemetaSearch(type, query) {
  const url = `${CINEMETA_SEARCH_BASE}/catalog/${type}/top/search=${encodeURIComponent(query)}.json`;
  const json = await fetchJson(url, 8000);
  return Array.isArray(json?.metas) ? json.metas : [];
}

function titleSimilarity(a, b) {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.85;
  const wa = new Set(na.split(' '));
  const wb = new Set(nb.split(' '));
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  return inter / Math.max(wa.size, wb.size);
}

/**
 * Resolve an IMDb id for a guessed title (+ optional year) via Cinemeta search.
 * Tries both catalogs; prefers strong title overlap and year agreement.
 */
async function resolveImdbForTitle(title, year = null, hints = {}) {
  if (!title) return null;
  const cacheKey = `${hints.preferType || 'any'}|${normalizeTitle(title)}|${year || ''}`;
  if (imdbLookupCache.has(cacheKey)) return imdbLookupCache.get(cacheKey);

  const types = hints.preferType === 'series' ? ['series', 'movie']
    : hints.preferType === 'movie' ? ['movie', 'series']
    : ['movie', 'series'];

  let best = null;
  for (const type of types) {
    try {
      const metas = await cinemetaSearch(type, title);
      for (const meta of metas.slice(0, 5)) {
        const sim = titleSimilarity(title, meta.name || '');
        if (sim < 0.5) continue;
        const metaYear = parseInt(String(meta.year || meta.releaseInfo || ''), 10) || null;
        let score = sim;
        if (year && metaYear) {
          if (metaYear === year) score += 0.3;
          else if (Math.abs(metaYear - year) <= 1) score += 0.1;
          else score -= 0.2;
        }
        if (hints.preferType === type) score += 0.05;
        if (!best || score > best.score) {
          best = { imdbId: meta.imdb_id || meta.id, type: meta.type || type, name: meta.name, year: metaYear, score };
        }
      }
      if (best && best.score >= 1.0) break; // confident match, skip the second catalog
    } catch { /* catalog failed — try next type */ }
  }

  if (best) {
    if (imdbLookupCache.size >= IMDB_CACHE_MAX) imdbLookupCache.delete(imdbLookupCache.keys().next().value);
    imdbLookupCache.set(cacheKey, best);
    return best;
  }
  return null;
}

// -------------------------------------------------------- pixeldrain lists

const listCache = new Map();
const LIST_TTL = 6 * 60 * 60 * 1000;

async function getPixeldrainList(listId) {
  const cached = listCache.get(listId);
  if (cached && Date.now() - cached.ts < LIST_TTL) return cached.value;
  const list = await fetchJson(`${PD_API_BASE}/list/${encodeURIComponent(listId)}`);
  const value = list && Array.isArray(list.files) ? list : null;
  listCache.set(listId, { ts: Date.now(), value });
  if (listCache.size > 500) listCache.clear();
  return value;
}

/**
 * Expand public pixeldrain lists into index records.
 * @param {string[]} listIds — raw ids or pixeldrain.com/l/{id} urls
 * @param {Object} [bind] { imdbId, type, title } — explicit binding (wins)
 */
async function expandPixeldrainLists(listIds, bind = {}) {
  const records = [];
  const summaries = [];
  for (const entry of (listIds || []).slice(0, 20)) {
    // Task 492 (BF4): canonical list-ref parse — bare ids, /l/{id} AND
    // /api/list/{id} forms (the old regex passed a whole /api/list/... url
    // string to the list API as an "id" → 404; the upstream BF4 bug).
    const listId = parsePixeldrainListRef(entry);
    if (!listId) { summaries.push({ id: entry, ok: false, error: 'not-a-list' }); continue; }
    const list = await getPixeldrainList(listId);
    if (!list?.files?.length) { summaries.push({ id: listId, ok: false, error: 'list-unavailable' }); continue; }
    summaries.push({ id: listId, ok: true, title: list.title, files: list.files.length, bound: 0 });

    // Group files by guessed title for auto-binding (one cinemeta lookup per group)
    const groups = new Map();
    for (const f of list.files) {
      if (!f?.id || isJunkStreamName(f.name)) continue;
      const guessed = guessTitleFromName(f.name);
      const key = normalizeTitle(guessed.title || list.title || 'unknown');
      if (!groups.has(key)) groups.set(key, { guessed, files: [] });
      groups.get(key).files.push(f);
    }

    for (const [, group] of groups) {
      let imdbId = bind.imdbId || null;
      let boundType = bind.type || null;
      let boundTitle = bind.title || null;

      if (!imdbId) {
        const resolved = await resolveImdbForTitle(group.guessed.title || list.title, group.guessed.year, {
          preferType: bind.type || null,
        });
        if (resolved) {
          imdbId = resolved.imdbId;
          boundType = resolved.type;
          boundTitle = resolved.name;
        }
      }

      for (const f of group.files) {
        const se = parseSeasonEpisodeFromName(f.name);
        records.push({
          fileId: f.id,
          imdbId,
          type: boundType || (se.episode != null || se.season != null ? 'series' : null),
          season: se.season ?? bind.season ?? null,
          episode: se.episode ?? null,
          episodeEnd: se.episodeEnd ?? null,
          title: boundTitle || bind.title || group.guessed.title || list.title,
          name: f.name,
          size: f.size,
          quality: parseQualityFromName(f.name),
          languages: detectLanguagesFromName(f.name),
          source: `lib-list:${listId}`,
        });
      }
      summaries[summaries.length - 1].bound += group.files.length;
    }
  }
  return { records, summaries };
}

// ------------------------------------------- shared filesystem directories

/**
 * GET /api/filesystem/{dirId}{path} — directory node with children[].
 * Children carry ABSOLUTE paths ("/{dirId}/Movies/file.mkv") while the API
 * addresses paths RELATIVE to the shared root — every child path must be
 * stripped of its leading "/{dirId}" segment before reuse (upstream fix #2).
 */
function fsRelativePath(dirId, nodePath) {
  const parts = String(nodePath || '').split('/').filter(Boolean);
  if (parts.length > 0 && parts[0] === dirId) parts.shift();
  return parts.map(encodeURIComponent).join('/');
}

async function fsStat(dirId, subPath = '') {
  const encoded = subPath.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return fetchJson(`${PD_API_BASE}/filesystem/${dirId}${encoded ? `/${encoded}` : ''}`);
}

/**
 * Direct streaming url for a filesystem file node — the PATH form is the only
 * one the API serves (id-based form 404s; upstream live-verified 200 + 206).
 */
function fsFileUrl(dirId, node) {
  const rel = fsRelativePath(dirId, node?.path);
  return `${PD_API_BASE}/filesystem/${dirId}${rel ? `/${rel}` : ''}`;
}

/**
 * Recursively crawl a shared pixeldrain filesystem directory into url records.
 * Junk guard: rars/samples/subtitles/tiny files are skipped; <50MB is not
 * movie/episode material (upstream law).
 */
async function crawlPixeldrainDir(dirId, opts = {}) {
  const {
    maxDepth = parseInt(process.env.ANTARCTICA_FS_MAX_DEPTH, 10) || 3,
    maxFiles = parseInt(process.env.ANTARCTICA_FS_MAX_FILES, 10) || 1500,
    imdbId = null, type = null, title = null,
  } = opts;
  const records = [];
  const files = [];
  const dirsScanned = [];
  const queue = [{ path: '', depth: 0 }];
  const startedAt = Date.now();
  let aborted = false;

  while (queue.length > 0 && !aborted) {
    if (Date.now() - startedAt > CRAWL_MAX_MS) { aborted = true; break; }
    const { path: subPath, depth } = queue.shift();
    const stat = await fsStat(dirId, subPath);
    if (!stat || !Array.isArray(stat.children)) {
      if (subPath === '') dirsScanned.push({ path: subPath, ok: false });
      continue;
    }
    dirsScanned.push({ path: subPath || '/', ok: true });
    for (const child of stat.children) {
      if (child?.type === 'dir') {
        if (depth < maxDepth) queue.push({ path: fsRelativePath(dirId, child.path), depth: depth + 1 });
      } else if (child?.type === 'file') {
        const name = child.name || '';
        if (/\.(rar|zip|7z|nfo|srt|txt|jpg|png|torrent)$/i.test(name)) continue;
        if (/^sample$/i.test(name.replace(/\.[a-z0-9]+$/, ''))) continue;
        const size = Number(child.file_size) || 0;
        if (size > 0 && size < 50 * 1024 * 1024) continue;
        files.push({ node: child, depth });
        if (files.length >= maxFiles) { aborted = true; break; }
      }
    }
  }

  // Auto-bind (unless explicit binding given): group by guessed title first
  const groups = new Map();
  for (const { node } of files) {
    if (isJunkStreamName(node.name)) continue;
    const guessed = guessTitleFromName(node.name);
    const key = normalizeTitle(guessed.title || 'unknown');
    if (!groups.has(key)) groups.set(key, { guessed, nodes: [] });
    groups.get(key).nodes.push(node);
  }

  for (const [, group] of groups) {
    let bindImdb = imdbId;
    let bindType = type;
    let bindTitle = title;
    if (!bindImdb) {
      const resolved = await resolveImdbForTitle(group.guessed.title, group.guessed.year, { preferType: type });
      if (resolved) {
        bindImdb = resolved.imdbId;
        bindType = resolved.type;
        bindTitle = resolved.name;
      }
    }
    for (const node of group.nodes) {
      const se = parseSeasonEpisodeFromName(node.name);
      records.push({
        url: fsFileUrl(dirId, node),   // direct https file — no resolution hop
        imdbId: bindImdb,
        type: bindType || (se.episode != null || se.season != null ? 'series' : null),
        season: se.season ?? null,
        episode: se.episode ?? null,
        episodeEnd: se.episodeEnd ?? null,
        title: bindTitle || group.guessed.title || null,
        name: node.name,
        size: Number(node.file_size) || null,
        quality: parseQualityFromName(node.name),
        languages: detectLanguagesFromName(node.name),
        source: `lib-dir:${dirId}`,
      });
    }
  }

  return { records, dirsScanned, fileCount: files.length };
}

// ─── Task 502: PER-TITLE LIVE DIR SEARCH (the upstream 2026-11-09 package) ──
// Ported from the owner's UPDATED source package (upload/antarctica-source.zip,
// lib/util/pd-live-search.js + pd-library.js searchPixeldrainDir) — the
// "artic-style" engine that lets a thin local index still serve 100+ streams:
// when a title has fewer indexed rows than ANTARCTICA_LIVE_MIN_LOCAL, each
// shared pixeldrain directory is searched SERVER-SIDE via the official
// `GET /api/filesystem/{id}?search=` endpoint (1 fast request per dir, up to
// 1000 matches — contract re-verified live 2026-11-09 against real dirs:
// array-of-absolute-path-strings, `[]` on no match). Matching media files
// become DIRECT seekable https streams in the SAME request (206 + Accept-Ranges
// + inline disposition measured live on filesystem paths, 1.2GB file), and are
// upserted into the index so the next request for the same title is instant
// (self-growth, upstream law). Directory hits ("Inception (2010)/" per-title
// folders) expand ONE level so every quality variant inside is served.
//
// Torrent-free guarantee unchanged: every record is a direct https url —
// never a magnet/infoHash.
//
// Env lanes (Sootio schema, ANTARCTICA_-prefixed):
//   ANTARCTICA_LIVE_SEARCH      'false' = hard kill switch (default on)
//   ANTARCTICA_LIVE_DIRS        comma-separated dir ids / /d/ urls
//                               (falls back to ANTARCTICA_LIBRARY_DIRS)
//   ANTARCTICA_LIVE_MIN_LOCAL   skip live search when the index already has
//                               this many rows for the title (default 30)
//   ANTARCTICA_LIVE_TIMEOUT_MS  per-dir search timeout (default 8000)
//   ANTARCTICA_LIVE_MAX_DIRS    per-title folder hits expanded per dir (default 6)
//   ANTARCTICA_LIVE_CACHE_TTL_MS  per (dir,title) cache (default 300000)
//                               (the cache is bounded at 300 entries — upstream's
//                                Map is unbounded; this repo bounds every cache)

const LIVE_MEDIA_EXT_RE = /\.(mp4|mkv|avi|webm|mov|m4v|ts|mpg|mpeg|wmv|flv|m2ts|iso)$/i;
const LIVE_MIN_MEDIA_BYTES = 50 * 1024 * 1024;
const LIVE_JUNK_EXT_RE = /\.(rar|zip|7z|nfo|srt|txt|jpg|png|torrent)$/i;
const LIVE_DIR_CACHE_MAX = 300;

const liveDirHitCache = new Map(); // `${dirId}|${normTitle}` → { ts, records }
let liveDbDirsCache = [];
let liveDbDirsAt = 0;
let liveUnarmedNoteAt = 0; // Task 622: throttles the 0-dirs-armed diagnostic line

const liveTimeoutMs = () => parseInt(process.env.ANTARCTICA_LIVE_TIMEOUT_MS, 10) || 8000;
const liveMaxDirs = () => parseInt(process.env.ANTARCTICA_LIVE_MAX_DIRS, 10) || 6;
const liveCacheTtl = () => parseInt(process.env.ANTARCTICA_LIVE_CACHE_TTL_MS, 10) || 300000;

function liveMinLocal() {
  const n = parseInt(process.env.ANTARCTICA_LIVE_MIN_LOCAL, 10);
  return Number.isFinite(n) && n >= 0 ? n : 30;
}

/**
 * The live-search directory set: env-configured dirs first, then every
 * lib-dir:{id} / live-dir:{id} source already ingested into the index
 * (self-configuring — any dir the library ingest discovers later starts
 * serving per-title streams without an env change; upstream law).
 */
function liveSearchDirs() {
  if (process.env.ANTARCTICA_LIVE_SEARCH === 'false') return [];
  const raw = process.env.ANTARCTICA_LIVE_DIRS || process.env.ANTARCTICA_LIBRARY_DIRS || '';
  const envDirs = String(raw).split(',')
    .map((s) => {
      const m = s.trim().match(/pixeldrain\.[a-z]+\/d\/([A-Za-z0-9]+)/i);
      return m ? m[1] : s.trim();
    })
    .filter((s) => /^[A-Za-z0-9]{4,}$/.test(s));
  const merged = [];
  for (const d of [...envDirs, ...liveDbDirsCache]) {
    if (!merged.includes(d)) merged.push(d);
  }
  // Background refresh of the index-mined dir set (fire-and-forget, 5-min TTL)
  if (Date.now() - liveDbDirsAt > 300000) {
    const at = Date.now();
    Promise.resolve()
      .then(() => antarcticaIndex.listDirSources(12))
      .then((dirs) => { if (Array.isArray(dirs)) { liveDbDirsCache = dirs; liveDbDirsAt = at; } })
      .catch(() => { /* best effort */ });
  }
  return merged;
}

/** Raw server-side search: `GET /api/filesystem/{id}?search=` (upstream law).
 *  Response shapes handled (both verified live 2026-11-09): absolute path
 *  string arrays and { results: [...] } wrappers; null on transport failure. */
async function searchPixeldrainDir(dirId, term, limit = 100) {
  const url = `${PD_API_BASE}/filesystem/${encodeURIComponent(dirId)}?search=${encodeURIComponent(String(term || '').slice(0, 100))}&limit=${Math.min(1000, Math.max(1, limit))}`;
  const json = await fetchJson(url, liveTimeoutMs());
  return Array.isArray(json) ? json : (Array.isArray(json?.results) ? json.results : []);
}

/** Match a file/dir name against the requested title; false for names that
 *  clearly belong to a different title or year (upstream law verbatim). */
function liveNameMatches(name, { titleNorm, year }) {
  const norm = normalizeTitle(String(name || '').replace(/\.[a-z0-9]{2,4}$/i, ''));
  if (!norm || !titleNorm) return false;
  if (!norm.includes(titleNorm) && !titleNorm.includes(norm)) return false;
  if (year) {
    const ym = norm.match(/\b(19\d{2}|20\d{2})\b/);
    if (ym && Number(ym[1]) !== Number(year) && Math.abs(Number(ym[1]) - Number(year)) > 1) return false;
  }
  return true;
}

/** Season/episode narrowing with arc-range support (same rules as the index). */
function liveSeMatches(se, type, season, episode) {
  if (type === 'series') {
    if (season != null && se.season != null && Number(se.season) !== Number(season)) return false;
    if (episode != null && se.episode != null) {
      const start = Number(se.episode);
      const end = se.episodeEnd != null ? Number(se.episodeEnd) : start;
      const ep = Number(episode);
      if (ep < start || ep > end) return false;
    }
    return true;
  }
  if (type === 'movie') return se.episode == null && se.season == null; // movies must not be episode files
  return true;
}

function liveNodeFromHit(hit) {
  if (typeof hit === 'string') {
    const name = decodeURIComponent(hit.split('/').filter(Boolean).pop() || '');
    return { path: hit, name, type: LIVE_MEDIA_EXT_RE.test(name) ? 'file' : 'dir', file_size: null };
  }
  if (hit && typeof hit === 'object' && hit.path) {
    const name = hit.name || decodeURIComponent(String(hit.path).split('/').filter(Boolean).pop() || '');
    return {
      path: String(hit.path),
      name,
      type: hit.type === 'dir' ? 'dir' : (LIVE_MEDIA_EXT_RE.test(name) ? 'file' : 'dir'),
      file_size: Number(hit.file_size) || null,
    };
  }
  return null;
}

/** Build a direct-url record from a filesystem file node (upstream law). */
function liveRecordFromFile(dirId, node, { type }) {
  const name = node.name || '';
  const se = parseSeasonEpisodeFromName(name);
  return {
    url: fsFileUrl(dirId, node),
    recordId: urlRecordId(fsFileUrl(dirId, node)),
    needsResolution: false,
    type: type || (se.episode != null || se.season != null ? 'series' : null),
    season: se.season ?? null,
    episode: se.episode ?? null,
    episodeEnd: se.episodeEnd ?? null,
    name,
    size: Number(node.file_size) || null,
    quality: parseQualityFromName(name),
    languages: detectLanguagesFromName(name),
    source: `live-dir:${dirId}`,
  };
}

async function liveFsStatTight(dirId, relPath) {
  const url = `${PD_API_BASE}/filesystem/${encodeURIComponent(dirId)}${relPath ? `/${relPath}` : ''}`;
  const json = await fetchJson(url, liveTimeoutMs());
  return Array.isArray(json?.children) ? json.children : null;
}

/** Search ONE shared dir for a title; expand per-title directory hits. */
async function liveSearchOneDir(dirId, { title, year, type, season, episode }) {
  const titleNorm = normalizeTitle(title || '');
  if (!titleNorm) return [];

  const cacheKey = `${dirId}|${titleNorm}`;
  const cached = liveDirHitCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < liveCacheTtl()) {
    // Re-apply S/E narrowing on the cached raw set (the episode changed)
    return cached.records.filter((r) => liveSeMatches(
      { season: r.season, episode: r.episode, episodeEnd: r.episodeEnd }, type, season, episode));
  }

  let hits = await searchPixeldrainDir(dirId, title, 1000);
  // Release names are dot-separated ("Breaking.Bad.S01…") — if the spaced
  // title matched nothing on this dir, retry once with the dotted form.
  if ((!Array.isArray(hits) || hits.length === 0) && /\s/.test(String(title))) {
    hits = await searchPixeldrainDir(dirId, String(title).replace(/\s+/g, '.'), 1000);
  }
  if (!Array.isArray(hits) || hits.length === 0) {
    if (liveDirHitCache.size >= LIVE_DIR_CACHE_MAX) {
      liveDirHitCache.delete(liveDirHitCache.keys().next().value);
    }
    liveDirHitCache.set(cacheKey, { ts: Date.now(), records: [] });
    return [];
  }

  const records = [];
  const nodes = hits.map(liveNodeFromHit).filter(Boolean);

  // 1) Direct media file hits — title-matched only; S/E narrowing is applied
  //    AFTER cache retrieval so one search serves every episode of a series.
  for (const node of nodes) {
    if (node.type !== 'file') continue;
    if (LIVE_JUNK_EXT_RE.test(node.name)) continue;
    if (!LIVE_MEDIA_EXT_RE.test(node.name)) continue;
    if (!liveNameMatches(node.name, { titleNorm, year })) continue;
    if (node.file_size && node.file_size < LIVE_MIN_MEDIA_BYTES) continue;
    const rec = liveRecordFromFile(dirId, node, { type });
    if (rec) records.push(rec);
  }

  // 2) Directory hits (per-title folders) — expand ONE level each so
  //    "Title (2010)/" yields every quality variant inside it (upstream law).
  const dirHits = nodes
    .filter((n) => n.type === 'dir' && liveNameMatches(n.name, { titleNorm, year }))
    .slice(0, liveMaxDirs());
  for (const dirNode of dirHits) {
    const rel = String(dirNode.path || '').split('/').filter(Boolean)
      .slice(1) // strip the leading /{dirId}
      .map(encodeURIComponent).join('/');
    const children = await liveFsStatTight(dirId, rel);
    if (!Array.isArray(children)) continue;
    for (const child of children) {
      if (child.type !== 'file') continue;
      const cname = child.name || '';
      if (LIVE_JUNK_EXT_RE.test(cname)) continue;
      if (!LIVE_MEDIA_EXT_RE.test(cname)) continue;
      const size = Number(child.file_size) || 0;
      if (size > 0 && size < LIVE_MIN_MEDIA_BYTES) continue;
      const rec = liveRecordFromFile(dirId, {
        path: child.path || `${dirNode.path}/${cname}`,
        name: cname,
        file_size: child.file_size,
      }, { type });
      if (rec) records.push(rec);
    }
  }

  // Dedupe by url, cache the TITLE-MATCHED set (S/E-agnostic), then narrow.
  const seen = new Set();
  const unique = records.filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)));
  if (liveDirHitCache.size >= LIVE_DIR_CACHE_MAX) {
    liveDirHitCache.delete(liveDirHitCache.keys().next().value);
  }
  liveDirHitCache.set(cacheKey, { ts: Date.now(), records: unique });
  return unique.filter((r) => liveSeMatches(
    { season: r.season, episode: r.episode, episodeEnd: r.episodeEnd }, type, season, episode));
}

/**
 * Live per-title search across ALL shared dirs (env + index-mined).
 * Parallel (allSettled), deduped by url, never throws (upstream law).
 * @param {Object} req { title, year, type, season, episode }
 */
async function liveDirSearch(req = {}) {
  const dirs = liveSearchDirs();
  if (dirs.length === 0 || !req.title) {
    // Task 622 (observability rider): the unarmed no-op was indistinguishable
    // from an upstream failure in sweep telemetry (0 cards, zero logs — the
    // silent class measured on prod 2026-11-25 where NO wide-supply
    // ANTARCTICA_* key is armed in render.yaml). One throttled diagnostic line
    // so an unarmed lane and a dead upstream can never be confused again.
    if (!req.title) console.log('[antarctica] live dir search skipped: no title');
    else if (liveUnarmedNoteAt === 0 || Date.now() - liveUnarmedNoteAt > 900000) {
      liveUnarmedNoteAt = Date.now();
      console.log('[antarctica] live dir search: 0 dirs armed (set ANTARCTICA_LIVE_DIRS / ANTARCTICA_LIBRARY_DIRS to enable the wide-supply lane)');
    }
    return [];
  }
  const results = await Promise.allSettled(dirs.map((dirId) => liveSearchOneDir(dirId, req)));
  const records = [];
  const seen = new Set();
  for (const r of results) {
    if (r.status !== 'fulfilled' || !Array.isArray(r.value)) continue;
    for (const rec of r.value) {
      if (seen.has(rec.url)) continue;
      seen.add(rec.url);
      records.push(rec);
    }
  }
  return records;
}

/** Test helper — clear the in-process (dir,title) cache. */
function clearLiveSearchCache() { liveDirHitCache.clear(); }

// ------------------------------------------------------------ orchestration

function parseListEnv(value) {
  return String(value || '').split(',').map((s) => s.trim()).filter(Boolean);
}

/**
 * Ingest wide-library sources into the Antarctica index.
 * @param {Object} cfg { listIds, dirIds, imdbId, type, title, season }
 */
async function ingestLibrarySources(cfg = {}) {
  const {
    listIds = [], dirIds = [],
    imdbId = null, type = null, title = null, season = null,
  } = cfg;
  const bind = {
    imdbId: imdbId || null,
    type: type || null,
    title: title || null,
    season: season != null ? Number(season) : null,
  };

  const out = { lists: [], dirs: [], upserts: 0, movies: 0, series: 0 };

  if (listIds.length > 0) {
    const { records, summaries } = await expandPixeldrainLists(listIds, bind);
    out.lists = summaries;
    for (const r of records) if (r.type === 'series') out.series++; else out.movies++;
    out.upserts += antarcticaIndex.ingestRows(records, 'library');
  }

  for (const dirEntry of dirIds.slice(0, 10)) {
    const dirId = String(dirEntry).match(/pixeldrain\.[a-z]+\/d\/([A-Za-z0-9]+)/i)?.[1] || String(dirEntry);
    if (!/^[A-Za-z0-9]{4,16}$/.test(dirId)) continue;
    const crawl = await crawlPixeldrainDir(dirId, { imdbId: bind.imdbId, type: bind.type, title: bind.title });
    out.dirs.push({ id: dirId, ok: crawl.dirsScanned.some((d) => d.ok), files: crawl.fileCount, dirs: crawl.dirsScanned.length });
    for (const r of crawl.records) if (r.type === 'series') out.series++; else out.movies++;
    out.upserts += antarcticaIndex.ingestRows(crawl.records, 'library');
  }

  summary.runs++;
  summary.lastRunAt = Date.now();
  summary.lastOk = true;
  summary.lastError = null;
  summary.upserts += out.upserts;
  summary.movies += out.movies;
  summary.series += out.series;
  summary.lists += out.lists.filter((l) => l.ok).length;
  summary.dirs += out.dirs.filter((d) => d.ok).length;
  return out;
}

/**
 * Env-driven library refresh (scheduler body).
 * Always ingests the VERIFIED built-in default list unless
 * ANTARCTICA_LIBRARY_DEFAULTS=0, then the env-configured lists/dirs.
 */
async function refreshLibraryFromEnv() {
  const defaults = String(process.env.ANTARCTICA_LIBRARY_DEFAULTS || '') !== '0' ? DEFAULT_LIBRARY_LISTS : [];
  const listIds = [...new Set([...defaults, ...parseListEnv(process.env.ANTARCTICA_LIBRARY_LISTS)])];
  const dirIds = parseListEnv(process.env.ANTARCTICA_LIBRARY_DIRS);
  if (listIds.length === 0 && dirIds.length === 0) return null;
  return ingestLibrarySources({
    listIds,
    dirIds,
    imdbId: process.env.ANTARCTICA_LIBRARY_IMDB || null,
    type: process.env.ANTARCTICA_LIBRARY_TYPE || null,
    title: process.env.ANTARCTICA_LIBRARY_TITLE || null,
    season: process.env.ANTARCTICA_LIBRARY_SEASON || null,
  });
}

let refreshTimer = null;

/**
 * Schedule a periodic library refresh inside the addon server process.
 * Safe to call at startup — failures never crash the server. Returns the
 * timer (or null when nothing is configured).
 */
function scheduleLibraryRefresh() {
  if (refreshTimer) return refreshTimer;
  const hours = Math.max(1, parseInt(process.env.ANTARCTICA_LIBRARY_REFRESH_HOURS, 10) || 6);
  let running = false;

  const run = async (trigger) => {
    if (running) return;
    running = true;
    try {
      const out = await refreshLibraryFromEnv();
      if (out) console.log(`[antarctica-library] ${trigger} refresh done: +${out.upserts} rows (movies ${out.movies}, series ${out.series}, lists ${out.lists.length}, dirs ${out.dirs.length})`);
    } catch (e) {
      summary.lastError = String(e?.message || e).slice(0, 160);
      summary.lastOk = false;
      console.log(`[antarctica-library] ${trigger} refresh failed: ${summary.lastError}`);
    } finally {
      running = false;
    }
  };

  // initial refresh shortly after boot (non-blocking), then every N hours
  const boot = setTimeout(() => { run('startup').catch(() => {}); }, 15 * 1000);
  if (boot.unref) boot.unref();
  refreshTimer = setInterval(() => { run('periodic').catch(() => {}); }, hours * 60 * 60 * 1000);
  if (refreshTimer.unref) refreshTimer.unref();
  console.log(`[antarctica-library] scheduled (default list${process.env.ANTARCTICA_LIBRARY_LISTS ? ' + env lists' : ''}${process.env.ANTARCTICA_LIBRARY_DIRS ? ' + env dirs' : ''}, every ${hours}h)`);
  return refreshTimer;
}

function stats() {
  return { ...summary };
}

module.exports = {
  guessTitleFromName,
  resolveImdbForTitle,
  expandPixeldrainLists,
  crawlPixeldrainDir,
  ingestLibrarySources,
  refreshLibraryFromEnv,
  scheduleLibraryRefresh,
  fsFileUrl,
  stats,
  DEFAULT_LIBRARY_LISTS,
  // Task 502: per-title live dir search (the upstream 2026-11-09 package)
  searchPixeldrainDir,
  liveDirSearch,
  liveSearchDirs,
  liveMinLocal,
  clearLiveSearchCache,
};
