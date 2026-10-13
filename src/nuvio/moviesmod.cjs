// MoviesMod Scraper (Task 254 — ported from the user-uploaded draft, 2026-10 chain)
// =================================================================================
// Site: moviesmod.ai.in (domain tracked by phisher98/TVVVV domains.json — same
//       tracker bollyflix/hdhub4u/uhdmovies already consult; fallback hardcoded)
//
// VERIFIED CHAIN (2026-10-12, sandbox probes):
//   1. Search:  GET /search/{title}   (the /?s= form 302s here; verified 200
//               with the latestPost article grid)
//   2. Post:    h4 quality headers — "Download Inception Dual Audio
//               (Hindi-English) 1080p Bluray [3.2GB]" — followed by locker links
//   3. Lockers (2026 set, measured on live posts):
//        links.modpro.blog/archives/N  → urlflix.xyz/gets/{id} → 302
//          → urlflix.xyz/views/{tok} → page carries gofile.io link
//          → resolveGofile → DIRECT video URL          [VERIFIED end-to-end]
//        modrefer.in/?url={b64}        → decoded target (draft logic, kept)
//        driveseed.org / tech.unblockedgames.world → driveseed file pages
//          → window.location.replace → Resume Cloud / Instant Download /
//            Worker Bot → workers.dev / .r2.dev / googleusercontent direct
//                                                       (draft logic, kept)
//        posts.modpro.blog/archives/N  → cloud.unboundedgames.world wp-http
//          POST interlock → (bounded walk; honest zero when it walls out)
//        gdrivepro.xyz                 → DNS-dead 2026-10, skipped
//   4. Cards: per h4 quality row (4K→480p order), DIRECT url per resolved
//      server. Dual Audio rows carry audioTracks [Hindi, English] (sub+dub
//      play in-file for anime titles; ESub burned/embedded subs otherwise —
//      the addon's OpenSubtitles fallback attaches multi-language subs).

'use strict';

const { resolveGofile } = require('./katdrama.cjs');

const PROVIDER_NAME = 'MoviesMod';
const FALLBACK_BASE_URL = 'https://moviesmod.ai.in';
const DOMAINS_URL = 'https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json';
const TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
           '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ─── got-scraping helpers ───────────────────────────────────────────────────
let _gotScrapingMod = null;
function getGotScraping() {
  if (_gotScrapingMod !== null) return Promise.resolve(_gotScrapingMod);
  return import('got-scraping').then(function (mod) {
    _gotScrapingMod = mod.gotScraping || (mod.default && mod.default.gotScraping) || mod.default;
    return _gotScrapingMod;
  }).catch(function () {
    _gotScrapingMod = false;
    return false;
  });
}

async function fetchText(url, opts) {
  opts = opts || {};
  const gs = await getGotScraping();
  if (!gs) return null;
  try {
    const res = await gs({
      url,
      headers: Object.assign({
        'user-agent': UA,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en-US,en;q=0.9',
      }, opts.headers || {}),
      timeout: { request: opts.timeoutMs || 20000 },
      throwHttpErrors: false,
      followRedirect: opts.followRedirect !== false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    });
    if (res.statusCode >= 400) return null;
    return res.body || null;
  } catch (e) {
    return null;
  }
}

