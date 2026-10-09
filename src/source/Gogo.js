// src/source/Gogo.js
// gogoanime.by — WordPress (dramastream theme) anime aggregator.
//
// Task 223 RE (scripts/task223_gogo_*.mjs, all measured live): the
// "ajax-encrypted server lists" that blocked earlier waves never existed as
// an ajax surface — the site ships each episode's servers as player-type-link
// rows whose data-src URLs carry a base64-of-encrypted blob, and then
// DECRYPTS THEM SERVER-SIDE on its own player page. Three transparent hops:
//
//   1. Episode page  /{prefix}-episode-{n}-english-{subbed|dubbed}/
//      rows: <li class="player-type-link" data-src="https://gogoanime.by/
//            player/?source=embed&url=<enc>">{Mega|Streamwish|Doodstream|
//            Vidhide|SD|HD}</li>   (lineup rotates per episode — skip hosts
//            we can't extract)
//   2. {playerUrl} → server-rendered page with the REAL embed iframe:
//      a. megavid.buzz/mal/{malId}/{ep}/{audio}  ("Embed Only" host — 403
//         "Embed Only" unless Sec-Fetch-Dest: iframe; page payload JSON has
//         sourceUrl:"/mal/…/source" → JSON {source, tracks, provider})
//         source = cdnx.aniwatchtv.site master (#EXTM3U + RESOLUTION — real
//         height parseable; segments 200; NO referer gate on master/segments)
//         tracks = multi-language VTTs on hls.dramahot.top — 403 headerless,
//         200 with their own origin as Referer → /subfix wrap (self-origin)
//         provider = upstream server label (zuna/yuki/…) surfaced in metadata
//      b. megaplay.su/embed.php?sid={b64} → JWPlayer setup({file:
//         megaplay.su/uploads/hls/{sid}/index.m3u8}) — media playlist (no
//         RESOLUTION → quality 'HD' from the site's own label), no subs,
//         no referer gate
//   3. Only the Mega family iframes are integrable this wave; Streamwish /
//      Doodstream / Vidhide rows are skipped (no extractors; DoodStream exists
//      but gogo's dood rows are download-hosts, not HLS).
//
// Title → series: WordPress search `/?s={name}` returns `series/{slug}`
// links; the episode URL prefix is DERIVED from the series page's own episode
// links (majority vote — sidebar "recent episodes" rows carry other shows),
// never assumed equal to the series slug (measured: series
// `sousou-no-frieren-online` → episode prefix `sousou-no-frieren`).
// Dub: same prefix with `-english-dubbed/`; rows resolve identically.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const BASE = 'https://gogoanime.by';
const TIMEOUT_MS = 20000;
// megavid.buzz rejects any request that doesn't look like an iframe load
// (measured: 403 "Embed Only" with referer/origin alone; 200 with the
// Sec-Fetch iframe context). got-scraping doesn't send Sec-Fetch by default.
const IFRAME_CONTEXT = {
  'Sec-Fetch-Dest': 'iframe',
  'Sec-Fetch-Site': 'cross-site',
  'Sec-Fetch-Mode': 'navigate',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

const decodeEntities = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&#0?38;/g, '&');

async function fetchText(url, headers) {
  const { gotScraping } = await import('got-scraping');
  try {
    const r = await gotScraping({
      url,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': UA, ...(headers || {}) },
      throwHttpErrors: false,
      timeout: { request: TIMEOUT_MS },
    });
    if (r.statusCode !== 200) {
      console.log(`[gogoanime] fetch ${r.statusCode} ${String(url).slice(0, 90)}`);
      return null;
    }
    return String(r.body || '');
  } catch (e) {
    console.log(`[gogoanime] fetch ERR ${e?.code || e?.message} ${String(url).slice(0, 90)}`);
    return null;
  }
}

// ── title → series slug (24h hit / 10min miss cache, CineLite precedent) ────
const SLUG_CACHE_TTL_HIT = 24 * 60 * 60 * 1000;
const SLUG_CACHE_TTL_MISS = 10 * 60 * 1000;
const slugCache = new Map(); // `${name}|${season}` → { hit, slug, prefix, ts }

const normalize = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

// gogo marks sequels in slugs as `2nd-season`, `3rd-season`, `s2`, `-ii/iii…`.
// Best-effort ordinal preference for season>1 searches; containment on the
// base name decides otherwise. Fail honest when nothing contains the name.
const SEASON_MARKERS = {
  2: ['2nd-season', 'season-2', 's2', '-ii'],
  3: ['3rd-season', 'season-3', 's3', '-iii'],
  4: ['4th-season', 'season-4', 's4', '-iv'],
  5: ['5th-season', 'season-5', 's5', '-v'],
};

async function resolveSeries(name, season) {
  const baseName = String(name || '').replace(/\s*\((?:\d{4}|Anime|TV).*\)\s*$/i, '').trim();
  const seasonNum = Number(season) > 1 ? Number(season) : 1;
  const cacheKey = `${baseName}|${seasonNum}`;
  const cached = slugCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < (cached.hit ? SLUG_CACHE_TTL_HIT : SLUG_CACHE_TTL_MISS)) {
    return cached.hit ? { slug: cached.slug, prefix: cached.prefix } : null;
  }

  const result = await resolveSeriesUncached(baseName, seasonNum);
  if (result) slugCache.set(cacheKey, { hit: true, slug: result.slug, prefix: result.prefix, ts: Date.now() });
  else slugCache.set(cacheKey, { hit: false, ts: Date.now() });
  return result;
}

