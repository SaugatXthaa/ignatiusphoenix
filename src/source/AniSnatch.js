// src/source/AniSnatch.js — AniSnatch (anisnatch.cz, ex .top) anime hub — sub + dub + soft-sub
//
// anisnatch.cz (the .top apex 301s here since the v1.4.8 wire bump — POSTs do
// not survive that hop, so the canonical home is seeded in both layers) is an
// anime-only streaming aggregator exposing ~20 servers
// per episode across three audio categories (sub / dub / soft-sub) behind a
// fully encrypted JSON API and per-server player pages. Full protocol RE +
// end-to-end validation evidence in src/nuvio/anisnatch.cjs (Task 120 wire;
// Task 573 /video/ challenge):
// the wire cipher was re-implemented clean and byte-verified against the
// site's own ajax.min.js; player pages resolve to direct HLS/TS URLs with
// per-family Referer headers and multi-language VTT subtitle tracks.
//
// ANIME MATCHING: TMDB → AniList id via GraphQL (Itachi pattern), matched
// against AniSnatch's own `al` field — exact, no title guessing; fuzzy
// normalized-title fallback when AniList is unreachable.
//
// CARDS: [SUB] (Japanese original audio) / [DUB] / [SOFT-SUB] per server —
// the user's anime sub+dub requirement, in-band and per-server. Multi-
// language VTT subtitles (English + auto-translated tracks) attach to the
// cards of servers that provide them.
//
// Auto-sync: `usesNuvioExtractor` self-registers routing in sourceRegistry
// (Task 110 mechanism) — provider orders, sources list, tags, status kinds
// and extractor routing all pick the source up from this one file + one
// createSources() entry.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, withRetryOnEmpty } from './nuvioHelpers.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { adapterGuardMs } from './SourceGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'anisnatch.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[anisnatch] failed to load scraper: ${e?.message || e}`); }
  return _scraperMod;
}

// ─── TMDB → AniList id (Itachi pattern, compact) ─────────────────────────────
const ANILIST_GQL = 'https://graphql.anilist.co';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const VALID_MOVIE_FORMATS = new Set(['MOVIE']);
const VALID_SERIES_FORMATS = new Set(['TV', 'TV_SHORT', 'OVA', 'ONA', 'SPECIAL']);

const normalizeTitle = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

let _anilistCache = new Map(); // normalized title → anilist id | null (negative cache)
async function resolveAniListId(name, wantMovie) {
  const key = normalizeTitle(name) + '|' + (wantMovie ? 'm' : 's');
  if (_anilistCache.has(key)) return _anilistCache.get(key);
  let result = null;
  try {
    const { gotScraping } = await import('got-scraping');
    const res = await gotScraping({
      url: ANILIST_GQL,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': UA },
      body: JSON.stringify({
        query: `query ($search: String) { Page(perPage: 8) { media(search: $search, type: ANIME) { id title { romaji english } format } } }`,
        variables: { search: name },
      }),
      timeout: { request: 10000 },
      retry: { limit: 0 },
      throwHttpErrors: false,
    });
    const j = JSON.parse(String(res.body || '{}'));
    const media = (j.data && j.data.Page && j.data.Page.media) || [];
    const valid = media.filter(m => wantMovie ? VALID_MOVIE_FORMATS.has(m.format) : VALID_SERIES_FORMATS.has(m.format));
    const norm = normalizeTitle(name);
    const exact = valid.find(m => normalizeTitle(m.title.english) === norm || normalizeTitle(m.title.romaji) === norm);
    const best = exact || valid[0] || null;
    if (best) result = { id: best.id, score: exact ? 100 : 60 };
  } catch (e) { /* AniList unreachable — title fallback in provider */ }
  // Task 189: cap — read-side-only expiry left every queried title resident forever.
  if (_anilistCache.size >= 300) _anilistCache.delete(_anilistCache.keys().next().value);
  _anilistCache.set(key, result);
  return result;
}

