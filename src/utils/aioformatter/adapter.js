// src/utils/aioformatter/adapter.js
// Task 382: the ONE place where PhoeniX card data becomes the reference's
// ParsedStream / FormatterContext / userData shapes. The engine itself
// (base.js + engine/*) is the unmodified AIOStreams implementation; this
// adapter carries our metadata vocabulary into its documented input shape.
//
// Mapping provenance: every field below mirrors what our previous engine's
// fieldsForStream fed (Task 100-143 doctrine) expressed in the reference's
// ParsedStream schema (packages/core/src/db/schemas.ts). PhoeniX-only tokens
// ({stream.provider}/{stream.fullTitle}/{stream.server}/{source.*}/{meta.*})
// are GONE — same-to-same with the reference registry, per the user's law.

import { CustomFormatter } from './custom.js';
import { BaseFormatter } from './base.js';
import { normaliseLangCode, iso6391ToLanguage, normaliseLanguage } from './languages.js';
import { cleanReleaseTitle } from '../cardFormatHelpers.cjs';

// Task 460 — the double-year law. {stream.title} is the BARE CONTENT TITLE
// and {stream.year} is the separate year channel every stock template renders
// as "({stream.year})". cleanReleaseTitle conservatively KEEPS a trailing
// year ("Moana (2026)", "Moana 2026" — the Task-119 stop-token contract), so
// a title that arrives with its year produced rendered cards like
// "Moana (2026) (2026)" (owner-reported, template has exactly one year
// token). When meta.year AGREES with a trailing year on the cleaned title,
// strip it here — the year still renders via {stream.year}; templates that
// omit the year token are the template's choice, matching the reference
// (their {stream.title} is the parsed bare title, year never baked in).
// A trailing year that DISAGREES with meta.year stays (it may be content).
function stripTrailingAgreeingYear(title, year) {
  const t = String(title || '');
  if (!t || year == null) return t;
  const y = String(year).match(/(?:19|20)\d{2}/)?.[0];
  if (!y) return t;
  const stripped = t
    .replace(new RegExp(`\\s*[([]?${y}[)\\]]?\\s*$`), '')
    .replace(/[\s._-]+$/, '');
  return (stripped && stripped.replace(/[^\w]/g, '').length >= 2) ? stripped : t;
}

const STR = (v, cap = 300) => {
  if (v === undefined || v === null) return undefined;
  const s = String(v);
  return s.length ? s.slice(0, cap) : undefined;
};
const NUM = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const BOOL = (v) => (v === true || v === 'on' || v === 'true' ? true : v === false || v === 'off' || v === 'false' ? false : undefined);
const LIST = (v, cap = 120) =>
  Array.isArray(v)
    ? v.map((x) => STR(x, cap)).filter(Boolean)
    : undefined;

// canonical stream types the reference accepts (StreamTypes union)
const STREAM_TYPES = new Set([
  'debrid', 'usenet', 'http', 'live', 'youtube', 'p2p', 'external',
  'stremio-usenet', 'archive', 'error', 'statistic', 'info',
]);

// code ('en'/'fre') -> display name ('English'/'French'); names pass through
// Task 542 — NON-ISO two-letter site codes the tables below don't hold.
// Aether's fem gateway resolves 'albanian' → 'al' (its own alias table), and
// the card's subtitle tracks carry lang 'al' — but iso6391ToLanguage holds
// Albanian under its ISO 639-1 code 'sq' only, so {stream.subtitles} rendered
// the raw code verbatim ("Subtitles: … Turkish, al, Bulgarian …" — owner
// screenshot 2026-11-13) while the native builders (languageFromCountryCode)
// and the track's own label rendered "Albanian". 'al' is Albania's ISO 3166-1
// country code — the same shape the reference's own tables resolve — so map
// it to the ISO 639-1 code the table already holds. Data table, not display
// hardcoding: any future non-ISO code joins here.
const NON_ISO_CODE_ALIAS = { al: 'sq' };
function languageName(value) {
  const raw = String(value ?? '').toLowerCase().trim();
  if (!raw) return undefined;
  const code = normaliseLangCode(NON_ISO_CODE_ALIAS[raw] ?? raw);
  const byIso = iso6391ToLanguage(code) ?? iso6391ToLanguage(raw);
  if (byIso) return byIso;
  const named = normaliseLanguage(raw);
  if (named) return named;
  // unknown codes stay as the upper-cased code (the reference's own
  // buildLanguageVariants keeps them via `value.toUpperCase()`)
  return String(value).trim();
}

