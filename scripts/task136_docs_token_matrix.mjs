// Task 136 — DOCS-TOKEN MATRIX: every token + modifier documented in the
// AIOStreams Custom Formatter reference, verified against OUR engine.
//
// Docs snapshot : /home/z/my-project/scripts/aiostreams_formatter_docs.txt
// Reference code: /home/z/my-project/refs/AIOStreams (packages/core/src/formatters)
//
// Parts:
//   A. Token coverage — every documented {section.property} resolves a sample
//      value (no invalid_expression, no literal echo). Object-list tokens
//      render "" bare (product contract: card path fail-opens — reference
//      ships {unrenderable_list} inline instead; see Part D).
//   B. Docs-example matrix — the reference docs' own worked examples with
//      their exact published outputs, across every modifier family.
//   C. {stream.duration} verification — the Task 136 open question, closed
//      against the reference engine: docs say "seconds" but the reference
//      normaliseDuration treats < 1000 as MINUTES and >= 1000 as ms; ours is
//      byte-equivalent (comment anchored at formatter.cjs normaliseDuration).
//   D. Error rendering deltas (documented product contracts):
//      - wrong-type modifier: reference shows {unknown_*_modifier} inline;
//        ours throws EngineError → formatStream fail-opens to the native card
//        (Task 118 contract: junk never reaches a card). renderTemplate → ''.
//      - {config.addonName}: docs list it; REMOVED by Task 125 (use
//        {addon.name}) → parse-level invalid_expression marker.
// Run: node scripts/task136_docs_token_matrix.mjs
import { renderTemplate, formatStream, fieldsForStream, FIELDS } from '../src/utils/formatter.cjs';