export class AniSnatch extends Source {
  constructor(fetcher) {
    super();
    this.id = 'anisnatch';
    this.label = 'AniSnatch';
    this.contentTypes = ['movie', 'series']; // anime rides both paths (TMDB); anime movies = ep 1
    // Task 498: CountryCode.jp does not exist in the enum (src/types.js) — the
    // old literal stamped `undefined` into every fallback face (silently
    // filtered downstream, but it also made the static face length 3). ja is
    // the correct code for the Japanese-audio profile.
    this.countryCodes = [CountryCode.multi, CountryCode.en, CountryCode.ja];
    this.baseUrl = 'https://anisnatch.cz'; // Task 573: canonical home (.top 301s; POSTs die on the hop)
    this.fetcher = fetcher;
    this.ttl = 30 * 60 * 1000;
    // Task 110/120 auto-sync flags (read by createSources → sourceRegistry):
    this.usesNuvioExtractor = true;
    this.tags = ['HLS', 'Anime', 'Sub+Dub', 'Multi-Server', 'Subtitles'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const isTv = Boolean(tmdbId.season);
    const title = name + (isTv ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    // TMDB → AniList id (best-effort; the provider falls back to titles)
    const al = await resolveAniListId(name, !isTv);
    const descriptor = {
      title: name,
      year,
      tmdbId: String(tmdbId.id),
      ...(al && al.id ? { anilistId: al.id } : {}),
    };

    let streams;
    try {
      streams = await Promise.race([
        withRetryOnEmpty(
          () => mod.getStreams(descriptor, isTv ? 'tv' : 'movie', tmdbId.season || null, tmdbId.episode || null),
          { maxTotalMs: 29000, tag: 'anisnatch' },
        ),
        new Promise(r => setTimeout(() => r(null), adapterGuardMs(ctx, 31000))),
      ]);
    } catch (e) {
      console.error(`[anisnatch] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    // Task 143 — fail-honest ship-time validation, FIXED: MEASURED LIVE
    // (2026-10 A/B from both egresses) the CDN gate is REFERER-based, not
    // egress-based: the same freshly minted URL answers 403 CF-challenge
    // without a Referer and 200 #EXTM3U with `Referer: anisnatch.top/home`
    // from BOTH the sandbox and Render. The Referer-less probe here zeroed
    // every card on prod ("dropped 17/17") while the scraper's own probe
    // (Referer sent) passed. Probe with the card's own Referer + browser UA.
    // Task 340 (security audit run-12 ①): this ship-probe is the 6th
    // unguarded rung — it dialed UPSTREAM-ADOPTED stream URLs with plain
    // fetch + redirect:'follow' and zero policy. It now rides
    // guardedProbeFetch (entry + DNS + per-hop connect dispatcher + final
    // hop): an EGRESS_PRIVATE refusal throws, the catch maps it to false
    // (card dropped) — refusals fail closed, never "keep".
    const { guardedProbeFetch } = require_('../utils/guardedProbe.cjs');
    const validateCard = async (streamUrl, referer) => {
      try {
        const res = await guardedProbeFetch(streamUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: '*/*',
            Range: 'bytes=0-65535',
            ...(referer ? { Referer: referer } : {}),
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(10000),
        });
        if (res.status >= 400) return false;
        const reader = res.body.getReader();
        const { value } = await reader.read();
        try { reader.cancel().catch(() => {}); } catch {}
        if (!value || value.length === 0) return false;
        // a CF challenge HTML page also answers 200 with a body — require a
        // playable payload shape, not just any body
        const head = Buffer.from(value).slice(0, 512).toString('latin1');
        return !/^\s*<\s*(!DOCTYPE|html)/i.test(head);
      } catch { return false; }
    };
    const VALIDATE_WAVE_DEADLINE_MS = 13_000;
    const validated = await Promise.race([
      Promise.all(streams.map(async (s) => ({ s, alive: s.url ? await validateCard(s.url, s.headers?.Referer || s.headers?.referer) : false }))),
      new Promise(r => setTimeout(() => r(null), VALIDATE_WAVE_DEADLINE_MS)),
    ]);
    let aliveStreams;
    if (validated === null) {
      // Validation wave overran its deadline — ship NOTHING rather than an
      // unvalidated wall (fail-honest; the next request revalidates).
      console.log('[anisnatch] validation wave deadline hit — dropping all cards this round');
      aliveStreams = [];
    } else {
      aliveStreams = validated.filter(v => v.alive).map(v => v.s);
      const dropped = streams.length - aliveStreams.length;
      if (dropped > 0) console.log(`[anisnatch] ship-time validation dropped ${dropped}/${streams.length} dead card(s)`);
    }
    if (aliveStreams.length === 0) return [];

    const enrichedStreams = aliveStreams.map(s => ({
      url: s.url,
      quality: s.quality,
      title: s.title,
      name: s.name,
      size: s.size,
      // Task 143: PRESERVE the scraper's headers (UA + Referer). The CDN gate
      // is Referer-based — dropping them shipped cards the player cannot
      // fetch, and stripped the routing hints buildStreamResults uses to
      // wrap HLS+Referer cards for the player (NuvioExtractor /proxy with
      // referer param — the same path that played at Task 120).
      ...(s.headers && Object.keys(s.headers).length > 0 && { headers: s.headers }),
      ...(Array.isArray(s.subtitles) && s.subtitles.length > 0 && { subtitles: s.subtitles }),
      // Task 285c: the scraper's per-card audio language (_lang measured
      // 'japanese' | 'english' | comma lists) — feed the audioTracks channel
      // so buildStreamResults derives PER-CARD countryCodes (the "Audio: 🇯🇵
      // Japanese" line) instead of every card inheriting the source-level
      // [multi, ja, en] defaults. The post-loop meta.audioLang below stays
      // for custom templates (StreamResolver never rendered it directly).
      ...(s._lang && {
        audioTracks: String(s._lang)
          .split(',')
          .map((t) => t.trim().replace(/(^|\s)\w/g, (c) => c.toUpperCase()))
          .filter(Boolean),
      }),
      directPreferred: true,
      _height: s._height,
      _lang: s._lang,
      _isDub: s._isDub,
      _isMulti: s._isMulti,
      _server: s._server,
    }));

    const results = buildStreamResults({
      streams: enrichedStreams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      // Task 498: profile face (not per-title measured) — §10 replaces extras with real release-text tokens
      staticCountryCodes: true,
      ctx,
    });

    for (const r of results) {
      const matched = enrichedStreams.find(s => s.url === (r.url && r.url.href));
      if (!matched) continue;
      if (matched._height) r.meta.height = matched._height;
      if (matched._server) r.meta.serverName = matched._server;
      if (matched._lang) r.meta.audioLang = matched._lang;
      if (matched._isMulti || (matched._lang && /,/.test(matched._lang))) r.meta.isMultiAudio = true;
      if (matched._isDub !== undefined && matched._lang) r.meta.isDub = matched._isDub;
      if (matched.subtitles) r.meta.subtitles = matched.subtitles;
    }

    console.log(`[anisnatch] ${results.length} playable stream(s)`);
    return results;
  }
}
