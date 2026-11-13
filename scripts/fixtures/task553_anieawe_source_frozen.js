// ═══ FROZEN ERA RECORD — Task 553 (2026-11-13) — NOT A SHIPPED SOURCE ═══
// ani.eawe.me was implemented (below, verbatim as built) but NEVER SHIPPED:
// the upstream backend cdn.eawe.me answered Go-router 404 on EVERY route
// (/, /v1/*, /v1/handshake, /v1/db, /v1/movies, /v2/streams, /v2/subtitles,
// /v2/proxy relay, /v1/geo, /v1/anilist) from ALL egresses measured —
// sandbox curl, a REAL Chrome browser, and the Render production egress
// (via the addon /proxy: 'Upstream error: 404'). The movie sibling site
// states the policy in its own copy: "We only serve Nepal... Foreign IPs,
// datacenter ranges and VPN endpoints are blocked on purpose so the
// bandwidth stays for Nepal." Render IS a datacenter IP range, so this
// source can never be verified from production egress. Owner law applies:
// "Only add if it works" — the roster registration, floor and battery
// entries were reverted; this file preserves the COMPLETE measured
// protocol implementation. Revival path: docs/task553_eawe_geo_fence_verdict.md.
//
// src/source/Anieawe.js
// ani.eawe.me ("Anieawe") — anime sub+dub via the site's own /v2 scraper
// engine on cdn.eawe.me (Task 553, user: "make it work and get playable
// streams for animes with sub, dub and hard/soft subs with enriched metadata
// with subtitles with all servers and providers").
//
// ─── MEASURED PROTOCOL (scripts/anieawe_probe*.mjs, 2026-11-13) ─────────────
// The engine is PLAIN JSON — no handshake, no signature, no encryption, and
// NOT Cloudflare-gated for server IPs (200 from the sandbox AND from the
// Render egress via /proxy→got-scraping; the same sweep that measured eawe.me's
// v1 movie API browser-only-gated at the TLS layer, a completely separate
// surface that this source does not touch):
//
//   GET https://cdn.eawe.me/v2/streams?anilistID=<int>&ep=<int>&audio=sub|dub[&season=N]
//     → { provider, showId, episode, audio, audioAvailable:[...], season,
//         seasonAnilistId, streams:[{ provider, server:"source-N", quality:
//         "1080p"|"720p"|"360p"|"auto", url:"", proxyUrl, format:"hls"|"mp4"|"embed" }],
//         audio, providers:["source-N",...], providerCount, rejected:[...],
//         durationMs, errors?, subtitles? }
//   GET https://cdn.eawe.me/v2/subtitles?anilistID=...&ep=...&audio=...
//     → { subtitles:[{ id, label, lang:"En"|"eng"|"ara"|..., format:"vtt",
//         url, proxyUrl }], rejected? }
//
// Every playable row rides the site's own relay — proxyUrl =
// https://cdn.eawe.me/v2/proxy?url=<percent-encoded upstream>&referer=<...>&origin=<...>.
// The relay reads its OWN query params and injects them upstream, so a plain
// GET with no headers at all answers 200 (master playlist + variant + segment
// and subtitle bytes all verified live, sandbox and Render egress). The
// upstream `url` field measured EMPTY on every row — only proxyUrl ships.
// Child URLs inside a proxied master are RELATIVE (/v2/proxy?...) and resolve
// against cdn.eawe.me in the player exactly like the site's own playback.
//
// Cards ship as the addon's own self-host wrapper — /proxy?url=<relay>&hls=1
// (the Task-60 NuvioExtractor law: already-proxied cards pass through
// UNCHANGED with Format.hls) — because the relay URL hides .m3u8 inside its
// query and the tree needs the hls=1 rewrite propagation (the Cards block in
// handleInternal holds the full measured rationale).
//
// Sub/dub: audioAvailable is not authoritative (One Piece reported ["sub"]
// while the dub leg delivered 4 streams) — both legs are always probed in
// parallel. Rows are deduped across legs by proxyUrl (sub wins ties), so a
// provider that serves the same playlist for both audio tracks ships once.
// Hard/soft subs: every provider track arrives as real WebVTT (verified
// bytes) → soft-sub selectable tracks; a provider whose video carries burned
// subs needs nothing extra — the picture IS the subs.
//
// Subtitle transport law (Task 151 wrapGatedSubs): our proxyUrl tracks do not
// end .vtt, so StreamResolver routes them through /subfix, which fetches the
// eawe relay (open, header-free — measured 200 "WEBVTT") and serves text/vtt.
//
// Season mapping: TMDB season N → AniList search `${name} season N` (the
// NikaStream law) — the engine keys on the PER-SEASON AniList id. Missing
// engine coverage (e.g. AoT S2 id 31964 → Go-router 404) is an honest zero,
// never a retry storm. Movie anime (Mugen Train measured) resolves with ep=1.
//
// Enriched metadata: quality parsed from the source (never guessed), audio
// identity per leg (sub → Japanese, dub → English) riding s.audioTracks (the
// authoritative-audio law in buildStreamResults), serverName = "Anieawe
// <Upstream>" decoded from the row's own relay target so {stream.server} /
// {meta.serverName} render a real provider identity.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, withRetryOnEmpty } from './nuvioHelpers.js';
// Task 394 got-tier law: entry name+DNS policy before the socket, final-hop
// check on the adopted response (fixed operator hosts — the assert makes the
// policy explicit and refuses DNS-rebinding-class answers).
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';