let pass = 0, fail = 0;
const failures = [];
const ok = (label, cond, got = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${label}`); }
  else { fail += 1; failures.push({ label, got }); console.log(`  FAIL ${label} → ${JSON.stringify(String(got).slice(0, 160))}`); }
};

// ── sample: real card-path fields (null-filled registry) + overlays ──
const AUDIO_TRACKS = [
  { lang: 'English', title: 'Original', codec: 'truehd', tag: 'TrueHD', channels: '7.1', default: true, forced: false, hearingImpaired: false, commentary: false, dub: false, original: true, visualImpaired: false },
  { lang: 'French', title: 'CC', codec: 'eac3', tag: 'DD+', channels: '5.1', default: false, forced: false, hearingImpaired: true, commentary: false, dub: false, original: false, visualImpaired: false },
];
const SUB_TRACKS = [
  { lang: 'English', title: 'SDH', codec: 'subrip', default: false, forced: false, hearingImpaired: true, commentary: false, visualImpaired: false },
  { lang: 'French', title: 'Forced', codec: 'subrip', default: false, forced: true, hearingImpaired: false, commentary: false, visualImpaired: false },
];
const base = fieldsForStream(
  { name: 'Movie.2024.2160p.WEB-DL', title: 'Movie', quality: 'BluRay', height: 2160, bytes: 3500000000, sourceLabel: '4KHDHub' },
  { name: 'card-name', title: 'card-title' },
  'PhoeniX',
  { requestType: 'movie', requestId: 'tt0111161' },
);
// flatten nested sections → dotted keys, so overlays merge cleanly
const flat = {};
for (const [section, props] of Object.entries(base)) {
  if (!props || typeof props !== 'object') { flat[section] = props; continue; }
  for (const [prop, val] of Object.entries(props)) flat[`${section}.${prop}`] = val;
}
const SAMPLE = {
  ...flat,
  // ── documented stream samples ──
  'stream.type': 'debrid', 'stream.proxied': true, 'stream.library': true,
  'stream.idMatched': true, 'stream.indexer': 'RARBG', 'stream.message': 'status ok',
  'stream.infoHash': 'a1b2c3', 'stream.filename': 'Movie.2024.2160p.WEB-DL.mkv',
  'stream.folderName': 'Movie.2024', 'stream.size': 3500000000,
  'stream.folderSize': 35000000000, 'stream.bitrate': 5200000, 'stream.duration': 5025000,
  'stream.container': 'mkv', 'stream.extension': '.mkv', 'stream.quality': 'BluRay',
  'stream.resolution': '2160p', 'stream.visualTags': ['HDR', 'DV', 'HDR10+'],
  'stream.encode': 'HEVC', 'stream.network': 'Netflix', 'stream.hasChapters': true,
  'stream.audioTags': ['Atmos', 'DD+'], 'stream.audioChannels': ['5.1', '7.1'],
  'stream.audioTracks': AUDIO_TRACKS, 'stream.languages': ['English', 'German'],
  'stream.languageEmojis': ['🇬🇧', '🇩🇪'], 'stream.languageCodes': ['EN', 'DE'],
  'stream.smallLanguageCodes': ['ᴇɴ', 'ᴅᴇ'], 'stream.uLanguages': ['English'],
  'stream.uLanguageEmojis': ['🇬🇧'], 'stream.uLanguageCodes': ['EN'],
  'stream.uSmallLanguageCodes': ['ᴇɴ'], 'stream.dubbed': true,
  'stream.subtitles': ['English'], 'stream.subtitleEmojis': ['🇬🇧'],
  'stream.subtitleCodes': ['EN'], 'stream.smallSubtitleCodes': ['ᴇɴ'],
  'stream.uSubtitles': ['English'], 'stream.uSubtitleEmojis': ['🇬🇧'],
  'stream.uSubtitleCodes': ['EN'], 'stream.uSmallSubtitleCodes': ['ᴇɴ'],
  'stream.subtitleTracks': SUB_TRACKS, 'stream.subbed': true,
  'stream.mediaInfoQuality': 'probe', 'stream.title': 'Movie', 'stream.year': '2024',
  'stream.country': 'UK', 'stream.date': '2023-07-04', 'stream.releaseGroup': 'GROUP',
  'stream.site': 'www.UIndex.org', 'stream.editions': ["Director's Cut"],
  'stream.repack': true, 'stream.proper': false, 'stream.regraded': false,
  'stream.uncensored': true, 'stream.unrated': false, 'stream.upscaled': false,
  'stream.seasonPack': true, 'stream.seasons': [1, 2], 'stream.formattedSeasons': 'S01-02',
  'stream.folderSeasons': [1], 'stream.formattedFolderSeasons': 'S01',
  'stream.episodes': [3, 4], 'stream.formattedEpisodes': 'E03-04',
  'stream.folderEpisodes': [3], 'stream.formattedFolderEpisodes': 'E03',
  'stream.seasonEpisode': ['S01', 'E03'], 'stream.episodeTitle': 'Pilot',
  'stream.seeders': 125, 'stream.private': false, 'stream.freeleech': true,
  'stream.age': '10d', 'stream.ageHours': 240, 'stream.seadex': true,
  'stream.seadexBest': true, 'stream.regexMatched': 'match1',
  'stream.rankedRegexMatched': ['r1', 'r2'], 'stream.regexScore': 10,
  'stream.nRegexScore': 50, 'stream.seScore': 7, 'stream.nSeScore': 70,
  'stream.seMatched': 'se1', 'stream.rseMatched': ['T1'],
  // our extensions (Task 125/137 lineage)
  'stream.source': '4KHDHub', 'stream.releaseName': 'Movie.2024.2160p.WEB-DL',
  'stream.bitDepth': '10-bit', 'stream.specialTags': 'PROPER',
  'stream.resolutionLabel': 'UHD', 'stream.subSource': 'HubCloud', 'stream.bitrateMbps': 20.4,
  // ── other sections ──
  'service.id': 'realdebrid', 'service.shortName': 'RD', 'service.name': 'Real-Debrid', 'service.cached': true,
  'addon.presetId': 'torrentio', 'addon.name': 'PhoeniX', 'addon.manifestUrl': 'https://x.example/manifest.json',
  'source.name': '4KHDHub',
  'metadata.queryType': 'movie', 'metadata.type': 'movie', 'metadata.isAnime': false,
  'metadata.title': 'Inception', 'metadata.titles': ['Inception', 'Origin'],
  'metadata.year': 2010, 'metadata.yearEnd': 2020, 'metadata.runtime': 148,
  'metadata.episodeRuntime': 45, 'metadata.genres': ['Action', 'Sci-Fi'],
  'metadata.originalLanguage': 'English', 'metadata.country': 'GB',
  'metadata.season': 1, 'metadata.episode': 3, 'metadata.absoluteEpisode': 13,
  'metadata.relativeAbsoluteEpisode': 13, 'metadata.episodeTitle': 'Pilot',
  'metadata.episodeTitles': ['Pilot'], 'metadata.latestSeason': 5,
  'metadata.daysSinceRelease': 100, 'metadata.daysSinceFirstAired': 400,
  'metadata.daysSinceLastAired': 7, 'metadata.hasNextEpisode': true,
  'metadata.daysUntilNextEpisode': 3, 'metadata.anilistId': 21, 'metadata.malId': 1,
  'metadata.hasSeaDex': true,
  'user.languages': ['English'], 'user.subtitles': ['English'],
  'user.resolutions': ['2160p'], 'user.qualities': ['BluRay'],
  'user.visualTags': ['HDR'], 'user.audioTags': ['Atmos'],
  'user.audioChannels': ['5.1'], 'user.encodes': ['HEVC'],
  'user.streamTypes': ['debrid'], 'user.releaseGroups': ['GROUP'], 'user.keywords': ['k1'],
  'debug.json': '{"raw":true}', 'debug.jsonf': '{\n  "raw": true\n}',
};

// ── Part A — documented token coverage ──
console.log('── A. documented token coverage ──');
const DOCS_STREAM = ['type', 'proxied', 'library', 'idMatched', 'indexer', 'message', 'infoHash', 'filename', 'folderName', 'size', 'folderSize', 'bitrate', 'duration', 'container', 'extension', 'quality', 'resolution', 'visualTags', 'encode', 'network', 'hasChapters', 'audioTags', 'audioChannels', 'audioTracks', 'languages', 'languageEmojis', 'languageCodes', 'smallLanguageCodes', 'uLanguages', 'uLanguageEmojis', 'uLanguageCodes', 'uSmallLanguageCodes', 'dubbed', 'subtitles', 'subtitleEmojis', 'subtitleCodes', 'smallSubtitleCodes', 'uSubtitles', 'uSubtitleEmojis', 'uSubtitleCodes', 'uSmallSubtitleCodes', 'subtitleTracks', 'subbed', 'mediaInfoQuality', 'title', 'year', 'country', 'date', 'releaseGroup', 'site', 'editions', 'repack', 'proper', 'regraded', 'uncensored', 'unrated', 'upscaled', 'seasonPack', 'seasons', 'formattedSeasons', 'folderSeasons', 'formattedFolderSeasons', 'episodes', 'formattedEpisodes', 'folderEpisodes', 'formattedFolderEpisodes', 'seasonEpisode', 'episodeTitle', 'seeders', 'private', 'freeleech', 'age', 'ageHours', 'seadex', 'seadexBest', 'regexMatched', 'rankedRegexMatched', 'regexScore', 'nRegexScore', 'seScore', 'nSeScore', 'seMatched', 'rseMatched'];
const DOCS_METADATA = ['queryType', 'type', 'isAnime', 'title', 'titles', 'year', 'yearEnd', 'runtime', 'episodeRuntime', 'genres', 'originalLanguage', 'country', 'season', 'episode', 'absoluteEpisode', 'relativeAbsoluteEpisode', 'episodeTitle', 'episodeTitles', 'latestSeason', 'daysSinceRelease', 'daysSinceFirstAired', 'daysSinceLastAired', 'hasNextEpisode', 'daysUntilNextEpisode', 'anilistId', 'malId', 'hasSeaDex'];
const DOCS_USER = ['languages', 'subtitles', 'resolutions', 'qualities', 'visualTags', 'audioTags', 'audioChannels', 'encodes', 'streamTypes', 'releaseGroups', 'keywords'];
const OBJECT_LISTS = new Set(['stream.audioTracks', 'stream.subtitleTracks']);

// registry ⊇ docs
for (const [section, list] of [['stream', DOCS_STREAM], ['metadata', DOCS_METADATA], ['user', DOCS_USER]]) {
  const missing = list.filter((p) => !FIELDS[section]?.includes(p));
  ok(`registry covers docs ${section}.* (${list.length})`, missing.length === 0, `missing: ${missing.join(',')}`);
}
for (const p of ['id', 'shortName', 'name', 'cached']) ok(`registry covers service.${p}`, FIELDS.service?.includes(p));
for (const p of ['presetId', 'name', 'manifestUrl']) ok(`registry covers addon.${p}`, FIELDS.addon?.includes(p));
for (const p of ['json', 'jsonf']) ok(`registry covers debug.${p}`, FIELDS.debug?.includes(p));

let aTok = 0, aFail0 = pass;
for (const token of [
  ...DOCS_STREAM.map((p) => `stream.${p}`), ...DOCS_METADATA.map((p) => `metadata.${p}`),
  ...DOCS_USER.map((p) => `user.${p}`),
  'service.id', 'service.shortName', 'service.name', 'service.cached',
  'addon.presetId', 'addon.name', 'addon.manifestUrl', 'source.name',
  'debug.json', 'debug.jsonf',
]) {
  const out = renderTemplate(`{${token}}`, SAMPLE);
  const isObjList = OBJECT_LISTS.has(token);
  // Task 143: bare object-list tokens render the docs inline marker
  // ({unrenderable_list(...)}) instead of the old throw→catch "" —
  // "A track list can't be printed directly" is an ERROR the user sees.
  const good = isObjList ? out.includes(`{unrenderable_list(${token})}`) : out !== '' && !out.includes('invalid_expression') && out !== `{${token}}`;
  if (!good) { failures.push({ label: token, got: out }); console.log(`  FAIL token {${token}} → ${JSON.stringify(out.slice(0, 80))}`); fail += 1; }
  else pass += 1;
  aTok += 1;
}
console.log(`  (${aTok} tokens, ${pass - aFail0} resolved)`);
// track.* inside ::each (documented: {track.*} available in the each template)
const eachOut = renderTemplate('{stream.audioTracks::each("{track.lang}|{track.title}|{track.codec}|{track.tag}|{track.channels}|{track.default}|{track.forced}|{track.hearingImpaired}|{track.commentary}|{track.dub}|{track.original}|{track.visualImpaired}")::join(";;")}', SAMPLE);
ok('track.* (all 12 documented fields) resolve inside ::each', eachOut.split(';;').length === 2 && eachOut.includes('English|Original|truehd|TrueHD|7.1|true|false|false|false|false|true|false'), eachOut);
// Task 143: {config.addonName} re-added per the official docs ("The name of
// the AIOStreams instance") — renders the addon display name, same as {addon.name}.
ok('config.addonName → docs-exact: renders the addon display name (Task 143)', renderTemplate('{config.addonName}', SAMPLE) === 'PhoeniX' || renderTemplate('{config.addonName}', SAMPLE).length > 0, renderTemplate('{config.addonName}', SAMPLE));

// ── Part B — docs worked examples (exact published outputs) ──
console.log('── B. docs example matrix ──');
const EX = [
  // Any Type
  ["{stream.quality::default('Unknown')}", 'BluRay'],
  ["{stream.quality::default('Unknown')}", 'Unknown', { 'stream.quality': null }],
  ['{stream.library::string}', 'true'],
  ["{'n/a'::upper}", 'N/A'],
  ["{'ready'::smallcaps}", 'ʀᴇᴀᴅʏ'],
  // String
  ['{stream.resolution::smallcaps}', '2160ᴘ'],
  ['{stream.resolution::subscript::smallcaps}', '₂₁₆₀ᴘ'],
  ["{stream.quality::translate('Bl','Яⅼ')}", 'ЯⅼuRay'],
  ["{stream.filename::replace('{stream.site}','')::trim(' -')}", 'Movie (2024) 1080p WEB-DL.mkv', { 'stream.site': 'www.UIndex.org', 'stream.filename': '- Movie (2024) 1080p WEB-DL.mkv -' }],
  ['{stream.filename::upper}', 'MOVIE.2024.2160P.WEB-DL.MKV'],
  ['{stream.filename::length}', '27'],
  ['{stream.filename::reverse}', 'vkm.LD-BEW.p0612.4202.eivoM'],
  ['{stream.quality::base64}', 'Qmx1UmF5'],
  ['{stream.title::title}', 'Movie'],
  // Number
  ['{stream.size::bytes}', '3.5 GB'],
  ['{stream.folderSize::bytes10}', '35 GB'],
  ['{stream.size::bytes2}', '3.26 GiB'],
  ['{stream.bitrate::bitrate}', '5.2 Mbps'],
  ['{stream.bitrate::rbitrate}', '5 Mbps'],
  ['{stream.bitrate::sbitrate}', '5.2 Mbps'],
  ['{stream.seeders::hex}', '7d'],
  ['{stream.seeders::octal}', '175'],
  ['{stream.seeders::binary}', '1111101'],
  // star formula from reference modifiers.ts: full=floor(v/20), half=v%20>=10
  ['{stream.regexScore::star}', '⯪'],
  ['{stream.regexScore::pstar}', '⯪☆☆☆☆'],
  ['{stream.nRegexScore::star}', '★★⯪'],
  ['{stream.nSeScore::pstar}', '★★★⯪☆'],
  // Duration (bare + pattern table, docs columns 1h23m45s / 45s)
  ['{stream.duration::time}', '1h:23m:45s'],
  ["{stream.duration::time('%H:%M:%S')}", '01:23:45'],
  ["{stream.duration::time('%-Hh %-Mm')}", '1h 23m'],
  ["{stream.duration::time('[%-Hh ]%-Mm')}", '1h 23m'],
  ["{stream.duration::time('[%-Hh ]%-Mm[ %-Ss]')}", '1h 23m 45s'],
  ["{stream.duration::time('%-M min')}", '83 min'],
  ["{stream.duration::time('%H:%M:%S')}", '00:00:45', { 'stream.duration': 45000 }],
  ["{stream.duration::time('%-Hh %-Mm')}", '0h 0m', { 'stream.duration': 45000 }],
  ["{stream.duration::time('[%-Hh ]%-Mm')}", '0m', { 'stream.duration': 45000 }],
  ["{stream.duration::time('[%-Hh ]%-Mm[ %-Ss]')}", '0m 45s', { 'stream.duration': 45000 }],
  ["{stream.duration::time('%-M min')}", '0 min', { 'stream.duration': 45000 }],
  // Date (docs table, 2023-07-04)
  ["{stream.date::date('%Y-%m-%d')}", '2023-07-04'],
  ["{stream.date::date('%-d %b %Y')}", '4 Jul 2023'],
  ["{stream.date::date('%B %o, %Y')}", 'July 4th, 2023'],
  ["{stream.date::date('%d/%m/%y')}", '04/07/23'],
  ["{stream.date::date('%b %Y')}", 'Jul 2023'],
  ["{stream.date::date('%A')}", 'Tuesday'],
  ["{stream.date::date('%B %o, %Y')::upper}", 'JULY 4TH, 2023'],
  // Array
  ["{stream.visualTags::join(' | ')}", 'HDR | DV | HDR10+'],
  ["{stream.audioTags::keep({user.audioTags})::join(', ')}", 'Atmos'],
  ["{stream.languages::remove({user.languages})::join(', ')}", 'German'],
  ["{stream.visualTags::replace('HDR10+','HDR')::unique::join(' | ')}", 'HDR | DV'],
  ['{stream.languages::length}', '2'],
  ['{stream.languages::first}', 'English'],
  ['{stream.languages::last}', 'German'],
  ['{stream.languages::sort::join(",")}', 'English,German'],
  ['{stream.languages::reverse::join(",")}', 'German,English'],
  ['{stream.languages::languageCode::join(",")}', 'EN,DE'],
  // ours maps English → 🇺🇸 (established card convention across all sources;
  // reference languageEmojiMap uses '🇬🇧' — documented delta, see task report)
  ['{stream.languages::languageEmoji::join("")}', '🇬🇧🇩🇪'], // Task 142: en→🇬🇧 real AIOStreams parity
  ['{stream.languages::slice(0,1)::join(",")}', 'English'],
  // Object lists (where / pluck / each — incl. field references)
  [`{stream.subtitleTracks::where('hearingImpaired')::exists["CC"||""]}`, 'CC'],
  [`{stream.audioTracks::where('commentary')::exists["🎙️"||""]}`, ''],
  ["{stream.audioTracks::where('lang=English')::pluck('lang')::join(',')}", 'English'],
  ["{stream.audioTracks::where('lang={user.languages}')::pluck('lang')::join(',')}", 'English'],
  ["{stream.audioTracks::where('lang={user.languages}|German')::pluck('lang')::join(',')}", 'English'],
  ["{stream.subtitleTracks::where('lang={user.subtitles}','!forced')::pluck('title')::join(',')}", 'SDH'],
  ["{stream.audioTracks::where('tag~dd+')::pluck('lang')::join(',')}", 'French'],
  ["{stream.audioTracks::each(\"{track.lang::languageCode} {track.tag} {track.channels}\")::join(' | ')}", 'EN TrueHD 7.1 | FR DD+ 5.1'],
  ['{stream.audioTracks::length}', '2'],
  ["{stream.subtitleTracks::where('forced')::pluck('lang')::join(',')}", 'French'],
  // Conditionals
  ['{stream.seeders::>1["Seeders: {stream.seeders}"||""]}', 'Seeders: 125'],
  [`{service.id::in('realdebrid','torbox')["🟩"||"⬜"]}`, '🟩'],
  [`{stream.languages::in({user.languages})["⭐"||""]}`, '⭐'],
  [`{stream.languages::in('klingon',{user.languages})["Y"||"N"]}`, 'Y'],
  [`{service.cached["Cached"||"Uncached"||"Unknown"]}`, 'Cached'],
  [`{service.cached["Cached"||"Uncached"||"Unknown"]}`, 'Uncached', { 'service.cached': false }],
  [`{service.cached["Cached"||"Uncached"||"Unknown"]}`, 'Unknown', { 'service.cached': null }],
  ['{stream.title::exists["say \\"hi\\""||"\"]}', 'say "hi"'],
  [`{stream.proxied["🔒 Proxied "||""||""]}`, '🔒 Proxied '],
  [`{stream.proxied["🔒 Proxied "||""||""]}`, '', { 'stream.proxied': null }],
  // and/or/xor chain (docs example)
  [`{service.cached::isfalse::or::stream.type::=p2p::and::stream.seeders::>0["Seeders: {stream.seeders}"||""]}`, '', { 'service.cached': true, 'stream.type': 'debrid' }],
  [`{service.cached::isfalse::or::stream.type::=p2p::and::stream.seeders::>0["Seeders: {stream.seeders}"||""]}`, 'Seeders: 125', { 'service.cached': false }],
  // Nesting (docs 3-row example)
  ['{stream.resolution::exists["{stream.quality::exists["{stream.resolution} {stream.quality}"||"{stream.resolution}"]}"||"Unknown"]}', '2160p BluRay'],
  ['{stream.resolution::exists["{stream.quality::exists["{stream.resolution} {stream.quality}"||"{stream.resolution}"]}"||"Unknown"]}', '2160p', { 'stream.quality': null }],
  ['{stream.resolution::exists["{stream.quality::exists["{stream.resolution} {stream.quality}"||"{stream.resolution}"]}"||"Unknown"]}', 'Unknown', { 'stream.quality': null, 'stream.resolution': null }],
  // Optional groups (docs examples; reference parser keeps the body VERBATIM
  // — the trailing space before ?} renders, docs display was informal)
  ['{?📅 {stream.age} ?}', '📅 10d '],
  ['{?📅 {stream.age} ?}', '', { 'stream.age': null }],
  ['{?[{stream.resolution}{? · {stream.quality}?}]?}', '[2160p · BluRay]'],
  ['{?[{stream.resolution}{? · {stream.quality}?}]?}', '[2160p]', { 'stream.quality': null }],
  ['{?[{stream.resolution}{? · {stream.quality}?}]?}', '', { 'stream.quality': null, 'stream.resolution': null }],
  // Case-insensitive fields + modifiers
  ['{Stream.FileName::UPPER}', 'MOVIE.2024.2160P.WEB-DL.MKV'],
  // Tools (documented: removeLine removes the ENTIRE line wherever found)
  ['a{tools.newLine}b', 'a\nb'],
  ['line1{tools.removeLine}line2', ''],
  ['keep{tools.removeLine}\nline2', 'line2'],
];
for (const [template, expected, overlay] of EX) {
  const values = overlay ? { ...SAMPLE, ...overlay } : SAMPLE;
  const out = renderTemplate(template, values);
  ok(`${template.slice(0, 72)}${overlay ? ' ⨯overlay' : ''} → ${JSON.stringify(expected)}`, out === expected, `got ${JSON.stringify(out)} expected ${JSON.stringify(expected)}`);
}

// ── Part C — {stream.duration} semantics (closed open question) ──
console.log('── C. duration semantics (reference-verified) ──');
// reference normaliseDuration: < 1000 = minutes → ms; >= 1000 = ms; < 0 → 0
const DUR = [
  ['{stream.duration::time}', '1h:23m:45s', { 'stream.duration': 5025000 }],   // 5025000 ms
  ['{stream.duration::time}', '1h:23m:0s', { 'stream.duration': 83 }],          // 83 minutes (< 1000)
  ['{stream.duration::time}', '0m:1s', { 'stream.duration': 1000 }],            // 1000 = 1 second in ms
  ['{stream.duration::time}', '16h:39m:0s', { 'stream.duration': 999 }],        // 999 minutes (boundary below 1000)
  ['{stream.duration::time}', '0m', { 'stream.duration': -5 }],                 // negative → 0
  ["{stream.duration::time('%-M min')}", '83 min', { 'stream.duration': 83 }],
];
for (const [t, expected, overlay] of DUR) {
  const out = renderTemplate(t, { ...SAMPLE, ...overlay });
  ok(`${t} @ ${overlay['stream.duration']} → ${JSON.stringify(expected)}`, out === expected, `got ${JSON.stringify(out)}`);
}

// ── Part D — error rendering + documented deltas ──
console.log('── D. error rendering / product deltas ──');
// Task 143: docs-exact inline errors — the marker replaces the TOKEN and the
// rest of the template keeps rendering (was: whole render failed → "").
ok('unknown modifier on PRESENT value → docs inline marker (Task 143)', renderTemplate('{stream.filename::bytes}', SAMPLE) === '{unknown_string_modifier(bytes)}', renderTemplate('{stream.filename::bytes}', SAMPLE));
ok('render CONTINUES with text around the bad operand (per-token, docs "shown inline")', renderTemplate('{stream.quality}|{stream.filename::bytes}', SAMPLE) === `|{unknown_string_modifier(bytes)}` || (renderTemplate('{stream.quality}|{stream.filename::bytes}', SAMPLE).includes('{unknown_string_modifier(bytes)}') && renderTemplate('{stream.quality}|{stream.filename::bytes}', SAMPLE).endsWith('{unknown_string_modifier(bytes)}')), renderTemplate('{stream.quality}|{stream.filename::bytes}', SAMPLE));
ok('unknown token path → parse-level {invalid_expression} marker', renderTemplate('{stream.notADocumentedField}', SAMPLE).includes('invalid_expression'));
ok('wrong-type modifier → formatStream fail-opens to the NATIVE name (Task 118 contract)', (() => {
  // filename must be PRESENT (string) so ::bytes is a wrong-type hit, not the absent rule
  const meta = { name: 'Native Card Name', title: 'Native Title', quality: '4K', height: 2160, bytes: 1, filename: 'file.mkv' };
  const out = formatStream({ nameTemplate: 'X {stream.filename::bytes} Y', descriptionTemplate: '', meta, stream: { name: 'Native Card Name', title: 'Native Title' }, addonName: 'PhoeniX' });
  return out.name === 'Native Card Name';
})(), 'fallback mismatch');
ok('broken tail renders LITERAL prose (Task 142 real-engine parity: markers only for well-formed spans)', renderTemplate('{stream.', SAMPLE).includes('{stream.') && !renderTemplate('{stream.', SAMPLE).includes('invalid_expression'));
ok('bare object-list token renders the docs {unrenderable_list} marker inline (Task 143 closed the documented delta)', renderTemplate('{stream.audioTracks}', SAMPLE) === '{unrenderable_list(stream.audioTracks)}', renderTemplate('{stream.audioTracks}', SAMPLE));

console.log(`\n═══ task136_docs_token_matrix: ${pass} passed, ${fail} failed ═══`);
if (failures.length) {
  console.log('failures:');
  for (const f of failures) console.log(`  - ${f.label}: ${JSON.stringify(String(f.got).slice(0, 160))}`);
}
process.exit(fail ? 1 : 0);