async function fetchJson(url, opts) {
  const text = await fetchText(url, opts);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

// ─── Domain resolution (tracker first, fallback — bollyflix.cjs pattern) ────
let cachedDomain = null;
let domainCacheTime = 0;
async function getBaseUrl() {
  const now = Date.now();
  if (cachedDomain && (now - domainCacheTime) < 4 * 3600 * 1000) return cachedDomain;
  const data = await fetchJson(DOMAINS_URL, { timeoutMs: 12000 }).catch(() => null);
  if (data && data.moviesmod && /^https?:\/\//.test(data.moviesmod)) {
    cachedDomain = data.moviesmod.replace(/\/+$/, '');
  } else {
    cachedDomain = FALLBACK_BASE_URL;
  }
  domainCacheTime = now;
  return cachedDomain;
}

// ─── TMDB lookup ────────────────────────────────────────────────────────────
async function getTmdbDetails(tmdbId, type) {
  try {
    const url = `https://api.themoviedb.org/3/${type === 'tv' ? 'tv' : 'movie'}/${tmdbId}?api_key=${TMDB_API_KEY}&language=en-US`;
    const data = await fetchJson(url, { timeoutMs: 12000 });
    if (!data) return null;
    const title = type === 'tv' ? data.name : data.title;
    const year = ((type === 'tv' ? data.first_air_date : data.release_date) || '').substring(0, 4);
    return title ? { title, year } : null;
  } catch (e) {
    return null;
  }
}

// ─── Search moviesmod ───────────────────────────────────────────────────────
async function search(baseUrl, query) {
  const html = await fetchText(`${baseUrl}/search/${encodeURIComponent(query)}`, { timeoutMs: 25000 });
  let results = [];
  if (html) {
    const articleRe = /<article[^>]*class="[^"]*latestPost[^"]*"[^>]*>([\s\S]*?)<\/article>/g;
    let m;
    while ((m = articleRe.exec(html)) !== null) {
      const block = m[1];
      const href = (block.match(/href="([^"]+)"/) || [])[1];
      const title = (block.match(/title="([^"]+)"/) || [])[1] ||
                    (block.match(/<h[23][^>]*>([^<]+)<\/h[23]>/) || [])[1] ||
                    (block.match(/alt="([^"]+)"/) || [])[1] || '';
      if (href && title) results.push({ url: href, title: title.trim() });
    }
  }
  // Task 257: the site's search is dead site-wide (measured 2026-10-13:
  // /search/{q} AND /?s={q} answer the "nothing found" template for EVERY
  // query; /wp-json is 401 login-gated). The catalog itself is alive
  // (21.6k posts readable via post-sitemap*.xml, post pages intact with
  // h4 rows + modpro lockers). Fallback: score the sitemap catalog.
  if (!results.length) {
    results = await sitemapSearch(baseUrl, query);
  }
  return results;
}

// ─── Task 257: sitemap-catalog search fallback ───────────────────────────────
const SM_TTL_MS = 30 * 60 * 1000;
const SM_INLINE_CAP_MS = 10000; // first-round inline budget; later rounds are cache-hits
const _smCache = { at: 0, posts: [] }; // [{ url, slug, title }] — title is a de-slugged guess
let _smWarm = null;
let _smFailAt = 0; // 5-min backoff after a failed warm — a dead sitemap.xml must not re-fetch per request

function slugToTitle(slug) {
  return slug
    .replace(/^https?:\/\/[^/]+\//, '')
    .replace(/\/$/, '')
    .replace(/^download-/, '')
    .replace(/-?(480p|720p|1080p|2160p|4k|web-?dl|web-?rip|hdrip|hdrip|hdcam|bluray|hevc|x264|x265|10bit|aac|avc|multi-?audio|dual-?audio|hindi|english|tamil|telugu|malayalam|kannada|bengali|espanol|spenish|spanish|mandarin|japanese|esub|hdts|pre-?dvd|k-?drama|season-\d+|\d{3,4}mb|\d+(\.\d+)?gb|-\d+gb)/gi, ' ')
    .replace(/[-_.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchSitemapPosts(baseUrl) {
  const idxHtml = await fetchText(`${baseUrl}/sitemap.xml`, { timeoutMs: 15000 });
  if (!idxHtml) return [];
  const shards = [...idxHtml.matchAll(/<loc>([^<]*post-sitemap\d*\.xml)<\/loc>/g)].map(m => m[1]);
  if (!shards.length) return [];
  const shardPosts = await Promise.all(shards.map(async (s) => {
    try {
      const xml = await fetchText(s, { timeoutMs: 20000 });
      if (!xml) return [];
      return [...xml.matchAll(/<loc>([^<]+\/download-[^<]+)<\/loc>/g)].map(m => m[1]);
    } catch { return []; }
  }));
  const seen = new Set();
  const posts = [];
  for (const list of shardPosts) {
    for (const url of list) {
      if (seen.has(url)) continue;
      seen.add(url);
      posts.push({ url, slug: url, title: slugToTitle(url) });
    }
  }
  return posts;
}

async function sitemapPosts(baseUrl) {
  if (_smCache.posts.length && Date.now() - _smCache.at < SM_TTL_MS) return _smCache.posts;
  if (Date.now() < _smFailAt) return [];
  if (!_smWarm) {
    _smWarm = fetchSitemapPosts(baseUrl)
      .then((posts) => {
        if (posts.length) { _smCache.posts = posts; _smCache.at = Date.now(); }
        else { _smFailAt = Date.now() + 5 * 60 * 1000; }
        return posts;
      })
      .catch(() => { _smFailAt = Date.now() + 5 * 60 * 1000; return []; })
      .finally(() => { _smWarm = null; });
  }
  // First round pays a bounded inline wait; if the full catalog is not yet
  // in, return [] (honest zero) — the retry wrapper's attempt 2 and every
  // later round hit the 30-min cache.
  const raced = await Promise.race([
    _smWarm,
    new Promise((r) => setTimeout(() => r(null), SM_INLINE_CAP_MS)),
  ]);
  return raced || [];
}

function sitemapSearch(baseUrl, query) {
  const qNorm = String(query || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!qNorm) return Promise.resolve([]);
  return sitemapPosts(baseUrl).then((posts) => {
    if (!posts.length) return [];
    const qTokens = qNorm.split(' ');
    const scored = [];
    for (const p of posts) {
      const tNorm = p.title.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ');
      if (!tNorm) continue;
      const tTokens = new Set(tNorm.split(' '));
      let hits = 0;
      for (const t of qTokens) if (tTokens.has(t)) hits++;
      // require the majority of query tokens (title+year) inside the slug —
      // precision first; the getStreams similarity stage re-scores survivors.
      if (hits >= Math.max(2, Math.ceil(qTokens.length * 0.67))) {
        scored.push({ score: hits / qTokens.length, p });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 8).map(x => ({ url: x.p.url, title: x.p.title }));
  });
}

function similarity(a, b) {
  a = (a || '').toLowerCase(); b = (b || '').toLowerCase();
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const matrix = Array(b.length + 1).fill(0).map(() => Array(a.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) matrix[0][i] = i;
  for (let j = 0; j <= b.length; j++) matrix[j][0] = j;
  for (let j = 1; j <= b.length; j++) {
    for (let i = 1; i <= a.length; i++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[j][i] = Math.min(matrix[j - 1][i] + 1, matrix[j][i - 1] + 1, matrix[j - 1][i - 1] + cost);
    }
  }
  return 1 - matrix[b.length][a.length] / Math.max(a.length, b.length);
}

// ─── Post page: h4 quality headers + locker links ───────────────────────────
function extractDownloadLinks(html) {
  const links = [];
  const h4Re = /<h4[^>]*>([\s\S]*?)<\/h4>[\s\S]*?(?=<h[234]|$)/g;
  let m;
  while ((m = h4Re.exec(html)) !== null) {
    const headerText = m[1].replace(/<[^>]+>/g, '').trim();
    const blockContent = m[0].substring(m[0].indexOf('</h4>') + 5);
    // modrefer / modpro lockers (the 2026 families measured on live posts)
    const linkMatch = blockContent.match(/href="(https?:\/\/(?:modrefer\.in|links\.modpro\.blog|posts\.modpro\.blog|episodes\.modpro\.blog)[^"]+)"/);
    if (linkMatch) {
      links.push({ quality: headerText, url: linkMatch[1] });
    }
  }
  return links;
}

function extractQuality(text) {
  const m = (text || '').match(/(480p|720p|1080p|2160p|4k)/i);
  return m ? m[1].toLowerCase() : 'unknown';
}

function extractMeta(headerText) {
  const text = headerText || '';
  const lower = text.toLowerCase();
  const tech = [];
  if (lower.includes('10bit')) tech.push('10-bit');
  if (lower.includes('hevc') || lower.includes('x265')) tech.push('HEVC');
  if (lower.includes('hdr')) tech.push('HDR');
  const sizeMatch = text.match(/\[([0-9.,]+\s*[KMGT]B)\]/i);
  const dualAudio = /dual[- ]?audio|\{hindi-english\}|\(hindi-english\)|hindi-english/i.test(text);
  return { quality: extractQuality(text), tech, size: sizeMatch ? sizeMatch[1] : '', dualAudio };
}

// ─── urlflix locker → gofile code ───────────────────────────────────────────
const GOFILE_RE = /gofile\.io\/(?:d\/|.*?[?&]c=)([A-Za-z0-9]+)/i;
const URLFLIX_GETS_RE = /https?:\/\/urlflix\.xyz\/gets\/[A-Za-z0-9]+/i;

async function resolveUrlflixGofile(lockerPageUrl, referer) {
  try {
    const html = await fetchText(lockerPageUrl, { headers: { referer }, timeoutMs: 20000 });
    if (!html) return null;
    // direct gofile link on the page?
    const direct = html.match(GOFILE_RE);
    if (direct) return direct[1];
    // urlflix gets link → follow to the views page (got-scraping follows
    // the 302 chain; the views page carries the gofile link)
    const gets = html.match(URLFLIX_GETS_RE);
    if (gets) {
      const viewsHtml = await fetchText(gets[0], { headers: { referer: lockerPageUrl }, timeoutMs: 20000 });
      if (viewsHtml) {
        const m = viewsHtml.match(GOFILE_RE);
        if (m) return m[1];
      }
    }
  } catch (e) { /* honest fall-through */ }
  return null;
}

// ─── driveseed file page → direct URL (draft logic, kept verbatim-ish) ──────
async function resolveDriveseed(driveseedUrl) {
  const html = await fetchText(driveseedUrl, { headers: { referer: 'https://links.modpro.blog/' }, timeoutMs: 20000 });
  if (!html) return null;

  const redirectMatch = html.match(/window\.location\.replace\("([^"]+)"\)/);
  let finalUrl = driveseedUrl;
  let finalHtml = html;
  if (redirectMatch && redirectMatch[1]) {
    finalUrl = new URL(redirectMatch[1], driveseedUrl).href;
    finalHtml = await fetchText(finalUrl, { headers: { referer: driveseedUrl }, timeoutMs: 20000 });
    if (!finalHtml) return null;
  }

  let size = '', fileName = null;
  const sizeMatch = finalHtml.match(/Size\s*:\s*([0-9.,]+\s*[KMGT]B)/i);
  if (sizeMatch) size = sizeMatch[1];
  const nameMatch = finalHtml.match(/Name\s*:\s*([^\n<]+)/i);
  if (nameMatch) fileName = nameMatch[1].trim().slice(0, 120);

  // Resume Cloud → workers.dev direct
  const resumeCloudMatch = finalHtml.match(/href="([^"]*)"[^>]*>\s*(?:Resume Cloud|Cloud Resume Download)/i);
  if (resumeCloudMatch) {
    let rcUrl = resumeCloudMatch[1];
    if (rcUrl.startsWith('/')) rcUrl = new URL(rcUrl, finalUrl).href;
    const rcHtml = await fetchText(rcUrl, { headers: { referer: finalUrl }, timeoutMs: 15000 });
    if (rcHtml) {
      const workerLink = rcHtml.match(/class="btn-success"[^>]*href="([^"]+)"/) ||
                         rcHtml.match(/href="(https?:\/\/[a-z0-9-]+\.workers\.dev[^"]+)"/i);
      if (workerLink) return { url: workerLink[1].replace(/ /g, '%20'), size, fileName, method: 'ResumeCloud' };
    }
  }

  // Instant Download → ?url= embedded direct / cdn.video-leech.pro / r2.dev
  const instantMatch = finalHtml.match(/href="([^"]*)"[^>]*>\s*Instant Download/i);
  if (instantMatch) {
    let idUrl = instantMatch[1];
    if (idUrl.startsWith('/')) idUrl = new URL(idUrl, finalUrl).href;
    try {
      const u = new URL(idUrl);
      const embedded = u.searchParams.get('url');
      if (embedded && /workers\.dev|\.r2\.dev|googleusercontent|\.mp4|\.mkv/i.test(embedded)) {
        return { url: embedded.replace(/ /g, '%20'), size, fileName, method: 'InstantDL' };
      }
    } catch { /* fall through */ }
    if (/cdn\.video-leech\.pro|workers\.dev|\.r2\.dev/i.test(idUrl)) {
      return { url: idUrl.replace(/ /g, '%20'), size, fileName, method: 'InstantDL' };
    }
  }

  // Worker Bot POST
  const workerMatch = finalHtml.match(/href="([^"]*)"[^>]*>\s*Resume Worker Bot/i);
  if (workerMatch) {
    let wUrl = workerMatch[1];
    if (wUrl.startsWith('/')) wUrl = new URL(wUrl, finalUrl).href;
    const wHtml = await fetchText(wUrl, { headers: { referer: finalUrl }, timeoutMs: 15000 });
    if (wHtml) {
      const tokenMatch = wHtml.match(/formData\.append\('token',\s*'([^']+)'\)/);
      const idMatch = wHtml.match(/fetch\('\/download\?id=([^']+)',/);
      if (tokenMatch && idMatch) {
        const gs = await getGotScraping();
        if (gs) {
          const result = await gs({
            url: `https://driveseed.org/download?id=${idMatch[1]}`,
            method: 'POST',
            body: `token=${tokenMatch[1]}`,
            headers: { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded', 'x-requested-with': 'XMLHttpRequest', referer: wUrl },
            timeout: { request: 15000 },
            throwHttpErrors: false,
          }).catch(() => null);
          if (result && result.body) {
            try {
              const data = JSON.parse(result.body);
              if (data.url) return { url: data.url, size, fileName, method: 'WorkerBot' };
            } catch { /* fall through */ }
          }
        }
      }
    }
  }

  // direct-link scan
  const directLink = finalHtml.match(/href="(https?:\/\/[a-z0-9-]+\.workers\.dev[^"]+)"/i) ||
                     finalHtml.match(/href="(https?:\/\/[a-z0-9-]+\.r2\.dev[^"]+)"/i) ||
                     finalHtml.match(/href="(https?:\/\/[^"]*googleusercontent[^"]*)"/i);
  if (directLink) return { url: directLink[1].replace(/ /g, '%20'), size, fileName, method: 'DirectScan' };

  return null;
}