function heightToResolution(height) {
  const h = Number(height) || 0;
  if (h >= 2160) return '2160p';
  if (h >= 1440) return '1440p';
  if (h >= 1080) return '1080p';
  if (h >= 720) return '720p';
  if (h >= 480) return '480p';
  if (h >= 360) return '360p';
  return undefined;
}

/** meta.duration shapes → milliseconds (the reference stores duration in ms). */
function durationToMs(meta) {
  const seconds = NUM(meta?.durationSeconds);
  if (seconds != null && seconds > 0) return seconds * 1000;
  const raw = NUM(meta?.duration) ?? NUM(meta?.durationMinutes);
  if (raw == null || raw <= 0) return undefined;
  // legacy unit ladder from the previous engine: ≤400 → minutes, <60k → seconds, else ms
  if (raw <= 400) return raw * 60 * 1000;
  if (raw < 60000) return raw * 1000;
  return raw;
}

/** meta.age ('10d'/'6h'/'2y'/hours) → hours (the reference stores age in hours).
 * Task 382 P3 fix: the ladder matches the old engine's pvAgeHours — 'y' = ×8760
 * and an unknown/absent-suffix string ('30s', bare garbage) is REJECTED
 * (undefined), never silently read as hours (the 2y→2h unit-mixing class). */