async function resolveSeriesUncached(baseName, seasonNum) {
  const norm = normalize(baseName);
  if (!norm) return null;
  const html = await fetchText(`${BASE}/?s=${encodeURIComponent(baseName)}`, { Referer: `${BASE}/` });
  if (!html) return null;
  const slugs = [...new Set([...html.matchAll(/href=["']https?:\/\/gogoanime\.by\/(?:series|category)\/([a-z0-9-]+)\/["']/g)].map((m) => m[1]))];
  if (!slugs.length) return null;

  // containment match (slug ↔ name either direction), then season preference
  let candidates = slugs.filter((s) => {
    const ns = normalize(s);
    return ns.includes(norm) || norm.includes(ns);
  });
  if (!candidates.length) return null;
  if (seasonNum > 1) {
    const markers = SEASON_MARKERS[seasonNum] || [`season-${seasonNum}`, `${seasonNum}nd`, `${seasonNum}rd`, `${seasonNum}th`];
    const seasonHits = candidates.filter((s) => markers.some((m) => normalize(s).includes(normalize(m))));
    if (seasonHits.length) candidates = seasonHits;
  }
  const slug = candidates[0];

  // Episode prefix: majority vote over the series page's OWN episode links —
  // the episode prefix ≠ series slug (measured) and sidebar rows carry other
  // shows' episodes (measured), so the most-frequent prefix is the authority.
  const seriesHtml = await fetchText(`${BASE}/series/${slug}/`, { Referer: `${BASE}/` }) ||
    await fetchText(`${BASE}/category/${slug}/`, { Referer: `${BASE}/` });
  if (!seriesHtml) return null;
  const votes = new Map();
  for (const m of seriesHtml.matchAll(/(?:series|category)\/([a-z0-9-]+)\/|\/([a-z0-9-]+)-episode-\d+-english-(?:subbed|dubbed)\//g)) {
    const epPrefix = m[2];
    if (!epPrefix) continue;
    votes.set(epPrefix, (votes.get(epPrefix) || 0) + 1);
  }
  if (!votes.size) return null;
  const prefix = [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return { slug, prefix };
}

// ── episode → Mega-family chain ──────────────────────────────────────────────
// Returns { kind, master, height, tracks, provider } or null (honest).
async function resolveMegaRow(episodeUrl) {
  const epHtml = await fetchText(episodeUrl, { Referer: `${BASE}/` });
  if (!epHtml || !epHtml.includes('player-type-link')) {
    console.log(`[gogoanime] ep page ${epHtml ? 'no player rows' : 'fetch failed'}: ${episodeUrl}`);
    return null;
  }
  const rows = [...epHtml.matchAll(/<li[^>]*player-type-link[^>]*data-src="([^"]+)"[^>]*>\s*([^<]+?)\s*</g)]
    .map((m) => [m[2].trim(), decodeEntities(m[1])])
    .filter(([, src]) => /source=embed/.test(src) && /^https?:\/\//.test(src));
  console.log(`[gogoanime] ${episodeUrl.split('.by/')[1]} rows: ${rows.map(([l]) => l).join(',') || '(none)'}`);
  // The lineup rotates (measured: Mega/Streamwish/Doodstream/Vidhide/SD/HD) —
  // resolve embed-source rows until one lands on the Mega family. Prefer rows
  // already labeled mega. Cap: 3 player-page fetches per audio leg.
  const ordered = [...rows.filter(([l]) => /mega/i.test(l)), ...rows.filter(([l]) => !/mega/i.test(l))].slice(0, 3);
  for (const [label, playerUrl] of ordered) {
    const playerHtml = await fetchText(playerUrl, { Referer: episodeUrl });
    if (!playerHtml) continue;
    const iframe = playerHtml.match(/<iframe[^>]+class="player-iframe"[^>]+src="([^"]+)"/)?.[1]
      || playerHtml.match(/<iframe[^>]+src="([^"]+)"[^>]+class="player-iframe"/)?.[1]
      || playerHtml.match(/<iframe[^>]+src="([^"]+)"/)?.[1];
    if (!iframe) continue;
    console.log(`[gogoanime] row "${label}" iframe ${iframe.slice(0, 80)}`);

    // (a) megavid.buzz — real height, multi-language subs, provider label
    const mv = iframe.match(/^https?:\/\/megavid\.buzz(\/mal\/[^?#]+)/);
    if (mv) {
      const page = await fetchText(`https://megavid.buzz${mv[1]}`, { ...IFRAME_CONTEXT, Referer: playerUrl });
      if (!page) continue;
      const sourceUrl = page.match(/"sourceUrl":"([^"]+)"/)?.[1];
      if (!sourceUrl) {
        console.log(`[gogoanime] megavid page ${page.length}b no sourceUrl — payload=${page.includes('player-payload')} blocked=${page.includes('blocked-screen')} head=${page.replace(/\s+/g, ' ').slice(0, 110)}`);
        continue;
      }
      const src = await fetchText(new URL(sourceUrl, 'https://megavid.buzz').href, {
        Referer: `https://megavid.buzz${mv[1]}`,
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json,text/plain,*/*',
      });
      if (!src) continue;
      let j = null;
      try { j = JSON.parse(src); } catch { console.log(`[gogoanime] source non-JSON: ${src.slice(0, 90)}`); continue; }
      const master = j?.source || j?.sources?.file;
      // The megavid master has NO .m3u8 extension (cdnx.aniwatchtv.site/uwu/<blob>
      // serves the manifest regardless of extension) — accept any http URL here;
      // the content validation below decides HLS or not.
      if (!master || !/^https?:\/\//i.test(master)) { console.log(`[gogoanime] source json no master (keys: ${Object.keys(j || {}).join(',')})`); continue; }
      // Ship-time validation + real height from the master manifest.
      const masterBody = await fetchText(master, { Referer: 'https://megavid.buzz/' });
      if (!masterBody || !masterBody.includes('#EXTM3U')) continue;
      const height = Number(masterBody.match(/RESOLUTION=\d+x(\d+)/)?.[1]) || 1080;
      return { kind: 'megavid', master, height, tracks: Array.isArray(j.tracks) ? j.tracks : [], provider: j.provider || null };
    }

    // (b) megaplay.su embed — direct JWPlayer media playlist (no height, no subs)
    if (/^https?:\/\/megaplay\.su\/embed\.php\?sid=/.test(iframe)) {
      const embedHtml = await fetchText(iframe, { Referer: playerUrl });
      if (!embedHtml) continue;
      const file = embedHtml.match(/file:\s*["']([^"']+\.m3u8[^"']*)["']/)?.[1];
      if (!file) continue;
      const body = await fetchText(file, {});
      if (!body || !body.includes('#EXTM3U')) continue;
      return { kind: 'mpsu', master: file, height: null, tracks: [], provider: null, siteLabel: label };
    }
  }
  return null;
}

export class Gogo extends Source {
  constructor(fetcher) {
    super();
    this.id = 'gogoanime';
    this.label = 'GogoAnime';
    this.contentTypes = ['series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ja];
    this.baseUrl = BASE;
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000;
    // NuvioExtractor routing (self-registers NUVIO_ROUTED_SOURCE_IDS):
    // - megavid leg: extension-less master + Referer → nuvioForceHls →
    //   /proxy?forceHls=1 (content check + tree rewrite, AniChan class)
    // - megaplay.su leg: .m3u8 + no Referer → NuvioExtractor's direct-URL
    //   branch ships it as Format.hls (gate-free master, measured)
    this.usesNuvioExtractor = true;
    this.tags = ['Anime', 'Sub+Dub', 'HLS', '1080p', 'Subtitles', 'Multi-Audio'];
    this.animeOnly = true;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    // Anime only — gogoanime.by is an anime aggregator.
    let meta = null;
    try {
      const url = `https://api.themoviedb.org/3/tv/${tmdbId.id}?api_key=${TMDB_PRIMARY}&language=en-US`;
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (r.ok) meta = await r.json();
    } catch { /* best effort */ }
    const isAnime = Boolean(meta) && meta.original_language === 'ja' &&
      (meta.genres || []).some((g) => g.id === 16);
    if (!isAnime) {
      console.log(`[gogoanime] tmdb ${tmdbId.id} not anime — honest zero`);
      return [];
    }

    const season = tmdbId.season || 1;
    const episode = tmdbId.episode || 1;
    const [name] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = `${name} ${TmdbId.formatSeasonAndEpisode(tmdbId)}`;

    const series = await resolveSeries(name, season);
    if (!series) {
      console.log(`[gogoanime] no series match for "${name}" S${season} — honest zero`);
      return [];
    }

    const hostUrl = ctx?.hostUrl ? new URL(ctx.hostUrl) : null;
    const results = [];

    for (const audio of ['sub', 'dub']) {
      const episodeUrl = `${BASE}/${series.prefix}-episode-${episode}-english-${audio === 'dub' ? 'dubbed' : 'subbed'}/`;
      let chain = null;
      try { chain = await resolveMegaRow(episodeUrl); } catch { chain = null; }
      if (!chain) continue;
      const langTag = audio === 'dub' ? ' [DUB]' : ' [SUB]';

      // Subtitle tracks (megavid leg only): VTTs 403 headerless — 200 with
      // the sub's OWN origin as Referer (measured), so pre-wrap through
      // /subfix (server-side fetch + Task 143 spam-strip).
      const subs = (chain.tracks || [])
        .filter((t) => (t.kind || 'captions') !== 'thumbnails' && (t.file || t.url))
        .map((t, i) => {
          const raw = t.file || t.url;
          let url = raw;
          if (hostUrl) {
            const sf = new URL('/subfix', hostUrl);
            sf.searchParams.set('url', raw);
            sf.searchParams.set('referer', new URL(raw).origin + '/');
            url = sf.href;
          }
          return { id: `gogo-${audio}-${i}`, url, lang: t.label || t.lang || 'English' };
        });

      const providerTag = chain.provider ? ` · ${chain.provider}` : '';
      const quality = chain.height ? `${chain.height}p` : 'HD';
      results.push({
        url: chain.master,
        quality,
        title: `[GogoAnime ${chain.kind}] HLS${langTag}${providerTag}${subs.length ? ` · ${subs.length} subs` : ''}`,
        name: 'GogoAnime - megavid',
        // megavid leg: the master path has no .m3u8 extension, so the card
        // carries its real (measured-passing) Referer — buildStreamResults
        // then marks the ambiguous URL nuvioForceHls and NuvioExtractor routes
        // it through /proxy?forceHls=1 where the content check + tree rewrite
        // happen. megaplay.su leg: .m3u8 URL, gate-free → ships direct.
        headers: chain.kind === 'megavid' ? { Referer: 'https://megavid.buzz/' } : {},
        ...(subs.length ? { subtitles: subs } : {}),
        _serverName: `GogoAnime megavid${langTag}`,
        _lang: audio,
      });
    }

    if (!results.length) {
      console.log(`[gogoanime] ${title} → 0 (no live Mega rows)`);
      return [];
    }

    const built = buildStreamResults({
      streams: results,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: [CountryCode.multi, CountryCode.ja],
      ctx,
    });

    for (const r of built) {
      const m = results.find((s) => s.url === r.url.href);
      if (!m) continue;
      if (m._serverName) r.meta.serverName = m._serverName;
      if (m._lang === 'dub') r.meta.countryCodes = [CountryCode.multi, CountryCode.en];
    }

    console.log(`[gogoanime] ${title} → ${built.length} card(s) (${series.slug} · prefix ${series.prefix})`);
    return built;
  }
}
