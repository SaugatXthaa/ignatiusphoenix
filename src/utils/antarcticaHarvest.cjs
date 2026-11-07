// src/utils/antarcticaHarvest.cjs — Task 491
//
// ANTARCTICA HARVEST FLEET — generic scrapers for pixeldrain-heavy release
// sites, ported from the owner's UPDATED source package
// (upload/antarctica-source.zip, lib/http-streams/providers/pdsites/streams.js
// + lib/util/pd-harvest.js, the 2026-11-08 revision).
//
// Sites publish 4K/remux/high-bitrate releases as Pixeldrain direct files.
// One shared pipeline, per-site config:
//   search (?s= WordPress pattern) → best title match → post page →
//     pixeldrain.com/u/{id} | api/file/{id} → DIRECT seekable file records
//
// FEASIBILITY STATUS (measured 2026-11-08, scripts/task491_feasibility*.py —
// iron rule: verified, never assumed):
//   • ALL THREE default domains FAILED from the sandbox egress:
//       acermovies.com dead / .net = a SPA that does not match the ?s=
//       WordPress pattern; ee3.{site,best,cam} = DNS failures; maxrls.com =
//       parked IP, .live/.org/.net = DNS failures.
//   • The upstream README itself documents these sites rotating TLDs
//     frequently ("set your working domains") — exactly why every domain is
//     env-overridable.
//   ⇒ THE FLEET SHIPS DORMANT: it runs only when the operator opts in via
//     ANTARCTICA_HARVEST=1 or per-site domain envs. Zero request-path cost,
//     zero waste while the defaults are dead, instant growth the moment a
//     working domain is set. The request-time equivalent (pixeldrain finals
//     observed from our own 11 pixeldrain-capable sources) is ALREADY live
//     via the self-grown capture index.
//
// UPSTREAM DELTA (honest, documented): the upstream also stores resolver-
// backed rows (hubcloud/driveseed extractor pages, served through its
// /resolve/httpstreaming/ wrapper). NOT ported — this repo's Antarctica ships
// only verified-direct playable files; shipping extractor pages as Antarctica
// direct cards would break playback honesty, and our 4KHDHub-family sources
// already feed their pixeldrain FINALS into the same index via capture.
//
// Env lanes:
//   ANTARCTICA_HARVEST=1              force-enable the fleet
//   ACERMOVIES_DOMAINS / EE3_DOMAINS / MAXRLS_DOMAINS   working domains
//                                     (setting any of these also enables)
//   ANTARCTICA_HARVEST_SCRAPERS       subset (comma-separated site keys)
//   ANTARCTICA_HARVEST_TIMEOUT_MS     per-site fetch timeout (default 10000)
//   ANTARCTICA_HARVEST_REFRESH_HOURS  scheduler cadence (default 6)
//   ANTARCTICA_HARVEST_CATALOG_LIMIT  titles per catalog per run (default 4)

