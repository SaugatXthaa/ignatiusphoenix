// src/source/CineLite.js
import { boundedFetchJson } from '../utils/bounded-read.cjs'; // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
// Task 394 (audit-cf-run1 same-class residue — got-tier tail): every rung
// here dialed bare. Entry name+DNS policy before the socket, final-hop check
// on each adopted response (targets are operator-fixed hosts — the assert
// makes the policy explicit and refuses DNS-rebinding-class answers; a
// refusal lands in each rung's existing failure path — null / honest zero).
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';
// cinelite.xyz (migrated to cinelite.wtf) — anime via the embed player's
// ungated delivery chain (Task 222 retry, all measured live from this egress).
//
// ─── Why the CORE api is not integrable (retry evidence, scripts/task222_*) ──
//   - api.cinelite.xyz: DNS-dead (ENOTFOUND); the /api/* paths on the main
//     domain serve the SPA shell (5929b HTML for every path, no JSON).
//   - Even when the API was reachable (Task 221: TURNSTILE_REQUIRED on
//     /sources + /servers), the bundle RE shows the full gate flow: the client
//     mints a Turnstile token → POST <base>/api/turnstile/verify {token} →
//     {success, clearance} → every call carries `x-cinelite-clearance` (or a
//     raw `cf-turnstile-response`), re-minting on 403 TURNSTILE_REQUIRED /
//     TURNSTILE_INVALID. Captcha-class — not integrable server-side.
//   - Movies/TV cascade (ZF → bT) goes through the SAME gated API:
//     `${base}/provider/{server}?id={tmdbId}` → not reachable.
//
// ─── What IS integrable: the anime chain of embed.cinelite.wtf ──────────────
// The embed player bundle (assets/index-KiuHkZyT.js) cascades anime servers
// `megaplay-{sub|dub}` → `vidnest-{sub|dub}` → `recloud-{sub|dub}` (XF), and
// the two primary paths are ungated and directly reachable:
//
//   VIDNEST (bundle lp()):
//     GET https://new.vidnest.fun/hianime/anime/{anilistId}/{ep}/{sub|dub}
//       headers: Referer: https://vidnest.fun/
//     → {"encrypted":true,"data":"<custom-alphabet base64>"} — the site's own
//       decoder (zF) is base64 over the alphabet sE =
//
// ─── Task 223: the vidnest API is IP-selective — the edge is NOT ────────────
//   Measured from prod's egress (scripts/task223_prod_diag*.mjs):
//   - new.vidnest.fun root → 403 @0.7s; API paths → silent tarpit (25s+).
//     Same on vidnest.fun / www. (the only hosts DNS has — no other
//     subdomain resolves). The API host CF-gates datacenter IPs.
//   - The CDN edge megap.shiora.top is referer-gated ONLY: master 200 with
//     `Referer: https://megaplay.buzz/` from prod's IP @0.5s, 403 without.
//   - The SAME content hashes: megaplay.buzz's own API (prod-reachable,
//     root 200) returns via getSourcesNew a master on
//     `fetch.nexabloom.top/anime/{h1}/{h2}/master.m3u8` where {h1}/{h2} are
//     byte-identical to the vidnest master's path — megap.shiora.top/{h1}/{h2}
//     is a mirror edge of that exact file (verified 6/6: One Piece ep1-3
//     sub+dub, Frieren ep1 sub+dub, scripts/task223_derivation_verify.mjs).
//   → Discovery fallback when the vidnest API is gated: megaplay page
//     data-id → getSourcesNew (AES key/iv already RE'd in megaplay_decrypt)
//     → derive megap.shiora.top master from the nexabloom path → ship-time
//     validate. Subtitle tracks ride the plaintext `tracks` array of the
//     same response (broforgotsave.online VTTs, same Referer gate).
//
//   MEGAPLAY (bundle op()):
//     megaplay.buzz/stream/ani/{anilistId}/{ep}/{sub|dub} → data-id →
//     getSourcesNew — EXACTLY the family our Megaplay extractor already
//     expands server-side (AniDoor/StreamXTV/nikastream precedent).
//     (The vidnest decoder zF's alphabet sE, for reference:
//      "RB0fpH8ZEyVLkv7c2i6MAJ5u3IKFDxlS1NTsnGaqmXYdUrtzjwObCgQP94hoeW+/="
//      → JSON {sources:[{file: master.m3u8}], tracks:[{file, label, kind}]})
//
// ─── Referer gate (measured, same class as the Task 143 megaplay CDN) ───────
//   - master.m3u8 on megap.shiora.top: 403 CF-challenge without Referer (also
//     via CineLite's own open proxy — the proxy itself is challenged upstream),
//     200 #EXTM3U with `Referer: https://megaplay.buzz/` — datacenter IPs pass.
//   - VTT subtitles on *.broforgotsave.online: same gate, WEBVTT with the
//     same Referer.
//   → Cards route through /proxy with the Referer riding every rewritten
//     child URL (cross-platform contract — iOS players never send
//     behaviorHints.proxyHeaders); subtitles pre-wrap through /subfix with the
//     Referer (+ free ad-spam sanitation, Task 143 sanitizer).
//
// ─── Live verification (2026-10-09, scripts/task222_op_test.mjs et al) ──────
//   One Piece S1E1 sub+dub → 1440x1080 masters (200); Frieren S1E1 sub+dub →
//   1920x1080; 9-language VTT tracks (Arabic, English, French, German,
//   Italian, Portuguese ×2, Russian, Spanish ×2); megaplay stream pages
//   return data-id for both audio categories.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { decryptMegaplayEnc } from '../nuvio/megaplay_decrypt.cjs';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const VIDNEST_API = 'https://new.vidnest.fun/hianime/anime';
const MEGAPLAY_STREAM = 'https://megaplay.buzz/stream/ani';
const MEGAPLAY_SOURCES = 'https://megaplay.buzz/stream/getSourcesNew';
// The Referer that unlocks the whole CDN family (master + subs) — measured.
const CDN_REFERER = 'https://megaplay.buzz/';
// Megaplay's own page expects its upstream site's Referer (same inference the
// Megaplay extractor uses for /stream/ani/ pages).
const MEGAPLAY_PAGE_REFERER = 'https://anidoor.me/';
// The vidnest edge mirror — derived from megaplay's nexabloom path (Task 223).
const VIDNEST_EDGE = 'https://megap.shiora.top';
const TIMEOUT_MS = 20000;

