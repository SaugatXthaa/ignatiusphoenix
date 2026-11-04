// src/utils/formatterPreviewShared.cjs — Task 374: the editor-preview sample set, the
// default pass-through pair, the preview display tidy and the sample NORMALISER
// family moved VERBATIM out of index.js so the browser bundle
// (public/formatter-engine.js) renders byte-identical previews client-side.
// The server endpoint requires the same module — one source of truth, no drift.

// Task 382: the Default pair is EMPTY — under the REAL AIOStreams engine
// (src/utils/aioformatter) "Default" means no custom templates: both preview
// paths route empty templates to the native card builders (Task 102 law),
// and the old pass-through pair's PhoeniX-only tokens would render
// {invalid_expression(...)} markers (the same-to-same error law). The
// migration helper for stored legacy pairs lives in cardFormatHelpers.cjs.
const FORMATTER_DEFAULTS = { name: '', description: '' };
// Editor-tab samples — mirrored on the reference page's preview-input richness
// (service + filename + size + seeders + indexer + age + duration), so
// templates that read those fields (Torrentio/TorBox/GDrive class) render
// FULL cards instead of mostly-empty ones. stream.name/title stay native —
// they feed the Default pass-through preview and the template path's
// stream text (byte-exact with real cards).
// Task 138: every sample also carries the Task 137 real-metadata fields
// (bitDepth / specialTags / resolutionLabel / subSource / bandwidth) —
// without them {stream.bitDepth} & co. rendered EMPTY in the editor preview
// (the user's "new formatting tokens show nothing" report). Values mirror
// what the real probe/parser produces for such streams; samples without a
// given fact omit it so conditional rendering still demonstrates absence.
const FORMATTER_SAMPLES = [
  {
    label: '4K Remux',
    meta: { height: 2160, bytes: 51_611_776_512, folderSize: 51_611_776_512, sourceLabel: '4KHDHub', serverName: '10Gbps', countryCodes: ['en', 'hi'], format: 'mp4', title: 'Dune Part Two', year: '2024', sourceType: 'BluRay Remux', codec: 'HEVC', audioCodec: 'TrueHD', audioChannels: '5.1', hdr: 'Dolby Vision,HDR10+', releaseGroup: 'FRAM', filename: 'Dune.Part.Two.2024.2160p.BluRay.Remux.HEVC.DV.HDR10.TrueHD.5.1-GROUP.mkv', folderName: 'Dune.Part.Two.2024.2160p.BluRay.Remux.HEVC.DV.HDR10.TrueHD.5.1-GROUP', indexer: 'RARBG', seeders: 125, age: '10d', duration: 9_120_000, bitDepth: '10-bit', specialTags: 'IMAX', resolutionLabel: 'UHD', subSource: '10Gbps', bandwidth: 20_400_000 },
    stream: { name: '🐦‍🔥 PhoeniX · 4K · 4KHDHub · 10Gbps', title: 'Dune Part Two · 2024 · HDR · DTS-HD MA 5.1 · 48.1 GB' },
    service: { id: 'realdebrid', cached: true },
    url: 'https://dl.example.com/Dune.Part.Two.2024.2160p.BluRay.Remux.HEVC.mkv', requestType: 'movie', requestId: 'tt15239678',
  },
  {
    label: '1080p Web-DL',
    meta: { height: 1080, bytes: 3_221_225_472, folderSize: 3_221_225_472, sourceLabel: 'HDHub4u', serverName: '', countryCodes: ['hi', 'en'], format: 'mp4', title: 'The Batman', year: '2022', sourceType: 'WebDL', codec: 'AVC', audioCodec: 'DD+', audioChannels: '5.1', releaseGroup: 'HDHub4u', filename: 'The.Batman.2022.1080p.WEB-DL.DD5.1.H.264-HDHub4u.mp4', folderName: 'The.Batman.2022.1080p.WEB-DL.DD5.1.H.264-HDHub4u', indexer: 'RARBG', seeders: 42, age: '2d', duration: 10_800_000, bitDepth: '8-bit', resolutionLabel: 'FHD', bandwidth: 9_600_000 },
    stream: { name: '🐦‍🔥 PhoeniX · 1080p · HDHub4u', title: 'The Batman · 2022 · WEB-DL · DD5.1 · 3.0 GB' },
    service: { id: 'realdebrid', cached: true },
    url: 'https://cdn.example/The.Batman.2022.1080p.WEB-DL.mp4', requestType: 'movie', requestId: 'tt1877830',
  },
  {
    label: '1440p QHD',
    meta: { height: 1440, bytes: 7_032_530_944, folderSize: 7_032_530_944, sourceLabel: 'VidLink', serverName: '', countryCodes: ['en'], format: 'hls', title: 'Interstellar', year: '2014', sourceType: 'WebDL', codec: 'x264', hdr: 'HDR', audioCodec: 'AAC', audioChannels: '5.1', filename: 'Interstellar.2014.1440p.WEB-DL.AAC.H.264-GROUP.mkv', folderName: 'Interstellar.2014.1440p.WEB-DL.AAC.H.264-GROUP', duration: 10_200_000, bitDepth: '10-bit', bandwidth: 12_000_000 },
    stream: { name: '🐦‍🔥 PhoeniX · 1440p · VidLink', title: 'Interstellar · 2014 · WEB-DL · 6.5 GB' },
    url: 'https://addon.example/proxy?url=https%3A%2F%2Fcdn.example%2Finter.m3u8', requestType: 'movie', requestId: 'tt0816692',
  },
  {
    label: 'HLS Anime',
    meta: { height: 1080, bytes: 1_400_000_000, folderSize: 33_600_000_000, sourceLabel: 'HiAnime', serverName: 'MegaPlay', countryCodes: ['ja', 'en'], format: 'hls', title: 'Sousou no Frieren', sourceType: 'WebDL', codec: 'HEVC', audioCodec: 'AAC', audioChannels: '2.0', filename: '[SubsPlease] Sousou.no.Frieren.S02E01.1080p.WEB-DL.AAC.HEVC-GROUP.mkv', folderName: '[SubsPlease] Sousou no Frieren (01-24) (1080p)', indexer: 'NyaaSi', seeders: 320, age: '6h', duration: 1_440_000, bitDepth: '10-bit', subSource: 'MegaPlay', bandwidth: 8_200_000 },
    stream: { name: '🐦‍🔥 PhoeniX · 1080p · HiAnime · MegaPlay', title: 'Sousou no Frieren · S2E1 · Sub+Dub' },
    service: { id: 'realdebrid', cached: true },
    url: 'https://addon.example/proxy?url=https%3A%2F%2Fcdn.example%2Ffrieren.m3u8', requestType: 'series', requestId: 'tt209867:2:1',
  },
];

