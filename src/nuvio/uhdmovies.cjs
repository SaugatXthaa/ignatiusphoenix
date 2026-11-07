// src/nuvio/uhdmovies.cjs — Task 84 full rewrite (clean, deobfuscated)
//
// WHY A REWRITE: uhdmovies.my was rebuilt (Task 83 recheck evidence — post pages
// lost the unblockedgames gateway links + [size] tags the old parser keyed on,
// "5 matching post(s) → 0 release(s)" on prod AND sandbox). Code search shows no
// public resolver handles the new chain, so it was RE'd live from this repo:
//   scripts/task84_uhd_dump.mjs / task84_uhd_fullchain.mjs / task84_uhd_e2e.mjs
//
// THE NEW CHAIN (verified end-to-end 2026-09-23, Dune 2021 2160p 20.74GB @5.5s):
//   1. post page      -> anchors to en.thenaukriadda.in/?sid=<long b64> labelled
//                        "[ Hindi...5.1 English] x265- UHDMovies [ 20.74GB ]"
//   2. sid landing    -> GET ?sid= sets lp_ck_test cookie; page auto-POSTs a
//                        form#lp-land (_lp_http=<sid>)
//   3. decoy hop      -> POST _lp_http2/_lp_token/_lp_chain/_lp_hop_index to a
//                        decoy blog path on thenaukriadda.in -> full article page
//                        whose INLINE JS (plain text, no obfuscation) does:
//                          sc("lp-<key>","<zlib-b64 payload>",60)   [cookie]
//                          <a id="lp-btn-go" href="?lp_go=lp-<key>"> [reveal]
//   4. lp_go          -> GET ?lp_go=lp-<key> WITH cookie lp-<key>=<payload> ->
//                        meta-refresh to driveseed.org/r?key=..&id=..
//   5. driveseed      -> r?key page JS-replaces to /file/<id>; file page has an
//                        "Instant Download" anchor of one of two families:
//                        a) cdn.video-gen.xyz/<hex>::<md5>   (no query)
//                        b) cdn.video-plex.xyz/?url=<hex>
//   6. instant CDN    -> a) fetch w/ full browser headers + Referer ->
//                           302 -> video-seed.dev/?url=<REAL direct URL>
//                        b) POST https://<host>/api  keys=<hex>  -> {"url": ...}
//                        (the plain landing page without ?url= is a decoy; the
//                        browser-header fetch is what triggers the redirect)
//   7. FINAL          -> video-downloads.googleusercontent.com/... direct file
//                        (video/mkv, Range-supported; NO Referer wanted — the
//                        wrapper's NO_REFERER_HOSTS already routes these direct)
//
// The old "Session expired" wall reported during earlier recon was simply the
// missing JS-set lp-<key> cookie — no rewarded ad is involved in this variant.
// No captcha is solved and no ad is interacted with anywhere in this chain.

const SITE_SECRETS = require('../utils/site-secrets.cjs');
const { boundedFetchJson, boundedFetchText } = require('../utils/bounded-read.cjs'); // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
const { guardedProbeFetch } = require('../utils/guardedProbe.cjs');

const PROVIDER_NAME = 'UHDMovies';
const DOMAIN_LIST_URL = 'https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json';
const FALLBACK_DOMAINS = ['https://uhdmovies.my', 'https://uhdmovies.autos'];
const TMDB_URL = 'https://api.themoviedb.org/3';
const TMDB_API_KEY = SITE_SECRETS.TMDB_PRIMARY;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const BROWSER_HEADERS = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
  'Accept-Language': 'en-US,en;q=0.9',
  'Cache-Control': 'max-age=0',
  'Upgrade-Insecure-Requests': '1',
};
const FETCH_TIMEOUT_MS = 15000;       // per-HTTP-request cap (prod measured chains 3-8s/hop; 12s aborted 3/5 chains)
const CHAIN_TIMEOUT_MS = 20000;       // per-release multi-hop cap
const SWEEP_SOFT_MS = 22000;          // stop launching new chains after this
const MAX_POSTS = 2;                  // top-scoring posts to mine
const MAX_RELEASES = 4;               // sid chains to resolve in parallel

function log(m) { console.log(`[${PROVIDER_NAME}] ${m}`); }
function err(m) { console.error(`[${PROVIDER_NAME}] ${m}`); }

// ── HTTP session (cookie jar per chain — the lp hops are session-bound) ──────
function createSession() {
  const jar = {};
  function absorb(res) {
    const list = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of list) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      if (i > 0) jar[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
    }
  }
  const cookieHeader = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  async function fetchDoc(url, opts = {}) {
    const headers = { ...BROWSER_HEADERS, ...(opts.headers || {}) };
    const cookie = cookieHeader();
    if (cookie) headers.Cookie = cookie;
    const init = { method: opts.method || 'GET', headers, signal: AbortSignal.timeout(opts.timeoutMs || FETCH_TIMEOUT_MS), redirect: opts.redirect || 'manual' };
    if (opts.body) { init.body = opts.body; }
    // Task 390 (audit-cf-run1: nuvio-bare-fetch-tier uhdmovies): the tracker guard covered only the FIRST hop —
    // every hop this session dials is upstream-chosen and now rides guardedProbeFetch; refusal → chain dropped.
    const res = await guardedProbeFetch(url, init);
    absorb(res);
    const body = res.status >= 300 && res.status < 400 ? '' : await boundedFetchText(res)
    return { status: res.status, location: res.headers.get('location'), body, finalUrl: res.url };
  }
  return { jar, fetchDoc };
}