const antarcticaIndex = require('./antarcticaIndex.cjs');
const {
  parseQualityFromName,
  parseSeasonEpisodeFromName,
  detectLanguagesFromName,
  isJunkStreamName,
} = require('./antarcticaParse.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const CINEMETA_BASE = (process.env.CINEMETA_SEARCH_URL || 'https://v3-cinemeta.strem.io').replace(/\/+$/, '');
const PD_STREAM_HOST = process.env.ANTARCTICA_PD_STREAM_HOST || 'pixeldrain.dev';

const PD_FILE_RE = /pixeldrain\.(?:com|net|dev)\/(?:u|api\/file)\/([A-Za-z0-9]{6,})/gi;
const ANCHOR_RE = /<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

const PD_SITES = {
  acermovies: {
    name: 'AcerMovies',
    domainsEnv: 'ACERMOVIES_DOMAINS',
    defaultDomains: ['acermovies.com', 'acermovies.net', 'acermovies.org'],
  },
  ee3: {
    name: 'EE3',
    domainsEnv: 'EE3_DOMAINS',
    defaultDomains: ['ee3.site', 'ee3.best', 'ee3.cam'],
  },
  maxrls: {
    name: 'MaxRLS',
    domainsEnv: 'MAXRLS_DOMAINS',
    defaultDomains: ['maxrls.com', 'maxrls.live', 'maxrls.org'],
  },
};

const summary = {
  enabled: false,
  lastRunAt: 0,
  lastOk: null,
  lastError: null,
  runs: 0,
  titles: 0,
  records: 0,
  perSite: {}, // name → { posts, pd, ms, err }
};

function compact(text = '') {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function siteDomains(site) {
  const raw = (process.env[site.domainsEnv] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const env = raw.map((s) => (/^https?:\/\//i.test(s) ? s.replace(/\/+$/, '') : `https://${s}`));
  return env.length ? env : site.defaultDomains.map((d) => `https://${d}`);
}

async function tryFetch(url) {
  const timeoutMs = parseInt(process.env.ANTARCTICA_HARVEST_TIMEOUT_MS, 10) || 10000;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,*/*' },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'follow',
    });
    if (res.status === 200) {
      const body = await res.text();
      if (body) return body;
    }
    return null;
  } catch {
    return null;
  }
}

/** WordPress-style search: {base}/?s={query} → same-host post links. */
async function searchPosts(base, query) {
  const body = await tryFetch(`${base}/?s=${encodeURIComponent(query)}`);
  if (!body) return [];
  const results = [];
  const seen = new Set();
  const baseHost = base.replace(/^https?:\/\//, '').split('/')[0].replace(/^www\./, '').split(':')[0].toLowerCase();
  ANCHOR_RE.lastIndex = 0;
  let m;
  while ((m = ANCHOR_RE.exec(body)) !== null) {
    const href = m[1];
    const text = compact(m[2].replace(/<[^>]+>/g, ' '));
    if (!href || text.length < 4) continue;
    if (/\/(category|tag|page|author|feed|comment|privacy|dmca|contact|about)[\s\S]*$/i.test(href)) continue;
    let absolute;
    try { absolute = new URL(href, base).toString(); } catch { continue; }
    let host;
    try { host = new URL(absolute).hostname.replace(/^www\./, '').toLowerCase(); } catch { continue; }
    if (host !== baseHost && !host.endsWith(`.${baseHost}`)) continue;
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    results.push({ url: absolute, title: text });
  }
  return results.slice(0, 40);
}

function chooseBest(results, title, year) {
  if (!results.length) return null;
  const t = String(title || '').toLowerCase();
  const tokens = t.split(/\s+/).filter((w) => w.length > 2);
  let best = null;
  for (const r of results) {
    const hay = `${r.title || ''} ${r.url || ''}`.toLowerCase();
    let score = 0;
    for (const w of tokens) if (hay.includes(w)) score += 1;
    score /= Math.max(1, tokens.length);
    const yearMatch = hay.match(/\b(19\d{2}|20\d{2})\b/);
    if (year && yearMatch && String(year) === yearMatch[1]) score += 0.5;
    if (!year && yearMatch) score -= 0.1;
    if (!best || score > best.score) best = { ...r, score };
  }
  return best && best.score >= 0.5 ? best : null;
}

/** S/E narrowing for series: exact S/E, then season, then marker-free entries. */
function matchesSe(text, season, episode) {
  if (season == null && episode == null) return true;
  const t = String(text || '');
  if (season != null && episode != null) {
    if (new RegExp(`\\bS0*${season}E0*${episode}\\b`, 'i').test(t)) return true;
  }
  if (season != null && new RegExp(`\\bS0*${season}\\b`, 'i').test(t)) return true;
  if (episode != null && new RegExp(`\\bE0*${episode}\\b`, 'i').test(t)) return true;
  return !/\bS\d{1,2}E\d{1,3}\b|\bS\d{1,2}\b|\bE\d{1,3}\b/i.test(t);
}

/** Scan a post page for pixeldrain direct-file ids (±160 chars of context). */
function extractFromPost(body, postTitle) {
  const direct = [];
  const seenPd = new Set();
  ANCHOR_RE.lastIndex = 0;
  let m;
  while ((m = ANCHOR_RE.exec(body)) !== null) {
    const href = m[1];
    const label = compact(m[2].replace(/<[^>]+>/g, ' ')) || postTitle;
    PD_FILE_RE.lastIndex = 0;
    const pd = PD_FILE_RE.exec(href);
    if (pd) {
      if (seenPd.has(pd[1])) continue;
      seenPd.add(pd[1]);
      direct.push({ fileId: pd[1], label, context: compact(body.slice(Math.max(0, m.index - 160), m.index + m[0].length + 120)) });
    }
  }
  // Fallback: raw pixeldrain ids in text/JSON payloads (JS-rendered link sites)
  if (direct.length === 0) {
    PD_FILE_RE.lastIndex = 0;
    while ((m = PD_FILE_RE.exec(body)) !== null) {
      if (seenPd.has(m[1])) continue;
      seenPd.add(m[1]);
      direct.push({ fileId: m[1], label: postTitle, context: compact(body.slice(Math.max(0, m.index - 160), m.index + 120)) });
      if (direct.length >= 40) break;
    }
  }
  return { direct };
}

/** Parse "53.36 GB" style sizes into bytes (upstream law). */
function parseSizeFromText(text) {
  const m = String(text).match(/(\d+(?:\.\d+)?)\s*(?:\.)?\s*(TB|GB|MB|KB)\b/i);
  if (!m) return null;
  const mult = { tb: 1024 ** 4, gb: 1024 ** 3, mb: 1024 ** 2, kb: 1024 };
  return Math.round(parseFloat(m[1]) * mult[m[2].toLowerCase()]);
}

// Cinemeta meta (name/year) per imdb id — cached, bounded
const metaCache = new Map();
async function cinemetaMeta(type, imdbId) {
  const key = `${type}:${imdbId}`;
  if (metaCache.has(key)) return metaCache.get(key);
  const json = await tryFetch(`${CINEMETA_BASE}/meta/${type === 'series' ? 'series' : 'movie'}/${encodeURIComponent(imdbId)}.json`);
  let meta = null;
  try {
    const parsed = JSON.parse(json);
    meta = parsed?.meta?.name ? parsed.meta : null;
  } catch { meta = null; }
  if (metaCache.size > 3000) metaCache.clear();
  metaCache.set(key, meta);
  return meta;
}

/**
 * Run the active fleet against one title and store every pixeldrain DIRECT
 * file they surface into the Antarctica index. Returns per-site stats.
 */
async function harvestTitle(imdbId, type, opts = {}) {
  const { season = null, episode = null, scrapers = null } = opts;
  const timeoutMs = parseInt(process.env.ANTARCTICA_HARVEST_SCRAPER_TIMEOUT_MS, 10) || 30000;
  const meta = await cinemetaMeta(type, imdbId);
  if (!meta?.name) return { ok: false, reason: 'no-meta', records: 0, stats: [] };

  const names = (scrapers ? String(scrapers).split(',') : resolveScraperNames())
    .map((s) => s.trim().toLowerCase()).filter((n) => PD_SITES[n]);
  const year = parseInt(String(meta.year || meta.releaseInfo || '').slice(0, 4), 10) || null;
  const records = [];
  const stats = [];

  const runSite = async (key) => {
    const site = PD_SITES[key];
    const started = Date.now();
    const stat = { name: site.name, posts: 0, pd: 0, ms: 0, err: null };
    try {
      const capped = Promise.race([
        (async () => {
          const queries = [...new Set([meta.name, String(meta.name).replace(/\s*\(\d{4}\)\s*$/, '')])].filter(Boolean);
          let best = null;
          for (const base of siteDomains(site).slice(0, 2)) {
            for (const q of queries) {
              const posts = await searchPosts(base, q);
              best = chooseBest(posts, meta.name, year);
              if (best) break;
            }
            if (best) break;
          }
          if (!best) return;
          stat.posts = 1;
          const body = await tryFetch(best.url);
          if (!body) return;
          const postTitle = compact((body.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '').replace(/<[^>]+>/g, ' ') || best.title || meta.name;
          const { direct } = extractFromPost(body, postTitle);
          for (const d of direct) {
            const context = `${d.label} ${d.context}`;
            if (type === 'series' && !matchesSe(context, season, episode)) continue;
            if (d.label && isJunkStreamName(d.label) && isJunkStreamName(d.context)) continue;
            const se = parseSeasonEpisodeFromName(context);
            const quality = parseQualityFromName(context);
            records.push({
              fileId: d.fileId,
              imdbId,
              type,
              season: se.season ?? season ?? null,
              episode: se.episode ?? episode ?? null,
              episodeEnd: se.episodeEnd ?? null,
              title: meta.name,
              name: d.label && !isJunkStreamName(d.label) ? d.label : (context.slice(0, 200) || postTitle),
              size: parseSizeFromText(context),
              quality,
              languages: detectLanguagesFromName(context),
              source: `scraper:${key}`,
            });
            stat.pd++;
          }
        })(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs)),
      ]);
      await capped;
    } catch (e) {
      stat.err = String(e?.message || e).slice(0, 80);
    }
    stat.ms = Date.now() - started;
    summary.perSite[key] = stat;
    stats.push(stat);
  };

  await Promise.all(names.map(runSite));
  const stored = antarcticaIndex.ingestRows(records, 'harvest');
  summary.records += stored;
  return { ok: true, title: meta.name, stored, stats };
}

function resolveScraperNames() {
  return Object.keys(PD_SITES);
}

/** Is the fleet opted in? (ANTARCTICA_HARVEST=1 or any working-domain env set) */
function harvestEnabled() {
  if (String(process.env.ANTARCTICA_HARVEST || '') === '1') return true;
  return Object.values(PD_SITES).some((s) => String(process.env[s.domainsEnv] || '').trim());
}

// titles already harvested in this process lifetime — bounded re-harvest cost
const processedTitles = new Set();

/**
 * Catalog-driven batch growth (upstream pd-library-grow design): pull popular
 * titles from the Cinemeta top catalogs and harvest each with the fleet.
 * Already-processed titles are skipped — cron-friendly.
 */
async function harvestCatalogGrow(opts = {}) {
  const limit = parseInt(process.env.ANTARCTICA_HARVEST_CATALOG_LIMIT, 10) || 4;
  const catalogs = [['movie', 'top'], ['series', 'top']];
  let grown = 0;
  const perRun = [];
  for (const [type, cat] of catalogs) {
    const body = await tryFetch(`${CINEMETA_BASE}/catalog/${type}/${cat}.json`);
    let metas = [];
    try { metas = JSON.parse(body)?.metas || []; } catch { metas = []; }
    for (const meta of metas.slice(0, limit * 2)) {
      if (grown >= limit) break;
      const imdb = meta.imdb_id || meta.id;
      if (!imdb || processedTitles.has(imdb)) continue;
      processedTitles.add(imdb);
      const r = await harvestTitle(imdb, type, {});
      grown++;
      perRun.push({ imdb, type, title: meta.name, stored: r.stored || 0, ok: r.ok });
    }
  }
  summary.runs++;
  summary.titles += grown;
  summary.lastRunAt = Date.now();
  summary.lastOk = true;
  summary.lastError = null;
  return { grown, perRun };
}

let harvestTimer = null;

/** Schedule the fleet (no-op unless opted in). Safe to call at startup. */
function scheduleHarvest() {
  const enabled = harvestEnabled();
  summary.enabled = enabled;
  if (!enabled) {
    console.log('[antarctica-harvest] dormant (defaults verified dead 2026-11-08; set ACERMOVIES_DOMAINS/EE3_DOMAINS/MAXRLS_DOMAINS or ANTARCTICA_HARVEST=1 to activate)');
    return null;
  }
  if (harvestTimer) return harvestTimer;
  const hours = Math.max(1, parseInt(process.env.ANTARCTICA_HARVEST_REFRESH_HOURS, 10) || 6);
  let running = false;
  const run = async (trigger) => {
    if (running) return;
    running = true;
    try {
      const out = await harvestCatalogGrow({});
      console.log(`[antarctica-harvest] ${trigger} grow: ${out.grown} title(s), +${out.perRun.reduce((a, b) => a + (b.stored || 0), 0)} rows`);
    } catch (e) {
      summary.lastOk = false;
      summary.lastError = String(e?.message || e).slice(0, 160);
    } finally {
      running = false;
    }
  };
  const boot = setTimeout(() => { run('startup').catch(() => {}); }, 45 * 1000);
  if (boot.unref) boot.unref();
  harvestTimer = setInterval(() => { run('periodic').catch(() => {}); }, hours * 60 * 60 * 1000);
  if (harvestTimer.unref) harvestTimer.unref();
  console.log(`[antarctica-harvest] scheduled catalog grow (every ${hours}h)`);
  return harvestTimer;
}

function stats() {
  return { ...summary, perSite: { ...summary.perSite } };
}

module.exports = { harvestTitle, harvestCatalogGrow, scheduleHarvest, harvestEnabled, stats, PD_SITES, searchPosts, chooseBest, extractFromPost, matchesSe, parseSizeFromText };