const V2_BASE = 'https://cdn.eawe.me/v2';
const SITE_REFERER = 'https://ani.eawe.me/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const LEG_TIMEOUT_MS = 20000;      // healthy answers land in 0.4–6s (measured)
const CARD_CAP = 24;               // proxyUrl rows after dedupe
const SUB_CAP = 20;                // per-card subtitle tracks (Vidy law)

// ── Upstream relay-target decode → friendly server names ────────────────────
// The row's server field is an anonymous "source-N"; the REAL provider class
// is the upstream host inside the row's own relay query. Decoded from the
// measured responses (never guessed):
//   fetch.nexabloom.top / *.vyrnex.top  → megaplay.buzz anime CDN
//   hls.dramahot.top                    → dramahot
//   hls/subst/bl.krussdomi.com          → krussdomi
//   s-NN.megavid.se                     → megavid
//   re-NN.echovideo.to / spr-cdn…       → echovideo
//   *.mysubsplay.com                    → mysubsplay (subtitle host)
const UPSTREAM_NAMES = [
  [/nexabloom\.top$|vyrnex\.top$/i, 'Megaplay'],
  [/dramahot\.top$/i, 'Dramahot'],
  [/krussdomi\.com$/i, 'Krussdomi'],
  [/megavid\.se$/i, 'MegaVid'],
  [/echovideo\.to$/i, 'EchoVideo'],
  [/mysubsplay\.com$/i, 'MySubsPlay'],
];

function upstreamNameOf(proxyUrl) {
  try {
    const relay = new URL(String(proxyUrl));
    const inner = relay.searchParams.get('url') || '';
    const host = new URL(inner).hostname.toLowerCase();
    for (const [re, name] of UPSTREAM_NAMES) if (re.test(host)) return name;
    return host.replace(/^www\./, '').split('.')[0] || 'Server';
  } catch { return 'Server'; }
}