function ageToHours(meta) {
  if (meta?.age == null) return undefined;
  if (typeof meta.age === 'number' && Number.isFinite(meta.age)) {
    return meta.age > 0 ? meta.age : undefined;
  }
  const m = /^(\d+(?:\.\d+)?)\s*(y|d|h|m|w)?$/i.exec(String(meta.age).trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  switch ((m[2] || 'h').toLowerCase()) {
    case 'm': return n / 60;
    case 'h': return n;
    case 'd': return n * 24;
    case 'w': return n * 24 * 7;
    case 'y': return n * 8760;
    default: return undefined;
  }
}

/**
 * Build the reference's ParsedStream from this addon's per-card `meta` plus
 * request context. `extras`: { url, addonName, addon, service, config, user,
 * requestType, requestId, requestSeason, requestEpisode }.
 */
export function toParsedStream(meta, extras = {}) {
  const urlStr = String(extras.url || '');
  const proxiedDetected = /\/(range-)?proxy(\?|$|\/)/.test(urlStr);

  const codes = (Array.isArray(meta?.countryCodes) ? meta.countryCodes : [])
    .map((c) => String(c ?? '').toLowerCase().trim())
    .filter((c) => c && c !== 'multi');
  const languageNames = [...new Set(codes.map(languageName).filter(Boolean))];

  const subTracksIn = Array.isArray(meta?.subtitles) ? meta.subtitles : [];
  const subtitleNames = [...new Set(
    subTracksIn.map((t) => languageName(t?.lang)).filter(Boolean)
  )];
  const subtitleTracks = (LIST(meta?.subtitleTracks, 80) ? meta.subtitleTracks : null)
    ?? (subTracksIn.length
      ? subTracksIn.slice(0, 16).map((t) => {
          const lang = STR(t?.lang, 80);
          return lang ? { lang } : undefined;
        }).filter(Boolean)
      : undefined);

  const visualTags = meta?.hdr
    ? [...new Set(String(meta.hdr).split(/[,/]/).map((s) => s.trim()).filter(Boolean))]
    : undefined;
  const audioTags = meta?.audioCodec ? [String(meta.audioCodec)] : undefined;
  const audioChannels = meta?.audioChannels ? [String(meta.audioChannels)] : undefined;
  const encode = meta?.codec
    ? String(meta.codec)
    : (typeof meta?.codecs === 'string'
      ? (meta.codecs.includes('avc1') ? 'AVC'
        : meta.codecs.includes('hvc1') || meta.codecs.includes('hev1') ? 'HEVC'
          : meta.codecs.includes('av01') ? 'AV1' : undefined)
      : undefined);

  const ageHours = ageToHours(meta);
  const durationMs = durationToMs(meta);
  const bitrateBps = NUM(meta?.bandwidth) > 0 ? NUM(meta.bandwidth)
    : NUM(meta?.bitrateEstimate) > 0 ? NUM(meta.bitrateEstimate) : undefined;

  const seasons = LIST(meta?.seasons)?.map(Number).filter((n) => Number.isFinite(n));
  const episodes = LIST(meta?.episodes)?.map(Number).filter((n) => Number.isFinite(n));
  const folderSeasons = LIST(meta?.folderSeasons)?.map(Number).filter((n) => Number.isFinite(n));
  const folderEpisodes = LIST(meta?.folderEpisodes)?.map(Number).filter((n) => Number.isFinite(n));

  const type = STREAM_TYPES.has(meta?.streamType) ? meta.streamType : 'http';
  const proxied = BOOL(meta?.proxied) ?? (proxiedDetected || undefined);

  // Task 542 — the Task-526 WIRE law reaches the formatter channel. The
  // indexer stamp exists to surface a DIFFERENT server identity (FSL /
  // Pixeldrain / Mega / HubCloud / R2); when the derivation's URL-host
  // fallback lands on the funnel's OWN label (an aether.* host → 'Aether' on
  // an Aether card), the owner template line
  // "🌐 Source {addon.name} {stream.indexer}" rendered the doubled
  // "Source Aether Aether" (owner screenshot 2026-11-13) — while the WIRE
  // correctly stamped nothing since Task 526 (behaviorHints.indexer is
  // suppressed when wireServer ≡ sourceLabel). Same comparison the wire
  // runs: case-insensitive vs meta.sourceLabel. Precedence kept: a
  // source-stamped meta.indexer still wins over the derived identity.
  const rawIndexer = STR(meta?.indexer, 120)
    ?? (extras.serverIdentity ? STR(extras.serverIdentity, 120) : undefined);
  const indexerValue = rawIndexer
    && String(rawIndexer).toLowerCase() !== String(meta?.sourceLabel || '').toLowerCase()
    ? rawIndexer
    : undefined;

  const regexScore = NUM(meta?.regexScore);
  const seScore = NUM(meta?.seScore);

  // Task 542 — the reference's getFilename third arm: when the card carries
  // neither filename nor releaseName, AIOStreams derives the release text
  // from the stream's own text (leading emoji trimmed — parser/streams.ts
  // getFilename over "description || title"). Precomputed once (the wire's
  // derivedTitleFilename uses the identical expression — see StreamResolver
  // Task 526); the parsedFile.filename spread below consumes it.
  const titleFilename = typeof meta?.title === 'string'
    ? meta.title.replace(/^\p{Emoji_Presentation}+/gu, '').trim()
    : '';

  const parsedFile = {
    ...(STR(meta?.releaseGroup, 120) ? { releaseGroup: STR(meta.releaseGroup, 120) } : {}),
    ...(heightToResolution(meta?.height) ? { resolution: heightToResolution(meta.height) } : {}),
    ...(STR(meta?.sourceType, 60) ? { quality: STR(meta.sourceType, 60) } : {}),
    ...(encode ? { encode } : {}),
    ...(audioChannels ? { audioChannels } : {}),
    ...(visualTags ? { visualTags } : {}),
    ...(audioTags ? { audioTags } : {}),
    ...(STR(meta?.mediaInfoQuality, 40) ? { mediaInfoQuality: STR(meta.mediaInfoQuality, 40) } : {}),
    ...(languageNames.length ? { languages: languageNames } : { languages: [] }),
    ...(subtitleNames.length ? { subtitles: subtitleNames } : {}),
    ...(LIST(meta?.audioTracks, 80) ? { audioTracks: meta.audioTracks } : {}),
    ...(subtitleTracks ? { subtitleTracks } : {}),
    ...(BOOL(meta?.subbed) != null ? { subbed: BOOL(meta.subbed) } : subTracksIn.length ? { subbed: true } : {}),
    ...(BOOL(meta?.dubbed) != null ? { dubbed: BOOL(meta.dubbed) } : BOOL(meta?.isDub) != null ? { dubbed: BOOL(meta.isDub) } : {}),
    // {stream.title} keeps the previous engine's clean-title law (Task 118):
    // scraped release names parse down to the bare content title. Task 460:
    // a trailing year that AGREES with meta.year is stripped (the
    // {stream.year} token renders it — the owner's double-year bug).
    ...(meta?.title ? { title: stripTrailingAgreeingYear(cleanReleaseTitle(meta.title), meta?.year) } : {}),
    ...(STR(meta?.year, 20) ? { year: STR(meta.year, 20) } : {}),
    ...(STR(meta?.country, 40) ? { country: STR(meta.country, 40) } : {}),
    ...(STR(meta?.episodeTitle, 200) ? { episodeTitle: STR(meta.episodeTitle, 200) } : {}),
    ...(STR(meta?.date, 32) ? { date: STR(meta.date, 32) } : {}),
    ...(seasons?.length ? { seasons } : {}),
    ...(episodes?.length ? { episodes } : {}),
    ...(folderSeasons?.length ? { folderSeasons } : {}),
    ...(folderEpisodes?.length ? { folderEpisodes } : {}),
    ...(LIST(meta?.editions, 80)?.length ? { editions: LIST(meta.editions, 80) } : {}),
    // Task 460 — special tags channel. enrichMeta §8c parses meta.specialTags
    // (PROPER/REPACK/IMAX/IMAX Enhanced/B&W/…) but the adapter never mapped
    // it, so {stream.specialTags} rendered EMPTY on every real card while the
    // UI preview (which stamps the sample directly) showed it — the exact
    // "other addon shows the tags, ours doesn't" report. Same cap as the
    // preview shared mapper (120).
    ...(STR(meta?.specialTags, 120) ? { specialTags: STR(meta.specialTags, 120) } : {}),
    // Task 460 — the Task-137 tokens the palette advertises were never fed on
    // real cards (adapter mapping + engine registry both missing): the tokens
    // degraded to {invalid_expression} on every real render. Gap-fill only.
    ...(STR(meta?.bitDepth, 16) ? { bitDepth: STR(meta.bitDepth, 16) } : {}),
    ...(STR(meta?.resolutionLabel, 24) ? { resolutionLabel: STR(meta.resolutionLabel, 24) } : {}),
    ...(STR(meta?.subSource, 80) ? { subSource: STR(meta.subSource, 80) } : {}),
    // Task 460 — badge channel: the badge-engine's ordered hit list
    // (meta.badgeList) and its render string (meta.badges). The formatter's
    // {stream.badges}/{stream.badgeList} tokens render them; absent config →
    // absent fields → tokens render empty (honest void, no fabrication).
    ...(LIST(meta?.badgeList, 64)?.length ? { badgeList: LIST(meta.badgeList, 64) } : {}),
    ...(STR(meta?.badges, 400) ? { badges: STR(meta.badges, 400) } : {}),
    ...(BOOL(meta?.regraded) != null ? { regraded: BOOL(meta.regraded) } : {}),
    ...(BOOL(meta?.repack) != null ? { repack: BOOL(meta.repack) } : {}),
    ...(BOOL(meta?.proper) != null ? { proper: BOOL(meta.proper) } : {}),
    ...(BOOL(meta?.uncensored) != null ? { uncensored: BOOL(meta.uncensored) } : {}),
    // Task 524: {stream.remastered} was a REGISTERED token (fields.js) that
    // could never render true — the adapter never mapped meta.remastered and
    // base.js hardcoded the parse value to null. §8c now stamps the bool;
    // this mapping feeds parsedFile.remastered; base.js reads it.
    ...(BOOL(meta?.remastered) != null ? { remastered: BOOL(meta.remastered) } : {}),
    ...(BOOL(meta?.unrated) != null ? { unrated: BOOL(meta.unrated) } : {}),
    ...(BOOL(meta?.upscaled) != null ? { upscaled: BOOL(meta.upscaled) } : {}),
    ...(BOOL(meta?.hasChapters) != null ? { hasChapters: BOOL(meta.hasChapters) } : {}),
    ...(BOOL(meta?.seasonPack) != null ? { seasonPack: BOOL(meta.seasonPack) } : {}),
    ...(STR(meta?.streamingPlatform, 80) ? { network: STR(meta.streamingPlatform, 80) } : {}),
    ...(STR(meta?.site, 120) ? { site: STR(meta.site, 120) } : {}),
    ...(STR(meta?.format, 16) ? { container: STR(meta.format, 16).replace(/^\./, '') } : {}),
  };

  const stream = {
    id: 'phoenix',
    ...(proxied != null ? { proxied } : {}),
    addon: {
      // Reference law (docs: "{addon.name} — Display name of the addon"; the
      // addon that PROVIDED this stream, per card). Our sources (4KHDHub,
      // NxSHA, HDHub4u…) are that provider — meta.sourceLabel is the same
      // per-stream slot the reference fills with the queried addon's name
      // (fetcher.ts: allAddons = addons.map(addon => addon.name)). The
      // instance name (ADDON_NAME → {config.addonName}) is only the fallback
      // for cards that carry no source attribution.
      name: STR(meta?.sourceLabel, 120) || STR(extras.addonName, 120) || 'PhoeniX',
      preset: { type: extras.addon?.presetId ? String(extras.addon.presetId).slice(0, 120) : 'phoenix' },
      manifestUrl: extras.addon?.manifestUrl ? String(extras.addon.manifestUrl).slice(0, 2000) : undefined,
    },
    parsedFile,
    ...(STR(meta?.message, 300) ? { message: STR(meta.message, 300) } : {}),
    ...(STR(meta?.regexMatched, 120) ? { regexMatched: { name: STR(meta.regexMatched, 120), index: 0 } } : {}),
    ...(LIST(meta?.rankedRegexMatched, 120)?.length ? { rankedRegexesMatched: LIST(meta.rankedRegexMatched, 120) } : {}),
    ...(regexScore != null ? { regexScore } : {}),
    ...(STR(meta?.seMatched, 120) ? { streamExpressionMatched: { name: STR(meta.seMatched, 120), index: 0 } } : {}),
    ...(LIST(meta?.rseMatched, 120)?.length ? { rankedStreamExpressionsMatched: LIST(meta.rseMatched, 120) } : {}),
    ...(seScore != null ? { streamExpressionScore: seScore } : {}),
    ...(NUM(meta?.bytes) > 0 ? { size: NUM(meta.bytes) } : {}),
    ...(NUM(meta?.folderSize) > 0 ? { folderSize: NUM(meta.folderSize) } : {}),
    type,
    // Task 370: the derived server identity — the SAME value the wire layer
    // stamps into behaviorHints.indexer, so {stream.indexer} renders it
    // (Task 370 law). Task 542: suppressed when it IS the source's own
    // label — the Task-526 wire law, one derivation, two surfaces, no
    // drift (see rawIndexer above).
    ...(indexerValue ? { indexer: indexerValue } : {}),
    ...(ageHours != null ? { age: ageHours } : {}),
    torrent: {
      ...(STR(meta?.infoHash, 64) ? { infoHash: STR(meta.infoHash, 64) } : {}),
      ...(NUM(meta?.seeders) != null && NUM(meta.seeders) >= 0 ? { seeders: NUM(meta.seeders) } : {}),
      ...(BOOL(meta?.private) != null ? { private: BOOL(meta.private) } : { private: false }),
      ...(BOOL(meta?.freeleech) != null ? { freeleech: BOOL(meta.freeleech) } : {}),
    },
    ...(BOOL(meta?.library) != null ? { library: BOOL(meta.library) } : { library: false }),
    ...(BOOL(meta?.preloading) != null ? { preloading: BOOL(meta.preloading) } : {}),
    ...(BOOL(meta?.idMatched) != null ? { idMatched: BOOL(meta.idMatched) } : {}),
    ...(BOOL(meta?.seadex) != null || BOOL(meta?.seadexBest) != null
      ? { seadex: { isSeadex: BOOL(meta.seadex) ?? false, isBest: BOOL(meta.seadexBest) ?? false } }
      : {}),
    // Task 515 — the release-file name channel. NO source stamps
    // meta.filename (Task 505 attached the raw release text as
    // meta.releaseName), so {stream.filename} — the channel the owner's
    // badge-format regexes ({stream.filename::~b.and.w[...]}) test against —
    // rendered EMPTY on every real card while the canary batteries (which
    // set meta.filename by hand, task506_prod_noir) stayed green. Fall back
    // to the releaseName channel: the same raw text, same cap, nothing
    // invented — sources that carry neither keep the honest void.
    // Task 542 — REFERENCE getFilename PARITY on the formatter channel. The
    // wire has carried the Task-526 third arm (the card's OWN emoji-trimmed
    // title text) since 1.9.326 — AIOStreams getFilename
    // (parser/streams.ts) derives a filename from the stream's own text
    // when the addon stamped none — but the ADAPTER stopped at
    // releaseName, so cards whose only release text is the page title
    // (Aether's gateway legs stamp no file_name) rendered NO
    // {stream.filename} line in ANY template while the SAME card's
    // behaviorHints.filename carried the text — the owner's "the formatting
    // templates doesn't have that streams full titles" (2026-11-13). Same
    // derivation byte-for-byte as the wire's derivedTitleFilename, same
    // 300 cap, nothing invented.
    ...(STR(meta?.filename, 300)
      ? { filename: STR(meta.filename, 300) }
      : STR(meta?.releaseName, 300)
        ? { filename: STR(meta.releaseName, 300) }
        : titleFilename
          ? { filename: STR(titleFilename, 300) }
          : {}),
    ...(STR(meta?.folderName, 300) ? { folderName: STR(meta.folderName, 300) } : {}),
    ...(extras.service && STR(extras.service.id, 40) ? { service: { id: STR(extras.service.id, 40), cached: BOOL(extras.service.cached) ?? false } } : {}),
    ...(durationMs != null ? { duration: durationMs } : {}),
    ...(bitrateBps != null ? { bitrate: bitrateBps } : {}),
    ...(extras.url ? { url: urlStr } : {}),
  };
  return stream;
}

/** Season/episode derived from a series request id (`tt…:S:E`). */
function requestSeasonEpisode(extras) {
  const requestType = extras.requestType === 'series' ? 'series' : extras.requestType === 'movie' ? 'movie' : undefined;
  let season = Number.isFinite(extras.requestSeason) ? extras.requestSeason : undefined;
  let episode = Number.isFinite(extras.requestEpisode) ? extras.requestEpisode : undefined;
  if (season === undefined && episode === undefined && requestType === 'series' && typeof extras.requestId === 'string') {
    const parts = extras.requestId.split(':');
    const s = parseInt(parts[1], 10);
    const e = parseInt(parts[2], 10);
    if (Number.isFinite(s)) season = s;
    if (Number.isFinite(e)) episode = e;
  }
  return { requestType, season, episode };
}

/**
 * Build the reference's FormatterContext from the request-level metadata
 * bundle (catalogueMeta on real cards, the scenario editor's metadata tab in
 * previews) + the request identity.
 */
export function toFormatterContext(meta, extras = {}) {
  const mo = meta && typeof meta === 'object' ? meta : {};
  const { requestType, season, episode } = requestSeasonEpisode(extras);
  const mdType = mo.type === 'movie' || mo.type === 'series' ? mo.type : requestType;
  const isAnime = BOOL(mo.isAnime) ?? false;
  const ctx = {
    userData: extras.userData ?? { addonName: STR(extras.addonName, 120) || 'PhoeniX' },
    addonName: STR(extras.addonName, 120) || 'PhoeniX',
    type: mdType,
    isAnime,
    queryType: mdType ? (isAnime ? `anime.${mdType}` : mdType) : undefined,
    season,
    episode,
    ...(STR(mo.title, 300) ? { title: STR(mo.title, 300) } : {}),
    ...(LIST(mo.titles, 200)?.length ? { titles: LIST(mo.titles, 200) } : {}),
    ...(NUM(mo.year) != null ? { year: NUM(mo.year) } : {}),
    ...(NUM(mo.yearEnd) != null ? { yearEnd: NUM(mo.yearEnd) } : {}),
    ...(NUM(mo.runtime) != null ? { runtime: NUM(mo.runtime) } : {}),
    ...(NUM(mo.episodeRuntime) != null ? { episodeRuntime: NUM(mo.episodeRuntime) } : {}),
    ...(LIST(mo.genres, 60)?.length ? { genres: LIST(mo.genres, 60) } : {}),
    ...(NUM(mo.absoluteEpisode) != null ? { absoluteEpisode: NUM(mo.absoluteEpisode) } : {}),
    ...(NUM(mo.relativeAbsoluteEpisode) != null ? { relativeAbsoluteEpisode: NUM(mo.relativeAbsoluteEpisode) } : {}),
    ...(STR(mo.originalLanguage, 40) ? { originalLanguage: STR(mo.originalLanguage, 40) } : {}),
    ...(STR(mo.country, 8) ? { country: STR(mo.country, 8) } : {}),
    ...(LIST(mo.episodeTitles, 200)?.length ? { episodeTitles: LIST(mo.episodeTitles, 200) } : {}),
    ...(NUM(mo.latestSeason) != null ? { latestSeason: NUM(mo.latestSeason) } : {}),
    ...(NUM(mo.daysSinceRelease) != null ? { daysSinceRelease: NUM(mo.daysSinceRelease) } : {}),
    ...(NUM(mo.daysSinceFirstAired) != null ? { daysSinceFirstAired: NUM(mo.daysSinceFirstAired) } : {}),
    ...(NUM(mo.daysSinceLastAired) != null ? { daysSinceLastAired: NUM(mo.daysSinceLastAired) } : {}),
    ...(BOOL(mo.hasNextEpisode) != null ? { hasNextEpisode: BOOL(mo.hasNextEpisode) } : {}),
    ...(NUM(mo.daysUntilNextEpisode) != null ? { daysUntilNextEpisode: NUM(mo.daysUntilNextEpisode) } : {}),
    ...(NUM(mo.anilistId) != null ? { anilistId: NUM(mo.anilistId) } : {}),
    ...(NUM(mo.malId) != null ? { malId: NUM(mo.malId) } : {}),
    ...(BOOL(mo.hasSeaDex) != null ? { hasSeaDex: BOOL(mo.hasSeaDex) } : {}),
    ...(NUM(extras.maxRegexScore) > 0 ? { maxRegexScore: NUM(extras.maxRegexScore) } : {}),
    ...(NUM(extras.maxSeScore) > 0 ? { maxSeScore: NUM(extras.maxSeScore) } : {}),
  };
  return ctx;
}

/**
 * Build the reference's userData preference lists from OUR configured lists.
 * The engine unions preferred+required+included and de-duplicates, so passing
 * each configured list as `preferred*` reproduces our list exactly.
 */
export function toUserData(extras = {}) {
  const uIn = extras.user && typeof extras.user === 'object' ? extras.user : {};
  const ac = extras.config && typeof extras.config === 'object' ? extras.config : {};
  const fromList = (v) => (Array.isArray(v) && v.length ? v.map((i) => String(i).slice(0, 80)) : []);
  // docs: {user.resolutions} = the configured resolution whitelist; real
  // installs ride the NORMALIZED config (cfg.heights), raw res_* keys are the
  // legacy fallback (Task 371 sweep law). Task 521: the Unknown tier rides
  // too — cfg.unknownHeights === 'keep' appends 'unknown' to the preference
  // list; the legacy raw fallback grows the five new res_* keys.
  const userResolutions = (Array.isArray(ac?.heights) && ac.heights.length
    ? ac.heights.map((h) => `${Number(h)}p`)
    : [['res_2160', '2160p'], ['res_1440', '1440p'], ['res_1080', '1080p'], ['res_720', '720p'], ['res_576', '576p'], ['res_480', '480p'], ['res_360', '360p'], ['res_240', '240p'], ['res_144', '144p']]
      .filter(([key]) => ac[key] === 'on' || ac[key] === true)
      .map(([, label]) => label));
  if (ac?.unknownHeights === 'keep') userResolutions.push('unknown');
  // the configured-languages channel on real installs is the subtitle
  // language preference (Task 371); scenario lists win when present.
  const configuredLangs = Array.isArray(ac?.subPrimaryLangs) && ac.subPrimaryLangs.length
    ? ac.subPrimaryLangs.map((c) => String(c).slice(0, 12)).slice(0, 16)
    : [];
  const userData = {
    addonName: STR(extras.addonName, 120) || 'PhoeniX',
    preferredLanguages: fromList(uIn.languages).length ? fromList(uIn.languages) : configuredLangs,
    preferredSubtitles: fromList(uIn.subtitles),
    preferredResolutions: fromList(uIn.resolutions).length ? fromList(uIn.resolutions) : userResolutions,
    preferredQualities: fromList(uIn.qualities),
    preferredVisualTags: fromList(uIn.visualTags),
    preferredAudioTags: fromList(uIn.audioTags),
    preferredAudioChannels: fromList(uIn.audioChannels),
    preferredEncodes: fromList(uIn.encodes),
    preferredStreamTypes: fromList(uIn.streamTypes),
    preferredReleaseGroups: fromList(uIn.releaseGroups),
    preferredKeywords: fromList(uIn.keywords),
  };
  return userData;
}

/**
 * One formatter instance per template pair (the engine's static LRU makes
 * repeat construction cheap). This is the exact CustomFormatter the
 * reference's createFormatter builds for `formatter.id === 'custom'`.
 */
export function createCustomFormatter(nameTemplate, descriptionTemplate, formatterContext) {
  return new CustomFormatter(nameTemplate ?? '', descriptionTemplate ?? '', formatterContext);
}

export { BaseFormatter, CustomFormatter };