// vidnest's custom base64 alphabet (bundle sE) — last char is '=' padding.
const VIDNEST_ALPHABET = 'RB0fpH8ZEyVLkv7c2i6MAJ5u3IKFDxlS1NTsnGaqmXYdUrtzjwObCgQP94hoeW+/=';

function decodeVidnestPayload(str) {
  try {
    const table = new Uint8Array(256);
    for (let i = 0; i < VIDNEST_ALPHABET.length; i++) table[VIDNEST_ALPHABET.charCodeAt(i)] = i;
    const len = str.length;
    const bytes = new Uint8Array(len);
    let n = 0;
    for (let a = 0; a < len; a += 4) {
      const l = a < len ? table[str.charCodeAt(a)] : 64;
      const u = a + 1 < len ? table[str.charCodeAt(a + 1)] : 64;
      const d = a + 2 < len ? table[str.charCodeAt(a + 2)] : 64;
      const h = a + 3 < len ? table[str.charCodeAt(a + 3)] : 64;
      bytes[n++] = l << 2 | u >> 4;
      if (d !== 64) bytes[n++] = (u & 15) << 4 | d >> 2;
      if (h !== 64) bytes[n++] = (d & 3) << 6 | h;
    }
    return JSON.parse(Buffer.from(bytes.subarray(0, n)).toString('utf-8'));
  } catch {
    return null;
  }
}

async function vidnestGet(path, tries = 2) {
  const { gotScraping } = await import('got-scraping');
  for (let i = 0; i < tries; i++) {
    try {
      assertPublicProbeEntry(`${VIDNEST_API}${path}`); // Task 394: policy before the socket
      const r = await gotScraping({
        url: `${VIDNEST_API}${path}`,
        headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
        headers: { 'User-Agent': UA, Accept: 'application/json, text/javascript, */*; q=0.01', Referer: 'https://vidnest.fun/' },
        throwHttpErrors: false,
        timeout: { request: TIMEOUT_MS },
      });
      assertPublicFinalHopUrl(r && r.url); // Task 394: the adopted hop must also be public
      if (r.statusCode === 200 && String(r.body).includes('"data"')) {
        const j = JSON.parse(String(r.body));
        const decoded = j.encrypted ? decodeVidnestPayload(j.data || '') : j.data;
        if (decoded && Array.isArray(decoded.sources) && decoded.sources.length > 0) return decoded;
      }
    } catch { /* retry */ }
    if (i < tries - 1) await new Promise((res) => setTimeout(res, 1200 + i * 800));
  }
  return null;
}