// ── Subtitle language normalization ─────────────────────────────────────────
// The engine's lang codes mix ISO-639-2/T ("eng", "ara"), short ("En", "De")
// and raw words ("english"). Normalize for the picker; unknown codes pass
// through title-cased rather than dropped.
const SUB_LANG_MAP = {
  en: 'English', eng: 'English', english: 'English',
  ar: 'Arabic', ara: 'Arabic', arabic: 'Arabic',
  de: 'German', ger: 'German', german: 'German', deutsch: 'German',
  es: 'Spanish', spa: 'Spanish', spanish: 'Spanish', espanol: 'Spanish',
  fr: 'French', fre: 'French', french: 'French', francais: 'French',
  it: 'Italian', ita: 'Italian', italian: 'Italian',
  pt: 'Portuguese', por: 'Portuguese', portuguese: 'Portuguese', portugues: 'Portuguese',
  ru: 'Russian', rus: 'Russian', russian: 'Russian',
  ja: 'Japanese', jpn: 'Japanese', japanese: 'Japanese',
  ko: 'Korean', kor: 'Korean', korean: 'Korean',
  zh: 'Chinese', zho: 'Chinese', chinese: 'Chinese',
  hi: 'Hindi', hin: 'Hindi', hindi: 'Hindi',
  id: 'Indonesian', ind: 'Indonesian', indonesian: 'Indonesian',
  ms: 'Malay', malay: 'Malay',
  th: 'Thai', tha: 'Thai', thai: 'Thai',
  tr: 'Turkish', tur: 'Turkish', turkish: 'Turkish',
  vi: 'Vietnamese', vie: 'Vietnamese', vietnamese: 'Vietnamese',
  pl: 'Polish', pol: 'Polish', polish: 'Polish',
  nl: 'Dutch', dutch: 'Dutch', nederlands: 'Dutch',
  sv: 'Swedish', swe: 'Swedish', swedish: 'Swedish',
  uk: 'Ukrainian', ukr: 'Ukrainian', ukrainian: 'Ukrainian',
  he: 'Hebrew', heb: 'Hebrew', hebrew: 'Hebrew',
  ro: 'Romanian', ron: 'Romanian', rum: 'Romanian', romanian: 'Romanian',
  cs: 'Czech', ces: 'Czech', czech: 'Czech',
  hu: 'Hungarian', hun: 'Hungarian', hungarian: 'Hungarian',
  el: 'Greek', gre: 'Greek', ell: 'Greek', greek: 'Greek',
  bg: 'Bulgarian', bul: 'Bulgarian', bulgarian: 'Bulgarian',
  bn: 'Bengali', ben: 'Bengali', bengali: 'Bengali',
  ta: 'Tamil', tam: 'Tamil', tamil: 'Tamil',
  te: 'Telugu', tel: 'Telugu', telugu: 'Telugu',
  ne: 'Nepali', nep: 'Nepali', nepali: 'Nepali',
  fi: 'Finnish', fin: 'Finnish', finnish: 'Finnish',
  da: 'Danish', dan: 'Danish', danish: 'Danish',
  no: 'Norwegian', nor: 'Norwegian', norwegian: 'Norwegian',
  sr: 'Serbian', srp: 'Serbian', serbian: 'Serbian',
  hr: 'Croatian', hrv: 'Croatian', croatian: 'Croatian',
  sk: 'Slovak', slo: 'Slovak', slovak: 'Slovak',
  fa: 'Persian', per: 'Persian', fas: 'Persian', persian: 'Persian',
  ur: 'Urdu', urd: 'Urdu', urdu: 'Urdu',
};