function stripTags(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&').replace(/&#0*39;|&apos;/gi, "'").replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ── TMDB metadata ────────────────────────────────────────────────────────────
// Task 84d: merged resolves burst 40+ sources at TMDB simultaneously —
// single-shot metadata fetches failed under that burst and the empty result
// hit the 60s negative cache every round (isolated probes always worked).
// Retry ×3 with backoff + key rotation breaks the loop.
async function tmdbGet(path) {
  const keys = [TMDB_API_KEY, SITE_SECRETS.TMDB_SECONDARY, SITE_SECRETS.TMDB_TERTIARY].filter(Boolean);
  let lastErr = null;
  for (let i = 0; i < keys.length; i++) {
    try {
      const res = await fetch(`${TMDB_URL}${path}${path.includes('?') ? '&' : '?'}api_key=${keys[i]}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (res.ok) return await boundedFetchJson(res)
      lastErr = new Error(`TMDB HTTP ${res.status}`);
    } catch (e) { lastErr = e; }
    await new Promise(r => setTimeout(r, 250 * (i + 1)));
  }
  throw lastErr || new Error('TMDB failed');
}
async function fetchMetadata(tmdbId) {
  const j = await tmdbGet(`/movie/${tmdbId}`);
  return {
    title: j.title || j.original_title || '',
    originalTitle: j.original_title || '',
    year: String(j.release_date || '').slice(0, 4),
  };
}
// Task 490: TV metadata for the series lane — same shape as fetchMetadata.
async function fetchTvMetadata(tmdbId) {
  const j = await tmdbGet(`/tv/${tmdbId}`);
  return {
    title: j.name || j.original_name || '',
    originalTitle: j.original_name || '',
    year: String(j.first_air_date || '').slice(0, 4),
  };
}

// ── Domains (phisher98 list, 1h cache) ───────────────────────────────────────
let _domainCache = null;
let _domainCacheAt = 0;
async function domainCandidates() {
  if (_domainCache && Date.now() - _domainCacheAt < 3600000) return _domainCache;
  let domains = FALLBACK_DOMAINS.slice();
  try {
    const res = await fetch(DOMAIN_LIST_URL, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const j = await boundedFetchJson(res)
      // Task 321 (security audit run-1, tracker-domains-json-unguarded-fetch-chain):
      // the tracker value used to be prepended with NO URL check at all — an
      // untrusted upstream string became the base of the whole fetchDoc chain.
      // https + public egress policy now gate the candidate.
      if (j && j.UHDMovies) {
        try {
          const u = new URL(String(j.UHDMovies));
          const guard = require('../utils/egress-guard.cjs');
          if (u.protocol === 'https:' && guard.isPublicHttpUrl(u)) {
            await guard.assertPublicDns(u.hostname);
            domains = [String(j.UHDMovies), ...domains];
          }
        } catch (e2) { /* hostile/unroutable tracker value — keep fallbacks */ }
      }
    }
  } catch (e) { /* keep fallbacks */ }
  _domainCache = [...new Set(domains.map(d => d.replace(/\/+$/, '')))];
  _domainCacheAt = Date.now();
  return _domainCache;
}

// ── Task 490: series lane ─────────────────────────────────────────────────────
// UHDMovies hosts TV seasons as posts whose bodies carry PER-EPISODE sid
// chains (measured 2026-11-08: the "Breaking Bad (Season 1-5)" post carries
// 193 thenaukriadda anchors grouped into per-release blocks — "Episode 1"..
// "Episode 16" + "Zip / Pack" — headed by release names like "Breaking Bad
// S02 1080p BluRay REMUX AVC [...] ~ FraMeSToR [8GB / E]"). The movie scorer
// below SKIPS season posts (the /\bseason\b|\bs\d{1,2}\b/ guard), so series
// support is a separate additive lane: season-covering post match → per-
// season block extraction → per-episode sid resolution. The sid→drive→direct
// chain and the card pipeline are the EXISTING movie machinery (resolveRelease
// + buildDropdownMetadata shape) — zero movie-path behavior change.

// Which seasons does a post title cover? "Season 1-5" / "Seasons 1 to 5" /
// "S01-S05" / "Season 2" / "S02" forms. "S05E16 Added" never adds a season
// (the S-token inside SxxExx has no trailing word boundary). Empty set = not
// a series post.
function parseSeasonCoverage(text) {
  const covered = new Set();
  const t = String(text || '');
  const addRange = (a, b) => {
    const lo = Number(a); const hi = Number(b);
    if (lo >= 1 && hi >= lo && hi <= 99) for (let s = lo; s <= hi; s++) covered.add(s);
  };
  for (const m of t.matchAll(/\bseasons?\s*(\d{1,2})\s*(?:[-–—]|to)\s*(\d{1,2})\b/gi)) addRange(m[1], m[2]);
  for (const m of t.matchAll(/\bS(\d{1,2})\s*[-–—]\s*S?(\d{1,2})\b/g)) addRange(m[1], m[2]);
  for (const m of t.matchAll(/\bseasons?\s*(\d{1,2})\b(?!\s*(?:[-–—]|to)\s*\d)/gi)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 99) covered.add(n);
  }
  for (const m of t.matchAll(/\bS(\d{1,2})\b/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 99) covered.add(n);
  }
  return covered;
}

function findSeriesInSearch(html, meta, season) {
  const nTitle = normalizeTitle(meta.title);
  const nOrig = normalizeTitle(meta.originalTitle);
  const posts = [];
  const articles = String(html || '').match(/<article\b[^>]*>[\s\S]*?<\/article>/gi) || [];
  for (const art of articles) {
    const aM = art.match(/<a\b[^>]*>[\s\S]*?<\/a>/i);
    if (!aM) continue;
    const tag = aM[0];
    const href = (tag.match(/\bhref\s*=\s*"([^"]*)"/i) || [])[1] || (tag.match(/\bhref\s*=\s*'([^']*)'/i) || [])[1];
    const titleAttr = (tag.match(/\btitle\s*=\s*"([^"]*)"/i) || [])[1] || (tag.match(/\btitle\s*=\s*'([^']*)'/i) || [])[1] || '';
    const text = stripTags(titleAttr + ' ' + tag);
    if (!href || !text) continue;
    const covered = parseSeasonCoverage(text);
    if (!covered.size || !covered.has(Number(season))) continue; // not a series post / wrong season
    const nText = normalizeTitle(text);
    const yearM = text.match(/\b(19|20)\d{2}\b/);
    const year = yearM ? Number(yearM[0]) : null;
    const wantYear = meta.year ? Number(meta.year) : null;
    if (wantYear && year && Math.abs(year - wantYear) > 1) continue;
    let score = 0;
    if (nTitle && nText.includes(nTitle)) score += 4;
    if (nOrig && nOrig !== nTitle && nText.includes(nOrig)) score += 3;
    if (meta.year && nText.includes(String(meta.year))) score += 2;
    if (score >= 4) posts.push({ href, score });
  }
  posts.sort((a, b) => b.score - a.score);
  return [...new Set(posts.map(p => p.href))];
}

async function findSeriesPages(meta, season) {
  const domains = await domainCandidates();
  for (const base of domains) {
    try {
      const s = createSession();
      const res = await s.fetchDoc(`${base}/?s=${encodeURIComponent(meta.title)}`, { headers: { Referer: base + '/' }, redirect: 'follow' });
      if (res.status !== 200) continue;
      const found = findSeriesInSearch(res.body, meta, season).map(h => { try { return new URL(h, base).toString(); } catch { return null; } }).filter(Boolean);
      if (found.length) return found;
    } catch (e) { /* next domain */ }
  }
  return [];
}

// Walk a season post's anchors into release blocks. Blocks are separated by
// >40-char text gaps carrying the NEXT block's release name (measured gaps
// 409-637 chars; intra-block episode anchors are adjacent, len 1). Season
// context rides "SEASON N" headings + the block name's own SNN token.
function extractSeriesBlocks(html) {
  const body = String(html || '');
  const anchors = [];
  NAUKRI_ANCHOR.lastIndex = 0;
  let m;
  while ((m = NAUKRI_ANCHOR.exec(body)) !== null) {
    anchors.push({
      sidUrl: m[1].replace(/&amp;/g, '&'),
      label: stripTags(m[3]),
      index: m.index,
      end: m.index + m[0].length,
    });
  }
  const blocks = [];
  let cur = null;
  let prevEnd = 0;
  let lastSeason = 0;
  let seasonCtx = 0;
  for (const a of anchors) {
    const gap = stripTags(body.slice(prevEnd, a.index));
    // Block boundary law (STRIPPED-text lengths): intra-block episode anchors
    // are adjacent (stripped gap ≈ 0-1 chars) while inter-block gaps carry the
    // next block's tier label ("1080p Remux [ 11 GB/ E ]" ≈ 23 stripped chars,
    // full release names ≈ 100+). Threshold 8 splits the measured classes.
    if (gap.length > 8) {
      const shM = gap.match(/\bSEASON\s*(\d{1,2})\b/i);
      if (shM) seasonCtx = Number(shM[1]);
      // Release-name window: the gap before the FIRST block of a post page
      // carries the post synopsis (measured: 180-char tail = narrative text),
      // so center the label on the LAST SNN token found anywhere in the gap
      // (release names carry "SNN … [size/E][size/Zip]"). Tier-only label
      // posts (measured post B: "1080p Remux | [11 GB/E]", "2160p 4k SDR
      // Web-DL | [5 GB/E]" — seasons ride "Season N" headings) center on the
      // LAST tier token instead. Both windows keep the size brackets.
      let name;
      const gAll = [...gap.matchAll(/\bS\d{1,2}\b/g)];
      if (gAll.length) {
        const idx = gAll[gAll.length - 1].index;
        name = gap.slice(Math.max(0, idx - 60), idx + 220).trim();
      } else {
        const tAll = [...gap.matchAll(/\b(?:2160p|1080p|720p|480p)\b/gi)];
        name = tAll.length
          ? gap.slice(Math.max(0, tAll[tAll.length - 1].index - 30), tAll[tAll.length - 1].index + 160).trim()
          : gap.slice(-180).trim();
      }
      const sM = name.match(/\bS(\d{1,2})\b/);
      // Season law: explicit SNN in the release name → that season; else the
      // "SEASON N" heading context; else the monotonic page default (measured
      // post B: Season-1 blocks carry NO heading and NO SNN — seasons ascend
      // in page order and every later season re-anchors via a heading).
      const season = sM ? Number(sM[1]) : (seasonCtx || lastSeason || 1);
      lastSeason = season;
      cur = {
        name,
        season,
        quality: parseQuality(name),
        size: parseSize(name),
        perEpSize: (name.match(/([\d.]+\s*(?:GB|MB))\s*\/\s*E/i) || [])[1] || '',
        remux: /remux/i.test(name),
        eps: new Map(),
      };
      if (cur.season >= 1) blocks.push(cur); else cur = null;
    }
    prevEnd = a.end;
    if (!cur) continue;
    const em = a.label.match(/episode\s*=?\s*(\d{1,3})/i);
    if (em) cur.eps.set(Number(em[1]), a.sidUrl);
  }
  return blocks;
}

function buildSeriesMetadata(meta, release, season, episode) {
  const q = release.quality || 'Unknown';
  let qIcon = '🎬 ' + q;
  if (q === '2160p') qIcon = '✨ 4K';
  else if (q === '1080p') qIcon = '🖥️ 1080p';
  else if (q === '720p') qIcon = '🛰️ 720p';
  const size = release.size ? `📦 ${release.size}` : '📦 Size unknown';
  const audio = '🗣️ Multi-Audio';
  const seTag = `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
  const line1 = `🎬 ${meta.title}${meta.year ? ` (${meta.year})` : ''} ${seTag}`;
  const line2 = `${qIcon} | ${size} | ${audio}`;
  const line3 = `🎞️ MKV | ⚡ Direct DriveSeed${release.remux ? ' | 📥 REMUX' : ''}`;
  const label = release.label ? `\n📝 ${release.label.slice(0, 120)}` : '';
  return `${line1}\n${line2}\n${line3}${label}`;
}

// Per-season search memo — the post hunt is shared by every episode of the
// season (same Task-146 law as the movie memo: only non-empty results memo).
const _seriesMemo = new Map(); // `${tmdbId}:s${season}` -> { ts, blocks }

async function collectSeriesReleases(tmdbId, meta, season, episode) {
  const key = `${tmdbId}:s${season}`;
  let memo = _seriesMemo.get(key);
  if (memo && Date.now() - memo.ts < SEARCH_MEMO_TTL_MS) {
    log(`using memoized series post(s)/block(s) (${memo.blocks.length})`);
  } else {
    const postPages = (await findSeriesPages(meta, season)).slice(0, MAX_POSTS);
    if (!postPages.length) { log(`no series post for ${meta.title} S${season}`); return []; }
    log(`found ${postPages.length} matching series post(s)`);
    const postHtmls = await Promise.allSettled(postPages.map(async p => {
      const s = createSession();
      const res = await s.fetchDoc(p, { headers: { Referer: 'https://uhdmovies.my/' } });
      let html = res.status === 200 ? res.body : '';
      if (!extractSeriesBlocks(html).length) {
        await new Promise(r => setTimeout(r, 700));
        const res2 = await s.fetchDoc(p, { headers: { Referer: 'https://uhdmovies.my/' } });
        if (res2.status === 200 && extractSeriesBlocks(res2.body).length) html = res2.body;
      }
      return html;
    }));
    const blocks = [];
    for (const ph of postHtmls) {
      if (ph.status === 'fulfilled' && ph.value) {
        for (const b of extractSeriesBlocks(ph.value)) blocks.push(b);
      }
    }
    if (!blocks.length) { log(`series post(s) carried 0 episode block(s)`); return []; }
    log(`found ${blocks.length} release block(s) across posts`);
    memo = { ts: Date.now(), blocks };
    if (_seriesMemo.size >= 80) _seriesMemo.delete(_seriesMemo.keys().next().value);
    _seriesMemo.set(key, memo);
  }
  const matched = [];
  for (const b of memo.blocks) {
    const sid = b.eps.get(Number(episode));
    if (sid && b.season === Number(season)) {
      matched.push({ sidUrl: sid, label: b.name, quality: b.quality, size: b.perEpSize || b.size, remux: b.remux });
    }
  }
  // 4K first; REMUX first within a tier (the owner's remux priority)
  matched.sort((a, b) => (qRank(a.quality) - qRank(b.quality)) || ((b.remux ? 1 : 0) - (a.remux ? 1 : 0)));
  return matched;
}

// ── Search → post URLs (title+year scoring, ported from the old parser) ──────
function normalizeTitle(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
function findMoviesInSearch(html, meta) {
  const nTitle = normalizeTitle(meta.title);
  const nOrig = normalizeTitle(meta.originalTitle);
  const posts = [];
  const articles = String(html || '').match(/<article\b[^>]*>[\s\S]*?<\/article>/gi) || [];
  for (const art of articles) {
    const aM = art.match(/<a\b[^>]*>[\s\S]*?<\/a>/i); // first anchor = post link
    if (!aM) continue;
    const tag = aM[0];
    const href = (tag.match(/\bhref\s*=\s*"([^"]*)"/i) || [])[1] || (tag.match(/\bhref\s*=\s*'([^']*)'/i) || [])[1];
    const titleAttr = (tag.match(/\btitle\s*=\s*"([^"]*)"/i) || [])[1] || (tag.match(/\btitle\s*=\s*'([^']*)'/i) || [])[1] || '';
    const text = stripTags(titleAttr + ' ' + tag);
    if (!href || !text) continue;
    const nText = normalizeTitle(text);
    const yearM = text.match(/\b(19|20)\d{2}\b/);
    const year = yearM ? Number(yearM[0]) : null;
    const wantYear = meta.year ? Number(meta.year) : null;
    if (wantYear && year && Math.abs(year - wantYear) > 1) continue;
    if (/\bseason\b|\bs\d{1,2}\b/i.test(text)) continue;
    let score = 0;
    if (nTitle && nText.includes(nTitle)) score += 4;
    if (nOrig && nText.includes(nOrig)) score += 3;
    if (meta.year && nText.includes(String(meta.year))) score += 2;
    if (score >= 4) posts.push({ href, score });
  }
  posts.sort((a, b) => b.score - a.score);
  return [...new Set(posts.map(p => p.href))];
}

async function findMoviePages(meta) {
  const domains = await domainCandidates();
  for (const base of domains) {
    try {
      const s = createSession();
      // NOTE: /?s= 301s to /search/<q> on the new WordPress layout — must follow
      const res = await s.fetchDoc(`${base}/?s=${encodeURIComponent(meta.title)}`, { headers: { Referer: base + '/' }, redirect: 'follow' });
      if (res.status !== 200) continue;
      const found = findMoviesInSearch(res.body, meta).map(h => { try { return new URL(h, base).toString(); } catch { return null; } }).filter(Boolean);
      if (found.length) return found;
    } catch (e) { /* next domain */ }
  }
  return [];
}

// ── Release extraction (NEW page structure) ──────────────────────────────────
function parseQuality(label) {
  if (/\b2160p\b|\b4k\b|\buhd\b/i.test(label)) return '2160p';
  const m = label.match(/\b(1080|720|480)p\b/i);
  return m ? m[1] + 'p' : 'Unknown';
}
// tier rank shared by the movie + series release sorts (Task 490)
const qRank = q => (q === '2160p' ? 0 : q === '1080p' ? 1 : q === '720p' ? 2 : 3);
function parseSize(label) {
  const m = label.match(/\[\s*([\d.]+)\s*(GB|MB)\s*\]/i) || label.match(/([\d.]+)\s*(GB|MB)\s*\]/i);
  return m ? `${m[1]}${m[2].toUpperCase()}` : '';
}
// Long sids = per-release G-Drive buttons; short sids = category links.
const NAUKRI_ANCHOR = /<a\b[^>]+href="(https:\/\/en\.thenaukriadda\.in\/\?sid=([A-Za-z0-9+/=]{200,}))"[^>]*>([\s\S]*?)<\/a>/gi;
function extractReleases(html) {
  const releases = [];
  const seen = {};
  const body = String(html || '');
  NAUKRI_ANCHOR.lastIndex = 0;
  let m;
  while ((m = NAUKRI_ANCHOR.exec(body)) !== null) {
    const sidUrl = m[1].replace(/&amp;/g, '&');
    if (seen[sidUrl]) continue;
    seen[sidUrl] = true;
    // release label lives in the text right before the anchor
    const before = stripTags(body.slice(Math.max(0, m.index - 1200), m.index));
    const label = before.slice(-160);
    releases.push({
      sidUrl,
      label,
      quality: parseQuality(label),
      size: parseSize(label),
    });
  }
  // prefer 4K first, then by parsed size desc
  releases.sort((a, b) => qRank(a.quality) - qRank(b.quality));
  return releases;
}

// ── Stage 1: thenaukriadda sid chain → driveseed destination ────────────────
function parseLpForm(html) {
  const f = html.match(/<form id="lp[^"]*"[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/);
  if (!f) return null;
  const fields = {};
  for (const mm of f[2].matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)) fields[mm[1]] = mm[2];
  return { action: f[1], fields };
}
async function resolveSidToDest(sidUrl) {
  const s = createSession();
  let res = await s.fetchDoc(sidUrl, { headers: { Referer: 'https://uhdmovies.my/' } });
  let form = parseLpForm(res.body);
  let hops = 0;
  while (form && hops < 6) {
    hops++;
    res = await s.fetchDoc(form.action, {
      method: 'POST',
      body: new URLSearchParams(form.fields).toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: sidUrl },
    });
    if (res.status >= 300 && res.status < 400 && res.location) {
      res = await s.fetchDoc(res.location, { headers: { Referer: form.action } });
    }
    form = parseLpForm(res.body);
  }
  const scM = res.body.match(/sc\("([^"]+)","([^"]+)",\d+\)/);
  const goM = res.body.match(/\?lp_go=(lp-[a-z0-9]+)/i);
  if (!scM || !goM) return null;
  // the page's inline JS sets this cookie before navigating — mirror it
  s.jar[scM[1]] = scM[2];
  const g = await s.fetchDoc(`https://en.thenaukriadda.in/?lp_go=${goM[1]}`, { headers: { Referer: 'https://en.thenaukriadda.in/' } });
  const meta = g.body.match(/http-equiv="refresh"[^>]*url=([^">]+)/i)
    || g.body.match(/location(?:\.href|\.replace)?\s*[(=]\s*["']([^"']+)["']/i);
  return meta ? meta[1].replace(/\\\//g, '/') : g.location || null;
}

// ── Stage 2: driveseed r?key → /file/<id> → instant anchor ──────────────────
async function resolveDestToFile(destUrl) {
  const s = createSession();
  let res = await s.fetchDoc(destUrl, { headers: { Referer: 'https://uhdmovies.my/' } });
  const rep = res.body.match(/window\.location\.replace\(["']([^"']+)["']\)/)
    || res.body.match(/window\.location\.href\s*=\s*["']([^"']+)["']/);
  const fileUrl = rep ? new URL(rep[1], destUrl).href : destUrl;
  res = await s.fetchDoc(fileUrl, { headers: { Referer: destUrl } });
  if (res.status !== 200) return { fileUrl, instant: null, fileHtml: '' };
  return { fileUrl, instant: null, fileHtml: res.body };
}

// ── Stage 3: instant CDN → direct URL ────────────────────────────────────────
function isDirectVideo(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return /workers\.dev$/.test(host) || /(^|\.)r2\.cloudflarestorage\.com$/.test(host) || /(^|\.)r2\.dev$/.test(host)
      || host === 'video-downloads.googleusercontent.com' || host.endsWith('.googleusercontent.com')
      || host.endsWith('.googlevideo.com');
  } catch { return false; }
}
async function resolveInstant(instantUrl) {
  // family (a): video-gen style — no query params; browser-header fetch 302s to
  // video-seed.dev/?url=<real>. The plain landing is a decoy without the param.
  // family (b): video-plex style — ?url=<hex> token; POST /api keys=<hex>.
  try {
    const u = new URL(instantUrl);
    if (u.searchParams.get('url')) {
      const token = u.searchParams.get('url');
      // r14 wave-2 (R14-10, confirmed: uhdmovies chain+dead gate): this gate
      // was DEAD CODE — `isDirectVideo(token) ? token : token` returned the
      // token on BOTH branches, so ANY http(s) `?url=` value the instant page
      // carries was adopted verbatim as the final playable URL with zero
      // policy (attacker-host adoption through the upstream-resolved chain;
      // the same adoption-time class run-13 closed on the moviesdrive sibling).
      // The intended gate is the family anchor the sibling fallback at the
      // bottom of this function already uses (`if (isDirectVideo(real))
      // return real`): only the measured family CDN hosts (workers.dev / R2 /
      // googleusercontent / googlevideo) ship; anything else fails the leg
      // honestly (null) and the chain moves on.
      if (/^https?:/i.test(token)) return isDirectVideo(token) ? token : null;
      // Task 390 (audit-cf-run1: nuvio-bare-fetch-tier uhdmovies): instant legs dial upstream-derived URLs — guarded.
      const apiRes = await guardedProbeFetch(`${u.origin}/api`, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', 'x-token': u.hostname, Referer: instantUrl },
        body: `keys=${encodeURIComponent(token)}`,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const data = await boundedFetchJson(apiRes).catch(() => null);
      if (data && data.url) return String(data.url).replace(/\\\//g, '/');
      // token page fallback: follow the browser flow for a ?url=http redirect
      const r = await guardedProbeFetch(instantUrl, { headers: { ...BROWSER_HEADERS, Referer: 'https://driveseed.org/' }, redirect: 'follow', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }); // Task 390: guarded
try { r.body?.cancel().catch(() => {}); } catch {} // Task 355 R14-15: body never needed — cancel instead of buffering
      const idx = r.url.indexOf('url=http');
      return idx >= 0 ? decodeURIComponent(r.url.slice(idx + 4)) : null;
    }
    const r = await guardedProbeFetch(instantUrl, { headers: { ...BROWSER_HEADERS, Referer: 'https://driveseed.org/' }, redirect: 'follow', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }); // Task 390: guarded
try { r.body?.cancel().catch(() => {}); } catch {} // Task 355 R14-15: body never needed — cancel instead of buffering
    const idx = r.url.indexOf('url=http');
    if (idx >= 0) {
      const real = decodeURIComponent(r.url.slice(idx + 4));
      if (isDirectVideo(real)) return real;
    }
    return null;
  } catch (e) {
    err(`instant resolve failed: ${e.message}`);
    return null;
  }
}

// ── Per-release orchestration ────────────────────────────────────────────────
async function resolveRelease(release, meta) {
  const t0 = Date.now();
  const dest = await resolveSidToDest(release.sidUrl);
  if (!dest) { log(`sid chain returned no destination (${Date.now() - t0}ms)`); return null; }
  const { fileUrl, fileHtml } = await resolveDestToFile(dest);
  const instM = fileHtml.match(/href="(https:\/\/cdn\.video-(?:gen|plex|leech|seed)[^/]*\.xyz\/[^"]+)"/)
    || fileHtml.match(/href="(https:\/\/cdn\.video-gen\.xyz\/[^"]+)"/);
  const instant = instM && instM[1];
  if (!instant) {
    // legacy page layout: direct links already on the file page
    const dv = (fileHtml.match(/https?:\/\/[^\s"'<>]*(?:workers\.dev|r2\.dev|googleusercontent\.com)[^\s"'<>]*/g) || [])[0];
    if (dv) return { url: dv, fileUrl };
    log(`no instant anchor on ${fileUrl.slice(0, 80)}`);
    return null;
  }
  const direct = await resolveInstant(instant);
  if (!direct) { log(`instant yielded no direct (${Date.now() - t0}ms)`); return null; }
  return { url: direct, fileUrl };
}

// ── Card metadata (keeps the old emoji format the wrapper expects) ───────────
function buildDropdownMetadata(meta, release, fileUrl) {
  const q = release.quality || 'Unknown';
  let qIcon = '🎬 ' + q;
  if (q === '2160p') qIcon = '✨ 4K';
  else if (q === '1080p') qIcon = '🖥️ 1080p';
  else if (q === '720p') qIcon = '🛰️ 720p';
  const size = release.size ? `📦 ${release.size}` : '📦 Size unknown';
  const audio = '🗣️ Multi-Audio';
  const line1 = `🎬 ${meta.title}${meta.year ? ` (${meta.year})` : ''}`;
  const line2 = `${qIcon} | ${size} | ${audio}`;
  const line3 = '🎞️ MKV | ⚡ Direct DriveSeed | 📥 WEB-DL';
  const label = release.label ? `\n📝 ${release.label.slice(0, 120)}` : '';
  return `${line1}\n${line2}\n${line3}${label}`;
}

// ── Result cache (merged-route re-polls must not burn fresh sid chains) ─────
const _resultCache = new Map(); // tmdbId -> { ts, streams }
const RESULT_TTL_MS = 10 * 60 * 1000;

// Task 146: search-stage memo. The wrapper (withRetryOnEmpty ×3 / 30s) re-runs
// the WHOLE getStreams on an empty attempt — including the search page, the
// post pages and release extraction — before it ever reaches the sid chains.
// Under Render's round storm the search+post stage alone eats 15-25s, so
// attempt 2 started with no chain window left → both attempts timed out →
// the error is UNCACHED (Task 70) → every refresh re-payed full price → the
// user's "uhdmovies not returning any single streams" (prod /debug/stream
// measured status=timeout @35s while the identical call solo lands 2 cards
// in 2.4s). Memoize the found posts + releases for 10min keyed by tmdbId so
// retry attempts skip straight to the chain stage — the only stage that can
// still deliver inside the remaining budget.
const _searchMemo = new Map(); // tmdbId -> { ts, releases }
const SEARCH_MEMO_TTL_MS = 10 * 60 * 1000;

async function collectReleases(tmdbId, meta) {
  const memo = _searchMemo.get(tmdbId);
  if (memo && Date.now() - memo.ts < SEARCH_MEMO_TTL_MS && memo.releases.length > 0) {
    log(`using memoized post(s)/release(s) (${memo.releases.length})`);
    return memo.releases;
  }
  const postPages = (await findMoviePages(meta)).slice(0, MAX_POSTS);
  if (!postPages.length) { log(`no result for ${meta.title}`); return []; }
  log(`found ${postPages.length} matching post(s)`);
  const postHtmls = await Promise.allSettled(postPages.map(async p => {
    const s = createSession();
    const res = await s.fetchDoc(p, { headers: { Referer: 'https://uhdmovies.my/' } });
    let html = res.status === 200 ? res.body : '';
    // Task 84g: under merged load the site serves degraded post pages
    // (0 release anchors). One in-place refetch absorbs it WITHOUT burning
    // a whole wrapper attempt (re-search + re-post under burst cost ~20s
    // and left the chains no window before the 35s source cap).
    if (!extractReleases(html).length) {
      await new Promise(r => setTimeout(r, 700));
      const res2 = await s.fetchDoc(p, { headers: { Referer: 'https://uhdmovies.my/' } });
      if (res2.status === 200 && extractReleases(res2.body).length) html = res2.body;
    }
    return html;
  }));
  let releases = [];
  for (const ph of postHtmls) {
    if (ph.status === 'fulfilled' && ph.value) {
      releases = releases.concat(extractReleases(ph.value));
    }
  }
  if (releases.length) {
    // Task 189: cap — read-side TTL only left distinct tmdbIds resident forever.
    if (_searchMemo.size >= 150) _searchMemo.delete(_searchMemo.keys().next().value);
    _searchMemo.set(tmdbId, { ts: Date.now(), releases });
  }
  return releases;
}

async function getStreams(tmdbId, type, season, episode, meta) {
  if (!tmdbId) return [];
  // ── Task 490: series lane ── same chain + card pipeline as movies; the
  // differences are the metadata leg (/tv), season-covering post match and
  // per-episode anchor extraction. Honest zeros: unknown season/episode or
  // no season-covering post.
  if (type === 'series') {
    if (!season || !episode) return [];
    const cacheKey = `${tmdbId}:s${season}e${episode}`;
    const cached = _resultCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < RESULT_TTL_MS) return cached.streams;
    const t0 = Date.now();
    try {
      log(`looking up series ${tmdbId} S${season}E${episode}`);
      meta = (meta && meta.title) ? meta : await fetchTvMetadata(tmdbId);
      if (!meta.title) { log('TMDB returned no title'); return []; }
      const releases = await collectSeriesReleases(tmdbId, meta, season, episode);
      if (!releases.length) { log('found 0 series release(s)'); return []; }
      log(`found ${releases.length} series release(s)`);
      // 4K first + REMUX-first (collectSeriesReleases already sorts) — resolve in parallel with a soft sweep
      const batch = releases.slice(0, MAX_RELEASES);
      const settled = await Promise.allSettled(batch.map(async (rel, i) => {
        if (i && Date.now() - t0 > SWEEP_SOFT_MS) return null; // soft sweep stop
        if (i) await new Promise(r => setTimeout(r, 150 * i));
        const deadline = new Promise(r => setTimeout(r, CHAIN_TIMEOUT_MS, null));
        const work = resolveRelease(rel, meta).catch(e => { err(`release resolve: ${e.message}`); return null; });
        return Promise.race([work, deadline]);
      }));
      const streams = [];
      const seenUrl = {};
      for (let i = 0; i < settled.length; i++) {
        const st = settled[i];
        const out = st.status === 'fulfilled' ? st.value : null;
        if (!out || !out.url || seenUrl[out.url]) continue;
        seenUrl[out.url] = true;
        const rel = batch[i];
        const title = buildSeriesMetadata(meta, rel, season, episode);
        streams.push({
          name: rel.quality,
          title,
          size: rel.size || title,
          description: title,
          url: out.url,
          quality: '',
          language: '',
          type: 'direct',
          headers: { 'User-Agent': UA },
          provider: PROVIDER_NAME,
        });
      }
      log(`returning ${streams.length} series stream(s) in ${Date.now() - t0}ms`);
      if (streams.length) {
        if (_resultCache.size >= 150) _resultCache.delete(_resultCache.keys().next().value);
        _resultCache.set(cacheKey, { ts: Date.now(), streams });
      }
      return streams;
    } catch (e) {
      err(`getStreams series error: ${e.message}`);
      return [];
    }
  }
  if (type !== 'movie') return [];
  const cached = _resultCache.get(tmdbId);
  if (cached && Date.now() - cached.ts < RESULT_TTL_MS) return cached.streams;
  const t0 = Date.now();
  try {
    log(`looking up movie ${tmdbId}`);
    // Task 84e: the wrapper already resolved title+year — prefer it. Under
    // merged load the provider-side TMDB call joined a 40-source burst that
    // 429'd the shared community keys and zeroed the source every round.
    meta = (meta && meta.title) ? meta : await fetchMetadata(tmdbId);
    if (!meta.title) { log('TMDB returned no title'); return []; }
    const releases = await collectReleases(tmdbId, meta);
    if (!releases.length) { log('found 0 release(s)'); return []; }
    log(`found ${releases.length} release(s)`);
    // 4K first (extractReleases already sorts) — resolve in parallel with a soft sweep
    const batch = releases.slice(0, MAX_RELEASES);
    // Task 84d: stagger launches 250ms — merged bursts trip site-side rate limits
    const settled = await Promise.allSettled(batch.map(async (rel, i) => {
      if (i && Date.now() - t0 > SWEEP_SOFT_MS) return null; // soft sweep stop
      if (i) await new Promise(r => setTimeout(r, 150 * i));
      const deadline = new Promise(r => setTimeout(r, CHAIN_TIMEOUT_MS, null));
      const work = resolveRelease(rel, meta).catch(e => { err(`release resolve: ${e.message}`); return null; });
      return Promise.race([work, deadline]);
    }));
    const streams = [];
    const seenUrl = {};
    for (let i = 0; i < settled.length; i++) {
      const st = settled[i];
      const out = st.status === 'fulfilled' ? st.value : null;
      if (!out || !out.url || seenUrl[out.url]) continue;
      seenUrl[out.url] = true;
      const rel = batch[i];
      const title = buildDropdownMetadata(meta, rel, out.fileUrl);
      streams.push({
        name: rel.quality,
        title,
        size: rel.size || title,
        description: title,
        url: out.url,
        quality: '',
        language: '',
        type: 'direct',
        headers: { 'User-Agent': UA },
        provider: PROVIDER_NAME,
      });
    }
    log(`returning ${streams.length} stream(s) in ${Date.now() - t0}ms`);
    if (streams.length) {
      // Task 189: cap — full stream arrays per tmdbId; bounded like the memo.
      if (_resultCache.size >= 150) _resultCache.delete(_resultCache.keys().next().value);
      _resultCache.set(tmdbId, { ts: Date.now(), streams });
    }
    return streams;
  } catch (e) {
    err(`getStreams error: ${e.message}`);
    return [];
  }
}

module.exports = { getStreams };