// Task 101: scenario-driven preview — the configure UI can send fully
// editable scenario inputs (AIOStreams-style "Preview" tab) instead of the
// built-in samples. Every field is validated/coerced against exactly what
// fieldsForStream reads; malformed entries are dropped, and if nothing valid
// remains the built-in samples render (same fail-open contract as the engine).
function previewString(value, cap) {
  if (value == null) return '';
  const out = String(value).trim();
  return out.slice(0, cap);
}
function previewNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}
function previewCodes(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((c) => {
      // Task 108: the UI's buildScenarioSample sends subtitle tracks as
      // objects ({ lang: 'en' }) while legacy/built-in samples send plain
      // strings. Stringifying the object produced "[object Object]", which
      // the regex below discarded — so {stream.subtitles},
      // {stream.subtitleEmojis}, {stream.uSmallSubtitleCodes} & friends were
      // permanently empty in previews no matter what the user typed into
      // "Subtitle languages". Unwrap both shapes.
      if (c && typeof c === 'object') c = c.lang ?? c.code ?? c.id ?? '';
      return previewString(c, 12).toLowerCase();
    })
    .filter((c) => c && /^[a-z][a-z-]{1,11}$/.test(c))
    .slice(0, 8);
}
function previewBool(value) {
  return typeof value === 'boolean' ? value : false;
}
function previewList(value, itemCap = 120, maxItems = 8) {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => previewString(v, itemCap))
    .filter(Boolean)
    .slice(0, maxItems);
}
// Task 143: track[] scenario validation ({stream.audioTracks} /
// {stream.subtitleTracks}) — same shape the engine's pvTrack keeps: registry
// string fields capped, flag booleans strict, junk items dropped.
const PREVIEW_TRACK_STRING_FIELDS = ['lang', 'title', 'codec', 'tag', 'channels'];
const PREVIEW_TRACK_BOOL_FIELDS = ['default', 'forced', 'hearingImpaired', 'commentary', 'dub', 'original', 'visualImpaired'];
function previewTrackList(value, maxItems = 16) {
  if (!Array.isArray(value)) return undefined;
  const items = [];
  for (const raw of value.slice(0, maxItems)) {
    // Task 372: real sources stamp string[] language names — map each to
    // its {lang} object so preview samples match real-card shapes (the
    // formatter's pvTrackList applies the same law).
    const track = typeof raw === 'string' ? { lang: raw } : raw;
    if (!track || typeof track !== 'object' || Array.isArray(track)) continue;
    const t = {};
    for (const f of PREVIEW_TRACK_STRING_FIELDS) {
      const s = previewString(track[f], 80);
      if (s) t[f] = s;
    }
    const tags = Array.isArray(track.tags)
      ? [...new Set(track.tags.map((x) => (typeof x === 'string' ? x.trim().slice(0, 40) : '')).filter(Boolean))].slice(0, 8)
      : [];
    if (tags.length) t.tags = tags;
    for (const f of PREVIEW_TRACK_BOOL_FIELDS) if (track[f] === true) t[f] = true;
    if (Object.keys(t).length) items.push(t);
  }
  return items.length ? items : undefined;
}
// Task 143: {user.*} scenario lists — the docs' configured-list surface
// ("each the union of its preferred, required and included values").
function previewUserLists(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const keys = ['languages', 'subtitles', 'resolutions', 'qualities', 'visualTags', 'audioTags', 'audioChannels', 'encodes', 'streamTypes', 'releaseGroups', 'keywords'];
  const out = {};
  for (const key of keys) {
    const list = previewList(value[key], 80, 16);
    if (list.length) out[key] = list;
  }
  return Object.keys(out).length ? out : undefined;
}
// Task 143: number[] scenario fields ({stream.seasons}/{stream.episodes}/…)
function previewNumberList(value, maxItems = 16) {
  if (!Array.isArray(value)) return undefined;
  const items = value.map((v) => Number(v)).filter((n) => Number.isFinite(n)).map((n) => Math.floor(n));
  return items.length ? items.slice(0, maxItems) : undefined;
}
// Preview display tidy — template groups whose fields are absent collapse to
// empty strings but leave their surrounding newlines behind, so cards could
// open with 2-3 BLANK lines (the "just gaps" look) or carry trailing blanks.
// Real-card rendering is untouched; this only shapes preview text: strip
// leading/trailing blank lines, collapse runs of blank lines to one.
function tidyPreviewText(value) {
  return String(value ?? '')
    .replace(/^[\s\n]+/, '')
    .replace(/[\s\n]+$/, '')
    .replace(/(?:[ \t]*\n\s*\n)[ \t\n]*/g, '\n\n');
}
// Scenario stream types + services (mirrors utils/formatter.cjs SCENARIO_*)
const PREVIEW_STREAM_TYPES = new Set([
  'p2p', 'live', 'stremio-usenet', 'archive', 'usenet', 'debrid', 'http',
  'external', 'youtube', 'error', 'statistic', 'info',
]);
const PREVIEW_SERVICES = new Set([
  'realdebrid', 'alldebrid', 'premiumize', 'debridlink', 'torbox',
  'easynews', 'offcloud', 'easydebrid',
]);
function normalisePreviewSample(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const metaIn = typeof raw.meta === 'object' && raw.meta ? raw.meta : {};
  const label = previewString(raw.label, 60) || 'Scenario';
  const meta = {
    height: Math.min(previewNumber(metaIn.height), 4320),
    bytes: previewNumber(metaIn.bytes),
    bandwidth: previewNumber(metaIn.bandwidth),
    title: previewString(metaIn.title, 300),
    sourceLabel: previewString(metaIn.sourceLabel, 60),
    serverName: previewString(metaIn.serverName, 60),
    // Task 216→385: the identity-chain fields the ADAPTER consumes —
    // sourceLabel maps to parsedStream.addon.name ({addon.name}); the
    // extractor/server labels feed the derived {stream.indexer} chain.
    // (The pre-382 engine's {stream.server} token is retired; these sample
    // fields are adapter inputs, not engine tokens.)
    extractorLabel: previewString(metaIn.extractorLabel, 120),
    provider: previewString(metaIn.provider, 120),
    streamingPlatform: previewString(metaIn.streamingPlatform, 60),
    sourceType: previewString(metaIn.sourceType, 60),
    format: previewString(metaIn.format, 12),
    codec: previewString(metaIn.codec, 24),
    audioCodec: previewString(metaIn.audioCodec, 24),
    audioChannels: previewString(metaIn.audioChannels, 12),
    hdr: previewString(metaIn.hdr, 60),
    releaseGroup: previewString(metaIn.releaseGroup, 60),
    countryCodes: previewCodes(metaIn.countryCodes),
    subtitles: previewCodes(metaIn.subtitles).map((c) => ({ lang: c })),
    // Task 103: scenario surface — every field the preview exposes flows to
    // the engine; unknown/hostile values collapse to safe defaults.
    filename: previewString(metaIn.filename, 300),
    folderName: previewString(metaIn.folderName, 300),
    folderSize: previewNumber(metaIn.folderSize),
    indexer: previewString(metaIn.indexer, 120),
    seeders: Math.floor(previewNumber(metaIn.seeders)),
    age: previewString(metaIn.age, 24),
    duration: previewNumber(metaIn.duration),
    message: previewString(metaIn.message, 300),
    infoHash: previewString(metaIn.infoHash, 64),
    // Task 137: real-metadata tokens the engine now exposes — flow through
    // the preview scenario surface the same way every other field does.
    bitDepth: previewString(metaIn.bitDepth, 24),
    specialTags: previewString(metaIn.specialTags, 120),
    resolutionLabel: previewString(metaIn.resolutionLabel, 12),
    subSource: previewString(metaIn.subSource, 60),
    // Task 460 — badge channel: the scenario editor can stamp the same
    // badgeList the engine produces on real cards (badgeEngine.cjs).
    badgeList: previewList(metaIn.badgeList, 60, 64).length ? previewList(metaIn.badgeList, 60, 64) : undefined,
    badges: previewString(metaIn.badges, 400),
    year: typeof metaIn.year === 'number' && Number.isFinite(metaIn.year) ? metaIn.year : previewString(metaIn.year, 20),
    streamType: PREVIEW_STREAM_TYPES.has(metaIn.streamType) ? metaIn.streamType : '',
    // boolean only when the client actually sent one — absent keeps the
    // engine's URL-derived proxied detection (legacy built-in samples)
    proxied: typeof metaIn.proxied === 'boolean' ? metaIn.proxied : undefined,
    library: previewBool(metaIn.library),
    private: previewBool(metaIn.private),
    freeleech: previewBool(metaIn.freeleech),
    preloading: previewBool(metaIn.preloading),
    regexMatched: previewString(metaIn.regexMatched, 120),
    rankedRegexMatched: previewList(metaIn.rankedRegexMatched),
    regexScore: Math.floor(Number(metaIn.regexScore) || 0),
    maxRegexScore: Math.floor(Number(metaIn.maxRegexScore) || 0),
    seMatched: previewString(metaIn.seMatched, 120),
    rseMatched: previewList(metaIn.rseMatched),
    seScore: Math.floor(Number(metaIn.seScore) || 0),
    maxSeScore: Math.floor(Number(metaIn.maxSeScore) || 0),
    seadex: previewBool(metaIn.seadex),
    seadexBest: previewBool(metaIn.seadexBest),
    // Task 143: track[] scenario surface — the docs' ::where/::pluck/::each
    // examples need probed-shape tracks; nothing here touches real cards.
    audioTracks: previewTrackList(metaIn.audioTracks),
    subtitleTracks: previewTrackList(metaIn.subtitleTracks),
    // Task 143: docs Release / Season-Episode scenario surface
    site: previewString(metaIn.site, 120),
    country: previewString(metaIn.country, 40),
    date: previewString(metaIn.date, 32),
    episodeTitle: previewString(metaIn.episodeTitle, 200),
    editions: previewList(metaIn.editions, 80),
    edition: previewString(metaIn.edition, 80),
    remastered: previewBool(metaIn.remastered),
    regraded: previewBool(metaIn.regraded),
    repack: previewBool(metaIn.repack),
    proper: previewBool(metaIn.proper),
    uncensored: previewBool(metaIn.uncensored),
    unrated: previewBool(metaIn.unrated),
    upscaled: previewBool(metaIn.upscaled),
    hasChapters: previewBool(metaIn.hasChapters),
    idMatched: previewBool(metaIn.idMatched),
    seasonPack: previewBool(metaIn.seasonPack),
    seasons: previewNumberList(metaIn.seasons),
    formattedSeasons: previewString(metaIn.formattedSeasons, 40),
    folderSeasons: previewNumberList(metaIn.folderSeasons),
    formattedFolderSeasons: previewString(metaIn.formattedFolderSeasons, 40),
    episodes: previewNumberList(metaIn.episodes),
    formattedEpisodes: previewString(metaIn.formattedEpisodes, 40),
    folderEpisodes: previewNumberList(metaIn.folderEpisodes),
    formattedFolderEpisodes: previewString(metaIn.formattedFolderEpisodes, 40),
    seasonEpisode: previewList(metaIn.seasonEpisode, 12),
  };
  const streamIn = typeof raw.stream === 'object' && raw.stream ? raw.stream : {};
  const svcIn = typeof raw.service === 'object' && raw.service ? raw.service : null;
  const addonIn = typeof raw.addon === 'object' && raw.addon ? raw.addon : {};
  const mdIn = typeof raw.metadata === 'object' && raw.metadata ? raw.metadata : {};
  const userIn = previewUserLists(raw.user);
  const sample = {
    label,
    meta,
    stream: {
      name: previewString(streamIn.name, 300),
      title: previewString(streamIn.title, 300),
    },
    url: previewString(raw.url, 2000),
    requestType: raw.requestType === 'series' ? 'series' : 'movie',
    requestId: previewString(raw.requestId, 60),
    addonName: previewString(raw.addonName, 120),
    service: svcIn && PREVIEW_SERVICES.has(previewString(svcIn.id, 40))
      ? { id: previewString(svcIn.id, 40), cached: previewBool(svcIn.cached) }
      : null,
    addon: {
      presetId: previewString(addonIn.presetId, 120),
      manifestUrl: previewString(addonIn.manifestUrl, 2000),
    },
    // Task 143: docs user lists ride the scenario sample
    user: userIn || null,
    metadata: {
      type: mdIn.type === 'series' ? 'series' : mdIn.type === 'movie' ? 'movie' : '',
      isAnime: previewBool(mdIn.isAnime),
      title: previewString(mdIn.title, 300),
      titles: previewList(mdIn.titles),
      year: Math.floor(Number(mdIn.year)) || 0,
      yearEnd: Math.floor(Number(mdIn.yearEnd)) || 0,
      season: mdIn.season != null && Number.isFinite(Number(mdIn.season)) ? Math.floor(Number(mdIn.season)) : null,
      episode: mdIn.episode != null && Number.isFinite(Number(mdIn.episode)) ? Math.floor(Number(mdIn.episode)) : null,
      episodeTitles: previewList(mdIn.episodeTitles, 200),
      genres: previewList(mdIn.genres, 60),
      runtime: Math.floor(Number(mdIn.runtime)) || 0,
      episodeRuntime: Math.floor(Number(mdIn.episodeRuntime)) || 0,
      absoluteEpisode: mdIn.absoluteEpisode != null && Number.isFinite(Number(mdIn.absoluteEpisode)) ? Math.floor(Number(mdIn.absoluteEpisode)) : null,
      relativeAbsoluteEpisode: mdIn.relativeAbsoluteEpisode != null && Number.isFinite(Number(mdIn.relativeAbsoluteEpisode)) ? Math.floor(Number(mdIn.relativeAbsoluteEpisode)) : null,
      originalLanguage: previewString(mdIn.originalLanguage, 40),
      country: previewString(mdIn.country, 8),
      latestSeason: Math.floor(Number(mdIn.latestSeason)) || 0,
      daysSinceRelease: Math.floor(Number(mdIn.daysSinceRelease)) || 0,
      daysSinceFirstAired: Math.floor(Number(mdIn.daysSinceFirstAired)) || 0,
      daysSinceLastAired: Math.floor(Number(mdIn.daysSinceLastAired)) || 0,
      hasNextEpisode: previewBool(mdIn.hasNextEpisode),
      daysUntilNextEpisode: Math.floor(Number(mdIn.daysUntilNextEpisode)) || 0,
      anilistId: Math.floor(Number(mdIn.anilistId)) || 0,
      malId: Math.floor(Number(mdIn.malId)) || 0,
      hasSeaDex: previewBool(mdIn.hasSeaDex),
    },
  };
  // Task 375 (hunt P2): the old sanity gate NULLED samples with no display
  // text at all, so a user who cleared every scenario field watched the
  // Preview tab silently swap to the 4 EDITOR sample cards while the dropdown
  // still said "Movie" — badge≠dropdown, the exact img_5290 confusion class.
  // An honestly-empty scenario card is better UX than an unrelated one, and
  // the empty-template native path still renders the PhoeniX name line for
  // it; payload caps (8 samples, 20KB templates) keep junk posts bounded.
  // The gate's removal rides the SHARED module, so bundle and endpoint stay
  // byte-equal (the differential battery pins the new law).
  // Task 138: the bitrate input documents "blank derives it from size and
  // duration" — actually implement that fallback so {stream.bitrate} /
  // {stream.bitrateMbps} render from the size+duration the user typed
  // instead of silently staying empty. Duration is engine ms (values < 1000
  // mean minutes per normaliseDuration); an explicit bandwidth (HLS manifest
  // fact) always wins. Nothing here touches real cards.
  if (!sample.meta.bandwidth && sample.meta.bytes > 0 && sample.meta.duration > 0) {
    const seconds = sample.meta.duration < 1000 ? sample.meta.duration * 60 : sample.meta.duration / 1000;
    if (seconds > 0) sample.meta.bandwidth = Math.round((sample.meta.bytes * 8) / seconds);
  }
  return sample;
}


module.exports = { FORMATTER_DEFAULTS, FORMATTER_SAMPLES, tidyPreviewText, normalisePreviewSample, previewString, previewList, previewTrackList, previewUserLists, previewNumberList, previewBool, PREVIEW_STREAM_TYPES, PREVIEW_SERVICES };