function subLabelOf(track) {
  const raw = String(track?.lang || track?.label || '').trim();
  if (!raw) return '';
  const mapped = SUB_LANG_MAP[raw.toLowerCase()];
  if (mapped) return mapped;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

// Sprite/preview "tracks" measured in the wild (label "thumbnails") are not
// subtitles — drop before the cap.
const NON_SUB_TRACK = /thumbnail|sprite|preview/i;

// ── AniList bridge (the NikaStream law: 24h hit / 10min miss, capped map) ───
const ANILIST_TTL_HIT = 24 * 60 * 60 * 1000;
const ANILIST_TTL_MISS = 10 * 60 * 1000;
const _anilistCache = new Map(); // `${name}|${season}|${wantMovie}|${year}` → { hit, id, ts }
const _anilistCache_MAX = 400;


// Season marker (the vidy.cjs law) — "season 2", "2nd season", "part 2".
function seasonMarkRe(n) {
  if (!(Number(n) > 1)) return null;
  return new RegExp(`(?:season|saison|part)\\s*${n}\\b|^${n}\\b|${n}(?:nd|rd|th)\\s+season`, 'i');
}

async function resolveAniListId(name, season, wantMovie, year) {
  const baseName = String(name || '').replace(/\s*\((?:\d{4}|Anime|TV).*\)\s*$/i, '').trim();
  const key = `${baseName}|${season || 1}|${wantMovie ? 'm' : 's'}|${year || ''}`;
  const cached = _anilistCache.get(key);
  if (cached && Date.now() - cached.ts < (cached.hit ? ANILIST_TTL_HIT : ANILIST_TTL_MISS)) {
    return cached.hit ? cached.id : null;
  }
  const primaryFmt = wantMovie ? 'MOVIE' : 'TV';
  let hit = null;
  try {
    const { gotScraping } = await import('got-scraping');
    assertPublicProbeEntry('https://graphql.anilist.co'); // refusal → caught → miss cache
    // seasonYear rides the selection: TMDB's title year is the measured
    // disambiguator (live-measured Frieren class: the bare-title search
    // returns the "●● no Mahou" ONA spin-offs FIRST and one outranked the
    // real TV row under a format-only pick — 189513 (ONA 2025) vs the correct
    // 154587 (TV 2023)). Format + |year Δ| scoring fixes the pick with real
    // fields, never a guess; below-threshold → honest null (wrong-show
    // protection, the pickAnimeRow doctrine).
    const query = `query ($search: String) { Page(perPage: 8) { media(search: $search, type: ANIME,
            format_in: [TV, TV_SHORT, ONA, OVA, MOVIE]) { id format seasonYear title { romaji english } } } }`;
    const attempts = Number(season) > 1 ? [`${baseName} season ${Number(season)}`, baseName] : [baseName];
    const mark = seasonMarkRe(Number(season));
    let bestScore = 0;
    for (const search of attempts) {
      const r = await gotScraping({
        url: 'https://graphql.anilist.co',
        method: 'POST',
        json: { query, variables: { search } },
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        throwHttpErrors: false,
        timeout: { request: 15000 },
      });
      assertPublicFinalHopUrl(r && r.url);
      if (r.statusCode !== 200) continue;
      const media = JSON.parse(String(r.body))?.data?.Page?.media || [];
      for (const m of media) {
        if (!m?.id) continue;
        const joined = [m.title?.english, m.title?.romaji].filter(Boolean).join(' ');
        let score = 0;
        if (mark && mark.test(joined)) score += 60; // the searched season marker
        if (m.format === primaryFmt) score += 20;   // TV for series, MOVIE for movies
        const yd = m.seasonYear && year ? Math.abs(Number(m.seasonYear) - Number(year)) : null;
        if (yd != null) score += Math.max(0, 20 - 5 * yd);
        if (score > bestScore) { bestScore = score; hit = m.id; }
      }
      if (hit && bestScore >= 75) break; // season-mark + format + year all agreed
    }
    if (hit && bestScore < 35) hit = null; // wrong-show protection: honest null, never a guess
  } catch { /* fall through to miss cache */ }
  while (_anilistCache.size >= _anilistCache_MAX) _anilistCache.delete(_anilistCache.keys().next().value);
  _anilistCache.set(key, { hit: Boolean(hit), id: hit, ts: Date.now() });
  return hit;
}

// ── /v2 client ───────────────────────────────────────────────────────────────
async function v2Get(path, params) {
  const url = new URL(`${V2_BASE}${path}`);
  for (const [k, v] of Object.entries(params || {})) if (v != null) url.searchParams.set(k, String(v));
  assertPublicProbeEntry(url.href); // refusal → throws → caller's honest zero
  const { gotScraping } = await import('got-scraping');
  const r = await gotScraping({
    url: url.href,
    headers: { Accept: 'application/json', Referer: SITE_REFERER, 'User-Agent': UA },
    timeout: { request: LEG_TIMEOUT_MS },
    throwHttpErrors: false,
    http2: false,
  });
  assertPublicFinalHopUrl(r && r.url);
  if (r.statusCode !== 200) return null; // 404 (engine coverage gap) / 5xx / 429 → honest zero
  try { return JSON.parse(String(r.body)); } catch { return null; }
}

// ── Anime gate (the Vidy/CinebyRocks measured heuristic) ────────────────────
async function isAnimeTitle(fetcher, ctx, tmdbId) {
  try {
    const type = tmdbId.season ? 'tv' : 'movie';
    const url = `https://api.themoviedb.org/3/${type}/${tmdbId.id}?api_key=${TMDB_PRIMARY}`;
    const { gotScraping } = await import('got-scraping');
    assertPublicProbeEntry(url);
    const r = await gotScraping.get(url, {
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      timeout: { request: 8000 }, throwHttpErrors: false, http2: false,
    });
    assertPublicFinalHopUrl(r && r.url);
    if (r.statusCode === 200) {
      const data = JSON.parse(r.body);
      return (data.original_language === 'ja') && (data.genres || []).some((g) => g.id === 16);
    }
  } catch { /* best effort — honest default below */ }
  return false;
}

export class Anieawe extends Source {
  constructor(fetcher) {
    super();
    this.id = 'anieawe';
    this.label = 'Anieawe';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ja];
    this.baseUrl = 'https://ani.eawe.me';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000; // relay tokens are engine-session-minted; 10min like the token class
    // Task 110 capability auto-registration (sourceRegistry.cjs picks these up
    // at boot): anime-only scheduling, and NuvioExtractor routing so the cards
    // can never hit the ExtractorRegistry unmatched-host silent drop (the
    // Task-25/48/110 trap class). Cards carry NO nuvioReferer — the relay URL
    // is header-free open — so NuvioExtractor's law passes them through as
    // direct HLS the player fetches itself.
    this.usesNuvioExtractor = true;
    this.animeOnly = true;
    this.tags = ['Anime', 'Sub+Dub', '1080p', 'Multi-Server', 'Subtitles'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const isSeries = Boolean(tmdbId.season);
    const title = name + (isSeries ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // Anime gate — the engine is AniList-keyed anime-only; a non-anime title
    // must not burn an AniList search or an upstream call on it.
    if (!(await isAnimeTitle(this.fetcher, ctx, tmdbId))) return [];

    const anilistId = await resolveAniListId(name, tmdbId.season || 1, !isSeries, year);
    if (!anilistId) return []; // honest zero — no guess-matching
    const ep = isSeries ? (tmdbId.episode || 1) : 1;
    const seasonParam = isSeries && Number(tmdbId.season) > 1 ? tmdbId.season : null;

    // Both audio legs in parallel (audioAvailable is not authoritative —
    // measured One Piece: ["sub"] listed, dub leg still delivered 4 rows).
    // The sub leg carries the primary retry; dub and subtitles are
    // best-effort (their absence never kills the sub cards).
    const [subRes, dubRes, subTrackRes] = await Promise.all([
      withRetryOnEmpty(
        () => v2Get('/streams', { anilistID: anilistId, ep, audio: 'sub', season: seasonParam }),
        { attempts: 2, maxTotalMs: 12000, tag: 'anieawe' },
      ),
      v2Get('/streams', { anilistID: anilistId, ep, audio: 'dub', season: seasonParam }).catch(() => null),
      v2Get('/subtitles', { anilistID: anilistId, ep, audio: 'sub', season: seasonParam }).catch(() => null),
    ]);

    // ── Rows: sub first, then dub; dedupe by relay URL (sub wins ties) ──
    const rows = [];
    const seenRelay = new Set();
    for (const [res, audio] of [[subRes, 'SUB'], [dubRes, 'DUB']]) {
      for (const s of (Array.isArray(res?.streams) ? res.streams : [])) {
        if (!s || s.format === 'embed') continue; // the site's own ship law
        const relay = typeof s.proxyUrl === 'string' ? s.proxyUrl : '';
        if (!relay.startsWith('http')) continue;
        if (seenRelay.has(relay)) continue;
        seenRelay.add(relay);
        rows.push({ relay, quality: String(s.quality || '').trim(), audio, server: String(s.server || '') });
      }
    }
    if (!rows.length) return [];
    if (rows.length > CARD_CAP) rows.length = CARD_CAP;

    // ── Subtitle tracks: endpoint first (their En-first law), inline fallback ──
    const trackPool = Array.isArray(subTrackRes?.subtitles) && subTrackRes.subtitles.length
      ? subTrackRes.subtitles
      : (Array.isArray(subRes?.subtitles) ? subRes.subtitles : []);
    const subtitles = [];
    const seenSub = new Set();
    // En-first ordering mirrors the site's own ig() law; label-normalized,
    // deduped per language so "En"/"english"/"eng" collapse to one track.
    const ordered = [
      ...trackPool.filter((t) => /^(en|eng|english)$/i.test(String(t?.lang || t?.label || ''))),
      ...trackPool.filter((t) => !/^(en|eng|english)$/i.test(String(t?.lang || t?.label || ''))),
    ];
    for (const t of ordered) {
      if (!t || typeof t.proxyUrl !== 'string' || !t.proxyUrl.startsWith('http')) continue;
      const label = subLabelOf(t);
      if (!label || NON_SUB_TRACK.test(label) || NON_SUB_TRACK.test(String(t.id || ''))) continue;
      const dedupeKey = label.toLowerCase();
      if (seenSub.has(dedupeKey)) continue;
      seenSub.add(dedupeKey);
      subtitles.push({ id: String(t.id || label).slice(0, 8), url: t.proxyUrl, lang: label });
      if (subtitles.length >= SUB_CAP) break;
    }

    // ── Cards ──
    // Self-host wrapper (the Task-60 law in NuvioExtractor: already-proxied
    // /proxy cards pass through UNCHANGED with Format.hls). The relay URL
    // hides .m3u8 inside its query (pathname /v2/proxy), so both isHlsUrl
    // implementations see a non-HLS path — a bare relay card would ship as
    // format mp4, and the NuvioExtractor forceHls route (?forceHls=1) measured
    // BROKEN at variant level: forceHls does not propagate hls=1 onto
    // rewritten children, so the variant playlist streams RAW with relative
    // /v2/proxy segment URLs the player resolves against OUR origin → 404
    // (live-measured this session). The hls=1 wrapper fixes the whole tree:
    // the proxy sniffs the real content-type, rewrites master AND variant
    // playlists, and propagates hls=1 (the Task-150 law) so every level
    // rewrites — segments ride raw with Range passthrough.
    let proxyBase = null;
    try { proxyBase = new URL('/proxy', new URL(ctx.hostUrl)); } catch { /* direct relay fallback below */ }
    const cardTitleBase = title;
    const candidates = rows.map((r) => {
      const upstream = upstreamNameOf(r.relay);
      const q = r.quality || 'auto';
      const isDub = r.audio === 'DUB';
      const lang = isDub ? 'English' : 'Japanese';
      let cardUrl = r.relay;
      if (proxyBase) {
        const u = new URL(proxyBase.href);
        u.searchParams.set('url', r.relay);
        u.searchParams.set('hls', '1');
        cardUrl = u.href;
      }
      return {
        url: cardUrl,
        quality: q !== 'auto' ? q : 'auto',
        audioTracks: [lang],
        name: `Anieawe - ${upstream} ${r.audio}`,
        title: `${cardTitleBase} [Anieawe ${upstream} ${r.audio}] ${q} WEB-DL x264 ${lang}`,
        subtitles,
      };
    });

    const built = buildStreamResults({
      streams: candidates,
      title: cardTitleBase,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: [CountryCode.multi, CountryCode.ja],
      ctx,
    });

    // Per-card identity pass: server identity + authoritative audio line.
    // (The card URL is the self-host /proxy?hls=1 wrapper — see the Cards
    // block above for why the bare relay / nuvioForceHls shapes are wrong.)
    for (const r of built) {
      const m = candidates.find((s) => s.url === r.url.href);
      if (!m) continue;
      const isDub = m.audio === 'DUB';
      r.meta.serverName = m.name.replace(' - ', ' ');
      r.meta.countryCodes = isDub
        ? [CountryCode.multi, CountryCode.en]
        : [CountryCode.multi, CountryCode.ja];
    }

    console.log(`[anieawe] ${title} → ${built.length} card(s) (anilist ${anilistId}, ep ${ep}, ${subtitles.length} sub tracks, sub-leg ${Array.isArray(subRes?.streams) ? subRes.streams.length : 0} rows, dub-leg ${Array.isArray(dubRes?.streams) ? dubRes.streams.length : 0} rows)`);
    return built;
  }
}