// ── Task 223: megaplay-API discovery of the vidnest edge ────────────────────
// megaplay.buzz is reachable from every egress class we serve (its own
// extractor ships from prod). getSourcesNew → { tracks, enc } where enc
// decrypts to { file } on the nexabloom canonical host; swapping the host
// prefix for the vidnest edge yields the same bytes (measured 6/6).
// Returns { master, tracks } or null. pageCache dedupes the per-audio page
// fetch with the page-card section below (same handleInternal call).
async function megaplayEdgeFor(alId, episode, audio, pageCache) {
  const { gotScraping } = await import('got-scraping');
  try {
    if (!pageCache.has(audio)) {
      pageCache.set(audio, await fetchText(`${MEGAPLAY_STREAM}/${alId}/${episode}/${audio}`, MEGAPLAY_PAGE_REFERER));
    }
    const dataId = (pageCache.get(audio) || '').match(/data-id=["'](\d+)["']/)?.[1];
    if (!dataId) return null;
    assertPublicProbeEntry(`${MEGAPLAY_SOURCES}?id=${dataId}`); // Task 394: policy before the socket
    const r = await gotScraping({
      url: `${MEGAPLAY_SOURCES}?id=${dataId}`,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: {
        'User-Agent': UA,
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `${MEGAPLAY_STREAM}/${alId}/${episode}/${audio}`,
        Accept: 'application/json,text/plain,*/*',
      },
      throwHttpErrors: false,
      timeout: { request: TIMEOUT_MS },
    });
    assertPublicFinalHopUrl(r && r.url); // Task 394: the adopted hop must also be public
    if (r.statusCode !== 200) return null;
    const j = JSON.parse(String(r.body));
    const file = (j.enc ? decryptMegaplayEnc(j.enc)?.file : null) || j?.sources?.file || null;
    if (!file) return null;
    // Derive the vidnest edge ONLY from the canonical nexabloom path — a
    // foreign host would just duplicate the Megaplay extractor's play-time
    // expansion of the page card, so we skip it (honest).
    const m = file.match(/^https?:\/\/[^/]+\/anime\/([0-9a-f]{32})\/([0-9a-f]{32})\/(.+)$/i);
    if (!m) return null;
    return { master: `${VIDNEST_EDGE}/${m[1]}/${m[2]}/${m[3]}`, tracks: Array.isArray(j.tracks) ? j.tracks : [] };
  } catch {
    return null;
  }
}

async function fetchText(url, referer) {
  const { gotScraping } = await import('got-scraping');
  try {
    assertPublicProbeEntry(url); // Task 394: policy before the socket
    const r = await gotScraping({
      url,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
      throwHttpErrors: false,
      timeout: { request: TIMEOUT_MS },
    });
    assertPublicFinalHopUrl(r && r.url); // Task 394: the adopted hop must also be public
    if (r.statusCode !== 200) return null;
    return String(r.body || '');
  } catch {
    return null;
  }
}

// ─── TMDB → AniList bridge (same shape/cache as AnimeLover & NikaStream) ────
const ANILIST_CACHE_TTL_HIT = 24 * 60 * 60 * 1000;
const ANILIST_CACHE_TTL_MISS = 10 * 60 * 1000;
const anilistCache = new Map(); // `${name}|${season}` → { hit, id, ts }
// r19 audit fix: TTL-on-read but never evicted — cap on set (Task-189 doctrine).
const anilistCache_MAX = 400;

async function resolveAniListId(name, season) {
  const { gotScraping } = await import('got-scraping');
  const query = `
    query ($search: String) {
      Page(perPage: 8) {
        media(search: $search, type: ANIME, format_in: [TV, TV_SHORT, ONA, OVA]) {
          id format episodes title { romaji english native }
        }
      }
    }`;
  const candidates = [];
  const baseName = String(name || '').replace(/\s*\((?:\d{4}|Anime|TV).*\)\s*$/i, '').trim();
  if (Number(season) > 1) candidates.push(`${baseName} Season ${season}`, `${baseName} Season ${String(season).padStart(2, '0')}`, baseName);
  else candidates.push(baseName);
  const cacheKey = `${baseName}|${season || 1}`;
  const cached = anilistCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < (cached.hit ? ANILIST_CACHE_TTL_HIT : ANILIST_CACHE_TTL_MISS)) {
    return cached.hit ? { id: cached.id } : null;
  }
  for (const search of candidates) {
    try {
      const r = await gotScraping({
        url: 'https://graphql.anilist.co',
        method: 'POST',
        json: { query, variables: { search } },
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        throwHttpErrors: false,
        timeout: { request: 15000 },
      });
      if (r.statusCode !== 200) continue;
      const media = JSON.parse(String(r.body))?.data?.Page?.media || [];
      // Task 621 audit (run-16, M7): the pick took the first TV-format entry
      // blindly — a sequel search ("X Season 2") that AniList answered with the
      // long-runner entry first then received TMDB per-season episode numbers
      // as AniList absolute numbers (the off-by-season wrong-episode class).
      // Score instead: a title matching the SEARCH STRING wins (the
      // season-shaped search then selects the season-shaped entry), then TV
      // format, then AniList's own relevance order.
      const searchNorm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const want = searchNorm(search);
      let picked = null, pickedScore = -1;
      for (const m of media) {
        if (!m?.id) continue;
        const titles = [m.title?.romaji, m.title?.english, m.title?.native].filter(Boolean).map(searchNorm);
        const titleScore = titles.includes(want) ? 2 : (want && titles.some((t) => t && (t.startsWith(want) || want.startsWith(t))) ? 1 : 0);
        const score = titleScore * 2 + (m.format === 'TV' ? 1 : 0);
        if (score > pickedScore) { pickedScore = score; picked = m; }
      }
      const hit = picked || media.find((m) => m.format === 'TV') || media[0];
      if (hit?.id) {
        while (anilistCache.size >= anilistCache_MAX) anilistCache.delete(anilistCache.keys().next().value);
      anilistCache.set(cacheKey, { hit: true, id: hit.id, ts: Date.now() });
        return { id: hit.id };
      }
    } catch { /* next candidate */ }
  }
  while (anilistCache.size >= anilistCache_MAX) anilistCache.delete(anilistCache.keys().next().value);
      anilistCache.set(cacheKey, { hit: false, ts: Date.now() });
  return null;
}

export class CineLite extends Source {
  constructor(fetcher) {
    super();
    this.id = 'cinelite';
    this.label = 'CineLite';
    this.contentTypes = ['series']; // anime episodes via the embed chain
    this.countryCodes = [CountryCode.multi, CountryCode.ja];
    this.baseUrl = 'https://cinelite.wtf';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000;
    // Direct-HLS cards route through NuvioExtractor (→ /proxy with Referer);
    // megaplay.buzz PAGE urls fall through NuvioExtractor's embed-page guard
    // (EMBED_PAGE_HOST_PATTERN) to the dedicated Megaplay extractor.
    this.usesNuvioExtractor = true;
    this.tags = ['Anime', 'Sub+Dub', 'HLS', '1080p', 'Subtitles', 'Multi-Audio'];
    this.animeOnly = true;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    // Anime only — the chain is an anime aggregator; skip non-JA animation.
    let meta = null;
    try {
      const url = `https://api.themoviedb.org/3/tv/${tmdbId.id}?api_key=${TMDB_PRIMARY}&language=en-US`;
      assertPublicProbeEntry(url); // Task 394: policy before the socket
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
      assertPublicFinalHopUrl(r && r.url); // Task 394: the adopted hop must also be public
      if (r.ok) meta = await boundedFetchJson(r)
    } catch { /* best effort */ }
    const isAnime = Boolean(meta) && meta.original_language === 'ja' &&
      (meta.genres || []).some((g) => g.id === 16);
    if (!isAnime) {
      console.log(`[cinelite] tmdb ${tmdbId.id} not anime — honest zero`);
      return [];
    }

    const season = tmdbId.season || 1;
    // Task 621 audit (run-16, M7): `tmdbId.episode || 1` silently shipped E1's
    // bytes when the request carried no episode id — the wrong-content class.
    // A series request without an episode number is honest-zero.
    const episode = tmdbId.episode;
    if (!episode || episode < 1) {
      console.log(`[cinelite] series request without an episode number — honest zero`);
      return [];
    }
    const [name] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = `${name} ${TmdbId.formatSeasonAndEpisode(tmdbId)}`;

    const al = await resolveAniListId(name, season);
    if (!al) {
      console.log(`[cinelite] no AniList match for "${name}" — honest zero`);
      return [];
    }

    const hostUrl = ctx?.hostUrl ? new URL(ctx.hostUrl) : null;
    const results = [];
    const mpPageCache = new Map(); // audio → megaplay page html (shared by both legs)

    // ── Server 1: vidnest (direct HLS + multi-language subs) ────────────────
    for (const audio of ['sub', 'dub']) {
      let data = await vidnestGet(`/${al.id}/${episode}/${audio}`);
      let tracks = data?.tracks || [];
      let master = data?.sources?.[0]?.file || data?.sources?.[0]?.url || null;
      if (!master) {
        // Datacenter-egress class: the vidnest API is IP-gated, but its edge
        // is open. Derive the same master through megaplay's API (Task 223).
        const fb = await megaplayEdgeFor(al.id, episode, audio, mpPageCache);
        if (fb) {
          master = fb.master;
          tracks = fb.tracks;
          console.log(`[cinelite] vidnest ${audio} via megaplay-edge derivation`);
        }
      }
      if (!master || !/\.m3u8/i.test(master)) continue;

      // Ship-time validation + REAL height from the master (Animo precedent):
      // the same request proves the Referer gate is open right now.
      const masterBody = await fetchText(master, CDN_REFERER);
      if (!masterBody || !masterBody.includes('#EXTM3U')) {
        console.log(`[cinelite] vidnest ${audio} master failed validation — dropped`);
        continue;
      }
      const res = masterBody.match(/RESOLUTION=(\d+)x(\d+)/);
      const height = res ? Number(res[2]) : 1080;

      // Subtitle tracks — pre-wrapped through /subfix with the CDN Referer
      // (server-side fetch: devices never send the header; bonus spam-strip).
      const subs = tracks
        .filter((t) => (t.kind || 'subtitles') !== 'thumbnails' && (t.file || t.url))
        .map((t, i) => {
          const raw = t.file || t.url;
          let url = raw;
          if (hostUrl) {
            const sf = new URL('/subfix', hostUrl);
            sf.searchParams.set('url', raw);
            sf.searchParams.set('referer', CDN_REFERER);
            url = sf.href;
          }
          return { id: `cl-${audio}-${i}`, url, lang: t.label || t.lang || 'English' };
        });

      const langTag = audio === 'dub' ? ' [DUB]' : ' [SUB]';
      results.push({
        url: master,
        quality: `${height}p`,
        title: `[CineLite vidnest] HLS${langTag}${subs.length ? ` · ${subs.length} subs` : ''}`,
        name: 'CineLite - vidnest',
        headers: { Referer: CDN_REFERER },
        ...(subs.length ? { subtitles: subs } : {}),
        _serverName: `CineLite vidnest${langTag}`,
        _lang: audio,
      });
    }

    // ── Server 2: megaplay (Megaplay extractor expands at play time) ────────
    for (const audio of ['sub', 'dub']) {
      const pageUrl = `${MEGAPLAY_STREAM}/${al.id}/${episode}/${audio}`;
      const html = mpPageCache.has(audio) ? mpPageCache.get(audio) : await fetchText(pageUrl, MEGAPLAY_PAGE_REFERER);
      // Honest gate: the page must expose the player data-id right now —
      // the extractor re-validates the whole tree at expansion (Task 143).
      if (!html || !/data-id=["']\d+["']/i.test(html)) continue;
      const langTag = audio === 'dub' ? ' [DUB]' : ' [SUB]';
      results.push({
        url: pageUrl,
        quality: '1080p',
        title: `[CineLite megaplay] Megaplay${langTag}`,
        name: 'CineLite - megaplay',
        _serverName: `CineLite megaplay${langTag}`,
        _lang: audio,
      });
    }

    if (!results.length) {
      console.log(`[cinelite] ${title} → 0 (no live servers)`);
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
      // Audio authority: the sub/dub split is the audio language.
      if (m._lang === 'dub') r.meta.countryCodes = [CountryCode.multi, CountryCode.en];
    }

    console.log(`[cinelite] ${title} → ${built.length} card(s) (AniList ${al.id})`);
    return built;
  }
}