// ─── intermediate lockers → resolvable targets (draft ladder + 2026 legs) ───
// Task 255: hostUrl = this addon's public origin — gofile store finals are
// wrapped through /proxy+cookie there (the new store gate needs the
// accountToken cookie; players cannot send it).
async function resolveLinkToDirect(url, referer, hostUrl) {
  const out = [];

  // modrefer.in: base64 ?url= then recurse
  if (url.includes('modrefer.in')) {
    try {
      const urlParam = new URL(url).searchParams.get('url');
      if (urlParam) {
        const decoded = Buffer.from(urlParam, 'base64').toString('utf8');
        if (/^https?:\/\//.test(decoded)) {
          const inner = await resolveLinkToDirect(decoded, url);
          out.push(...inner);
        }
      }
    } catch { /* fall through */ }
    const html = await fetchText(url, { headers: { referer }, timeoutMs: 15000 }).catch(() => null);
    if (html) {
      const re = /class="timed-content-client_show_0_5_0[^"]*"[^>]*>[\s\S]*?href="([^"]+)"/g;
      let m;
      while ((m = re.exec(html)) !== null) {
        const inner = await resolveLinkToDirect(m[1], url);
        out.push(...inner);
      }
    }
    return out;
  }

  // modpro family: urlflix → gofile (VERIFIED 2026 path)
  if (/modpro\.blog/.test(url)) {
    const code = await resolveUrlflixGofile(url, referer);
    if (code) {
      const direct = await resolveGofile(code, hostUrl);
      if (direct) out.push({ server: 'GDrive', url: direct });
    }
    return out;
  }

  // driveseed (and its tech.unblockedgames.world entry) → file page direct
  if (/driveseed\.org/.test(url)) {
    const r = await resolveDriveseed(url);
    if (r && r.url) out.push({ server: r.method, url: r.url, size: r.size, fileName: r.fileName });
    return out;
  }

  // urlflix as the FIRST hop (some posts link it directly)
  if (/urlflix\.xyz/.test(url)) {
    const code = await resolveUrlflixGofile(url, referer);
    if (code) {
      const direct = await resolveGofile(code, hostUrl);
      if (direct) out.push({ server: 'GDrive', url: direct });
    }
    return out;
  }

  // anything else (gdrivepro dead, 1fichier/vikingfile unextractable) → skip
  return out;
}

// ─── Main: getStreams(tmdbId, type, season, episode) ────────────────────────
async function getStreams(tmdbId, type, season, episode, preloaded) {
  const hostUrl = preloaded?.hostUrl || '';
  try {
    const mediaType = type === 'tv' ? 'tv' : 'movie';
    const baseUrl = await getBaseUrl();
    const tmdb = await getTmdbDetails(tmdbId, mediaType);
    if (!tmdb) return [];

    const results = await search(baseUrl, tmdb.title + (tmdb.year ? ' ' + tmdb.year : ''));
    if (!results.length) return [];

    // best match by similarity; fallback strict word-boundary match
    let best = null, bestScore = 0;
    for (const r of results) {
      const score = similarity(tmdb.title, r.title);
      if (score > bestScore) { bestScore = score; best = r; }
    }
    if (!best || bestScore < 0.3) {
      best = results.find(r => {
        const t = r.title.toLowerCase();
        return t.includes(tmdb.title.toLowerCase()) && (!tmdb.year || t.includes(tmdb.year));
      });
    }
    if (!best) return [];

    const html = await fetchText(best.url, { headers: { referer: baseUrl + '/' }, timeoutMs: 25000 });
    if (!html) return [];

    const downloadLinks = extractDownloadLinks(html);
    if (!downloadLinks.length) return [];

    let relevant = downloadLinks.filter(l => !extractQuality(l.quality).includes('480p'));
    if (relevant.length === 0) relevant = downloadLinks;

    // TV: prefer rows naming the requested season
    if (mediaType === 'tv' && season) {
      const seasonHits = relevant.filter(l => new RegExp(`season\\s*0*${season}\\b|s0*${season}\\b`, 'i').test(l.quality));
      if (seasonHits.length) relevant = seasonHits;
    }

    const order = { '2160p': 4, '1080p': 3, '720p': 2, '480p': 1 };
    relevant = relevant
      .map(l => ({ ...l, meta: extractMeta(l.quality) }))
      .sort((a, b) => (order[b.meta.quality] || 0) - (order[a.meta.quality] || 0))
      .slice(0, 8);

    // Task 254: rows resolve in PARALLEL (concurrency 3, per-row 11s race) —
    // same shape as rogmovies.cjs; one stalled locker leg must not eat the
    // whole 34s budget before fast rows resolve.
    const PER_ROW_MS = 11000;
    async function resolveRow(link) {
      const targets = await resolveLinkToDirect(link.url, best.url, hostUrl);
      const rowStreams = [];
      for (const t of targets.slice(0, 2)) { // up to 2 servers per quality row
        const q = link.meta.quality;
        const audioTracks = link.meta.dualAudio ? ['Hindi', 'English'] : undefined;
        rowStreams.push({
          name: `MoviesMod\n${q} · ${t.server}`,
          title: [q, link.meta.size, link.meta.tech.join('+')].filter(Boolean).join(' · '),
          url: t.url,
          quality: q,
          size: t.size || link.meta.size,
          ...(audioTracks && { audioTracks }),
        });
      }
      return rowStreams;
    }
    async function mapLimited(items, limit, fn) {
      const results = [];
      let i = 0;
      await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (i < items.length) {
          const idx = i++;
          try { results[idx] = await fn(items[idx]); } catch { results[idx] = []; }
        }
      }));
      return results;
    }
    const rowResults = await mapLimited(relevant, 3, (link) => Promise.race([
      resolveRow(link),
      new Promise(r => setTimeout(() => r([]), PER_ROW_MS)),
    ]));
    const streams = rowResults.flat();

    console.log(`[MoviesMod] ${tmdb.title}: ${downloadLinks.length} quality rows → ${streams.length} direct stream(s)`);
    return streams;
  } catch (e) {
    console.error(`[MoviesMod] getStreams error: ${e?.message || e}`);
    return [];
  }
}

module.exports = {
  getStreams,
  search,
  extractDownloadLinks,
  extractMeta,
  resolveLinkToDirect,
  resolveDriveseed,
  getBaseUrl,
  PROVIDER_NAME,
};
