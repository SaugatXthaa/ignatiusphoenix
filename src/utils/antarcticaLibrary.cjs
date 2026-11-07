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
};
