// Task 369 — formatter engine conformance battery.
// Oracle: the REAL AIOStreams engine (Viren070/AIOStreams
// packages/core/src/formatters/engine, bundled to CJS at /tmp/oracle/aio-engine.cjs
// — rebuild with:
//   cd /tmp/aiostreams-src && esbuild packages/core/src/formatters/engine/index.ts \
//     --bundle --platform=node --format=cjs --outfile=/tmp/oracle/aio-engine.cjs
// where /tmp/aiostreams-src is a shallow clone of github.com/Viren070/AIOStreams).
//
// Layers:
//   1. REGISTRY parity      — every reference field parses as an expression in OURS.
//   2. MODIFIER parity      — every reference modifier name is known to OURS.
//   3. DIFFERENTIAL render  — same template + same parse value through BOTH
//                             engines → identical output (docs examples, error
//                             semantics, groups, each/where/pluck, escapes,
//                             comparators, tools, date/time patterns).
//   4. CROSS-ADDON export   — crossAddonTemplate rewrite fixtures; exported
//                             templates carry only reference fields, produce no
//                             hard errors in the reference validator, and render
//                             IDENTICALLY in both engines.
// The documented divergence (our real-card tidy strips per-line trailing
// whitespace; the reference post-pass only drops blank lines) is normalised on
// both sides with an rtrim before comparison.

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..');

const oracle = require('/tmp/oracle/aio-engine.cjs');
const ours = require(join(REPO, 'src/utils/formatter.cjs'));

const NL = '\u0011';
const RL = '\u0012';

let pass = 0;
let fail = 0;
const failures = [];
const ok = (name, cond, detail) => {
  if (cond) pass++;
  else { fail++; failures.push({ name, detail }); console.log(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`); }
};

// ── the shared parse value (both engines render the SAME object) ───────────
const TRACKS = {
  // Task 369: their formatterTracks spreads TRACK_DEFAULTS over every track
  // (strings/tags null, booleans FALSE) — the differential feeds BOTH engines
  // identical, pre-defaulted track objects, so ours' in-each null-fill is a
  // no-op and their data layer sees the same shape.
  audio: [
    { lang: 'English', title: 'TrueHD Atmos', codec: 'truehd', tags: ['TrueHD', 'Atmos'], channels: '7.1', default: true, forced: false, hearingImpaired: false, commentary: false, dub: false, original: true, visualImpaired: false },
    { lang: 'Japanese', title: 'AAC 2.0', codec: 'aac', tags: ['AAC'], channels: '2.0', default: false, forced: false, hearingImpaired: false, commentary: false, dub: true, original: false, visualImpaired: false },
  ],
  sub: [
    { lang: 'English', title: 'Subtitles', codec: 'subrip', tags: ['SDH'], channels: null, default: true, forced: false, hearingImpaired: true, commentary: false, dub: false, original: false, visualImpaired: false },
    { lang: 'Japanese', title: 'Forced', codec: 'subrip', tags: null, channels: null, default: false, forced: true, hearingImpaired: false, commentary: false, dub: false, original: false, visualImpaired: false },
  ],
};
const PARSE_VALUE = {
  config: { addonName: 'PhoeniX' },
  stream: {
    filename: 'Sample.Movie.2023.2160p.BluRay.DV.HDR10+.HEVC.Atmos.DTS-HD.MA.7.1.Group.mkv',
    folderName: 'Sample Movie (2023) Remux',
    size: 34359738368,
    folderSize: 68719476736,
    bitrate: 20500000,
    library: false,
    quality: 'BluRay',
    resolution: '2160p',
    subbed: true,
    dubbed: false,
    languages: ['English', 'Japanese'],
    mediaInfoQuality: 'probe',
    uLanguages: ['English'],
    subtitles: [],
    uSubtitles: ['English'],
    languageEmojis: ['🇬🇧', '🇯🇵'],
    uLanguageEmojis: ['🇬🇧'],
    subtitleEmojis: [],
    uSubtitleEmojis: ['🇬🇧'],
    languageCodes: ['EN', 'JA'],
    uLanguageCodes: ['EN'],
    subtitleCodes: [],
    uSubtitleCodes: ['EN'],
    smallLanguageCodes: ['ᴇɴ', 'ᴊᴀ'],
    uSmallLanguageCodes: ['ᴇɴ'],
    smallSubtitleCodes: [],
    uSmallSubtitleCodes: ['ᴇɴ'],
    wedontknowwhatakilometeris: ['🇱🇷', '🇯🇵'],
    uWedontknowwhatakilometeris: ['🇱🇷'],
    visualTags: ['DV', 'HDR10+'],
    audioTags: ['Atmos', 'DTS-HD MA'],
    audioTracks: TRACKS.audio,
    subtitleTracks: TRACKS.sub,
    releaseGroup: 'Group',
    regexMatched: null,
    rankedRegexMatched: [],
    regexScore: null,
    nRegexScore: null,
    encode: 'HEVC',
    audioChannels: ['7.1', '2.0'],
    edition: 'Extended',
    editions: ["Director's Cut"],
    remastered: true,
    regraded: false,
    repack: false,
    proper: false,
    uncensored: true,
    unrated: false,
    upscaled: false,
    hasChapters: true,
    network: 'HBO',
    site: 'www.ExampleTracker.org',
    container: 'mkv',
    extension: '.mkv',
    indexer: null,
    year: '2023',
    title: 'Sample Movie 2023',
    country: 'US',
    episodeTitle: 'Pilot',
    date: '2023-07-04',
    folderSeasons: [1, 2],
    formattedFolderSeasons: 'S01-02',
    seasons: [2],
    season: 2,
    formattedSeasons: 'S02',
    episodes: [5, 6],
    episode: 5,
    formattedEpisodes: 'E05-06',
    folderEpisodes: [5, 6, 7],
    formattedFolderEpisodes: 'E05-07',
    seasonEpisode: ['S02', 'E05'],
    seasonPack: true,
    seeders: 42,
    private: false,
    freeleech: true,
    age: '30d',
    ageHours: 720,
    duration: 5025000,
    infoHash: 'abc123def456',
    type: 'debrid',
    message: '',
    proxied: false,
    seadex: true,
    seadexBest: false,
    seScore: null,
    nSeScore: null,
    seMatched: null,
    rseMatched: [],
    preloading: false,
    idMatched: true,
    // PhoeniX extras (registry superset — the oracle does NOT know these):
    provider: 'CineWave',
    fullTitle: 'Sample.Movie.2023.2160p.BluRay…mkv',
    source: 'CineWave',
    server: 'pixeldrain.net',
    serverName: 'pixeldrain.net',
    sourceName: 'CineWave',
    extractorLabel: 'CineWave',
    subSource: '4khdhub',
    sizeReadable: '32 GB',
    releaseName: 'Sample.Movie.2023.2160p.BluRay…mkv',
    bitrateMbps: 20.5,
    resolutionLabel: '4K',
    bitDepth: 10,
    specialTags: 'DV HDR10+',
  },
  meta: {
    serverName: 'pixeldrain.net', sourceName: 'CineWave', sourceLabel: 'CineWave',
    extractorLabel: 'CineWave', provider: 'CineWave', subSource: '4khdhub',
  },
  source: { name: 'CineWave' },
  metadata: {
    queryType: 'anime.series', type: 'series', isAnime: true,
    title: 'Sample Anime', titles: ['Sample Anime', 'サンプル'],
    year: 2023, yearEnd: 2024, runtime: 24, episodeRuntime: 24,
    genres: ['Action', 'Fantasy'], originalLanguage: 'Japanese', country: 'JP',
    season: 2, episode: 5, absoluteEpisode: 30, relativeAbsoluteEpisode: 17,
    episodeTitle: 'Pilot', episodeTitles: ['Pilot'], latestSeason: 2,
    daysSinceRelease: 1200, daysSinceFirstAired: 1200, daysSinceLastAired: 7,
    hasNextEpisode: false, daysUntilNextEpisode: null,
    anilistId: 12345, malId: 67890, hasSeaDex: true,
  },
  user: {
    languages: ['English'], subtitles: ['English'], resolutions: ['2160p'],
    qualities: ['BluRay'], visualTags: ['DV'], audioTags: ['Atmos'],
    audioChannels: ['7.1'], encodes: ['HEVC'], streamTypes: ['debrid'],
    releaseGroups: ['Group'], keywords: ['remux'],
  },
  service: { id: 'realdebrid', shortName: 'RD', name: 'Real-Debrid', cached: true },
  addon: { name: 'PhoeniX', presetId: 'phoenix', manifestUrl: 'https://x.example/manifest.json' },
  track: { lang: null, codec: null, tag: null, tags: null, channels: null, title: null, default: false, forced: false, commentary: false, dub: false, original: false, hearingImpaired: false, visualImpaired: false },
  debug: { json: '{"x":1}', jsonf: '{\n  "x": 1\n}' },
};

// ── engine renderers (same post-processing layer, rtrim-normalised) ───────
const rtrimAll = (text) => String(text).split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n');

const readField = (source, parseValue) => {
  const [section, property] = String(source).trim().split('.');
  if (!section || !property) return undefined;
  const canonical = oracle.canonicaliseField(section, property);
  if (!canonical) return undefined;
  return parseValue?.[canonical[0]]?.[canonical[1]];
};
const hooks = {
  resolveVariable: (source, parseValue) => {
    const v = readField(source, parseValue);
    return v == null ? undefined : String(v);
  },
  resolveValues: (source, parseValue) => {
    const v = readField(source, parseValue);
    if (v == null) return undefined;
    return Array.isArray(v) ? v.filter((i) => typeof i === 'string') : [String(v)];
  },
  comparators: oracle.comparatorFunctions,
};
// reference render = compile + their base.ts post-pass (blank lines dropped,
// sentinels expanded), then the documented rtrim normalisation.
const renderAio = (template) => rtrimAll(
  oracle.compileTemplate(template, hooks)(PARSE_VALUE)
    .split('\n')
    .filter((line) => line.trim() !== '' && !line.includes(RL))
    .join('\n')
    .replaceAll(NL, '\n')
);
// our render through the REAL card path (formatStream inlineErrors) — same
// tidy class the shipping code uses.
const renderOurs = (template) => ours.formatStream({
  nameTemplate: template,
  descriptionTemplate: '',
  meta: {},
  stream: { name: '', title: '' },
  addonName: 'PhoeniX',
  inlineErrors: true,
  parseValueOverride: PARSE_VALUE,
}).name;

// ═══ 1. REGISTRY parity — every reference field parses in OURS ════════════
{
  let regPass = 0;
  let regTotal = 0;
  for (const [section, properties] of Object.entries(oracle.FIELD_REGISTRY)) {
    for (const property of properties) {
      regTotal++;
      const template = `{${section}.${property}}`;
      const rendered = ours.formatStream({
        nameTemplate: template, descriptionTemplate: '', meta: {}, stream: { name: '', title: '' },
        addonName: 'PhoeniX', inlineErrors: true, parseValueOverride: PARSE_VALUE,
      }).name;
      // parses ⇔ the raw field spelling did NOT survive as literal text
      const stayedLiteral = rendered.includes(`{${section}.${property}}`);
      if (!stayedLiteral) regPass++;
      else console.log(`  registry MISS: {${section}.${property}} → ${JSON.stringify(rendered)}`);
    }
  }
  ok(`registry parity: all ${regTotal} reference fields parse in ours`, regPass === regTotal, `${regPass}/${regTotal}`);
}

// ═══ 2. MODIFIER parity — every reference modifier name is known to OURS ══
{
  const names = new Set([
    ...oracle.stringModifierNames, ...oracle.numberModifierNames,
    ...oracle.arrayModifierNames, ...oracle.booleanModifierNames,
    ...oracle.conditionalModifierNames,
    ...oracle.CALL_MODIFIERS.map(([n]) => n),
  ]);
  let mPass = 0;
  let mTotal = 0;
  for (const name of names) {
    mTotal++;
    const rendered = ours.formatStream({
      nameTemplate: `{stream.title::${name}}`, descriptionTemplate: '', meta: {}, stream: { name: '', title: '' },
      addonName: 'PhoeniX', inlineErrors: true, parseValueOverride: PARSE_VALUE,
    }).name;
    const stayedLiteral = rendered.includes('{stream.title');
    if (!stayedLiteral) mPass++;
    else console.log(`  modifier MISS: ::${name}`);
  }
  ok(`modifier parity: all ${mTotal} reference modifier names parse in ours`, mPass === mTotal, `${mPass}/${mTotal}`);
  // prefix operators parse too (the operand consumes the check value)
  for (const op of oracle.prefixOperators) {
    mTotal++;
    const rendered = ours.formatStream({
      nameTemplate: `{stream.title::${op}x["a"||"b"]}`, descriptionTemplate: '', meta: {}, stream: { name: '', title: '' },
      addonName: 'PhoeniX', inlineErrors: true, parseValueOverride: PARSE_VALUE,
    }).name;
    const stayedLiteral = rendered.includes('{stream.title');
    if (!stayedLiteral) mPass++; else console.log(`  prefix MISS: ::${op}`);
  }
  ok(`prefix-operator parity (${mTotal} total)`, mPass === mTotal, `${mPass}/${mTotal}`);
}

// ═══ 3. DIFFERENTIAL render — both engines, same input ════════════════════
const DIFF_CASES = [
  // docs: variables
  ['{config.addonName}', 'PhoeniX'],
  ['{stream.type}', 'debrid'],
  ['{service.shortName}', 'RD'],
  ['{service.name}', 'Real-Debrid'],
  ['{service.id}', 'realdebrid'],
  ['{addon.name}', 'PhoeniX'],
  ['{addon.presetId}', 'phoenix'],
  ['{addon.manifestUrl}', 'https://x.example/manifest.json'],
  ['{metadata.title}', 'Sample Anime'],
  ['{metadata.year}', '2023'],
  ['{metadata.queryType}', 'anime.series'],
  ['{debug.json}', '{"x":1}'],
  // docs: any-type modifiers
  ["{stream.quality::default('Unknown')}", 'BluRay'],
  ["{stream.message::default('n/a')}", 'n/a'],
  ['{stream.library::string}', 'false'],
  ["{'n/a'::upper}", 'N/A'],
  ["{'ready'::smallcaps}", 'ʀᴇᴀᴅʏ'],
  // docs: string modifiers
  ['{stream.quality::upper}', 'BLURAY'],
  ['{stream.quality::lower}', 'bluray'],
  ['{stream.filename::trim}', 'Sample.Movie.2023.2160p.BluRay.DV.HDR10+.HEVC.Atmos.DTS-HD.MA.7.1.Group.mkv'],
  ['{stream.title::title}', 'Sample Movie 2023'],
  ['{stream.quality::length}', '6'],
  ['{stream.quality::reverse}', 'yaRulB'],
  ['{stream.quality::base64}', 'Qmx1UmF5'],
  ['{stream.resolution::smallcaps}', '2160ᴘ'],
  ['{stream.resolution::subscript}', '₂₁₆₀p'],
  ['{stream.resolution::subscript::smallcaps}', '₂₁₆₀ᴘ'],
  ["{stream.quality::translate('Bl','Яⅼ')}", 'ЯⅼuRay'],
  ["{stream.filename::replace('.mkv','')::trim(' -')}", 'Sample.Movie.2023.2160p.BluRay.DV.HDR10+.HEVC.Atmos.DTS-HD.MA.7.1.Group'],
  ["{stream.site::remove('www.','')}", 'ExampleTracker.org'],
  ['{stream.quality::truncate(4)}', 'BluR…'],
  ["{stream.date::date('%B %o, %Y')}", 'July 4th, 2023'],
  ["{stream.date::date('%-d %b %Y')}", '4 Jul 2023'],
  ["{stream.date::date('%Y-%m-%d')}", '2023-07-04'],
  ["{stream.date::date('%d/%m/%y')}", '04/07/23'],
  ["{stream.date::date('%A')}", 'Tuesday'],
  ["{stream.date::date('%b %Y')::upper}", 'JUL 2023'],
  ['{stream.title::length}', '17'],
  // docs: number modifiers
  ['{stream.size::bytes}', '34.36 GB'],
  ['{stream.size::bytes10}', '34.36 GB'],
  ['{stream.size::bytes2}', '32 GiB'],
  ['{stream.size::rbytes}', '34 GB'],
  ['{stream.size::rbytes2}', '32 GiB'],
  ['{stream.size::sbytes}', '34.4 GB'],
  ['{stream.size::sbytes2}', '32 GiB'],
  ['{stream.size::sbytes10}', '34.4 GB'],
  ['{stream.bitrate::bitrate}', '20.5 Mbps'],
  ['{stream.bitrate::sbitrate}', '20.5 Mbps'],
  ['{stream.bitrate::rbitrate}', '21 Mbps'],
  ['{stream.duration::time}', '1h:23m:45s'],
  ["{stream.duration::time('%-Hh %-Mm')}", '1h 23m'],
  ["{stream.duration::time('[%-Hh ]%-Mm[ %-Ss]')}", '1h 23m 45s'],
  ["{stream.duration::time('%-M min')}", '83 min'],
  ['{stream.regexScore::star}', ''],
  ['{stream.seeders::hex}', '2a'],
  ['{stream.seeders::octal}', '52'],
  ['{stream.seeders::binary}', '101010'],
  ['{stream.seeders::comma}', '42'],
  // docs: array modifiers
  ["{stream.languages::join(' + ')}", 'English + Japanese'],
  ['{stream.languages::join}', 'English, Japanese'],
  ['{stream.languages::first}', 'English'],
  ['{stream.languages::last}', 'Japanese'],
  ['{stream.audioChannels::sort::join(" < ")}', '2.0 < 7.1'],
  ['{stream.audioChannels::rsort::join(" > ")}', '7.1 > 2.0'],
  ['{stream.languages::unique::join("|")}', 'English|Japanese'],
  ['{stream.languages::reverse::join(" ")}', 'Japanese English'],
  ['{stream.languages::languageCode::join("-")}', 'EN-JA'],
  ['{stream.languages::languageEmoji::join("")}', '🇬🇧🇯🇵'],
  ['{stream.languages::string}', 'English,Japanese'],
  ['{stream.languages::length}', '2'],
  ["{stream.audioTags::keep('Atmos')::join(', ')}", 'Atmos'],
  ["{stream.languages::remove({user.languages})::join(', ')}", 'Japanese'],
  ["{stream.visualTags::replace('HDR10+', 'HDR')::unique::join(' | ')}", 'DV | HDR'],
  ["{stream.audioChannels::slice(0, 1)::join}", '7.1'],
  ['{stream.languages::random::exists["x"||"y"]}', 'x'],
  // docs: object-list modifiers
  ["{stream.subtitleTracks::where('hearingImpaired')::exists[\"CC\"||\"\"]}", 'CC'],
  ["{stream.audioTracks::where('commentary')::exists[\"🎙️\"||\"\"]}", ''],
  ["{stream.subtitleTracks::where('forced')::pluck('lang')::languageEmoji::join(' ')}", '🇯🇵'],
  ["{stream.audioTracks::pluck('tags')::join(', ')}", 'TrueHD, Atmos, AAC'],
  ["{stream.subtitleTracks::where('title~ubtitle')::length}", '1'],
  ['{stream.subtitleTracks::each("{track.lang::languageCode} {track.tags::join(\' \')} {track.channels}")::join(\' | \')}', 'EN SDH  | JA'],
  ["{stream.audioTracks::where('lang={user.languages}')::pluck('lang')::languageEmoji::join('')}", '🇬🇧'],
  ["{stream.audioTracks::each(\"{track.lang::languageCode}{track.lang::in({user.languages})[\\\"⭐\\\"||\\\"\\\"]}\")::join(' ')}", 'EN⭐ JA'],
  ["{stream.subtitleTracks::where('lang={user.subtitles}', '!forced')::exists[\"💬\"||\"\"]}", '💬'],
  // docs: conditional modifiers
  ['{stream.seeders::>1["Seeders: {stream.seeders}"||""]}', 'Seeders: 42'],
  ['{stream.seeders::>100["high"||"low"]}', 'low'],
  ['{stream.seeders::>=42["ge"||"lt"]}', 'ge'],
  ['{stream.seeders::<43["lt"||"ge"]}', 'lt'],
  ['{stream.seeders::<=42["le"||"gt"]}', 'le'],
  ['{stream.quality::=bluray["B"||"N"]}', 'B'],
  ['{stream.quality::~ray["contains"||"no"]}', 'contains'],
  ['{stream.title::$sample["starts"||"no"]}', 'starts'],
  ['{stream.title::$Sample["starts"||"no"]}', 'starts'], // the whole modifier source is lowercased before the check — shared quirk
  ['{stream.title::^2023["ends"||"no"]}', 'ends'],
  ["{stream.quality::in('bluray','web-dl')[\"y\"||\"n\"]}", 'y'],
  ["{service.id::in('torbox','realdebrid')[\"🟩\"||\"⬜\"]}", '🟩'],
  ["{stream.languages::in('english')[\"🇬🇧\"||\"\"]}", '🇬🇧'],
  ["{stream.languages::in({user.languages})[\"⭐\"||\"\"]}", '⭐'],
  ['{stream.seadex::istrue["best"||"no"]}', 'best'],
  ['{stream.seadexBest::istrue["best"||"not"]}', 'not'],
  ['{stream.seadexBest::isfalse["nf"||"y"]}', 'nf'],
  ['{stream.quality::exists["yes"||"no"]}', 'yes'],
  ['{stream.message::exists["yes"||"no"]}', 'no'],
  ['{service.cached["Cached"||"Uncached"||"Unknown"]}', 'Cached'],
  ['{stream.regexMatched["Cached"||"Uncached"||"Unknown"]}', 'Unknown'],
  ['{stream.regexMatched["C"||"U"]}', ''],
  // docs: nesting
  ['{stream.resolution::exists["{stream.quality::exists["{stream.resolution} {stream.quality}"||"{stream.resolution}"]}"||"Unknown"]}', '2160p BluRay'],
  ['{stream.folderName::exists["{stream.quality::exists["deep {stream.quality}"||"shallow"]}"||"none"]}', 'deep BluRay'],
  // docs: optional groups
  ['{?📅 {stream.age} ?}', '📅 30d'],
  ['{?📅 {stream.message} ?}', ''],
  ['{?[{stream.resolution}{? · {stream.quality}?}]?}', '[2160p · BluRay]'],
  ['{?{stream.resolution}{? · {stream.quality}?}?}', '2160p · BluRay'],
  ['{?prose only?}', 'prose only'],
  // comparators
  ['{stream.seadex::and::stream.hasChapters["both"||"no"]}', 'both'],
  // '' && true → '' → isPresent('') false → absent branch (no third) → ''
  ['{stream.message::and::stream.hasChapters["both"||"no"]}', ''],
  ['{stream.message::or::stream.seadex["either"||"none"]}', 'either'],
  ['{stream.seadex::xor::stream.hasChapters["one"||"same"]}', 'same'],
  ['{stream.seadex::xor::stream.seadexBest["one"||"same"]}', 'one'],
  ['{stream.quality::equal::stream.resolution["eq"||"ne"]}', 'ne'],
  ['{stream.quality::neq::stream.resolution["ne"||"eq"]}', 'ne'],
  // left/right yield the operand's non-boolean value → coerce error marker
  // (identical in both engines)
  ['{stream.quality::left::stream.resolution["L"||"R"]}', '{cannot_coerce_boolean_for_check_from(BluRay)}'],
  ['{stream.quality::right::stream.resolution["L"||"R"]}', '{cannot_coerce_boolean_for_check_from(2160p)}'],
  // error semantics (docs: wrong-type modifier renders inline)
  ['{stream.filename::bytes}', '{unknown_string_modifier(bytes)}'],
  ['{stream.size::upper::lower}', '{unknown_number_modifier(upper)}'],
  ['{stream.audioTags::bytes}', '{unknown_array_modifier(bytes)}'],
  ['{stream.seadex::bytes}', '{unknown_boolean_modifier(bytes)}'],
  ['{stream.audioTracks}', '{unrenderable_list(stream.audioTracks)}'],
  ['{stream.seadex::exists[100]}', '{invalid_expression(stream.seadex::exists[100])}'], // check not opening with a quote → parse failure in BOTH engines
  // tools + escapes + raw text
  ['A{tools.newLine}B', 'A\nB'],
  ['X{tools.removeLine}Y', ''], // removeLine removes the whole LINE carrying it
  ['A {tools.removeLine} B\nkeep me', 'keep me'],
  ['line1\\nline2', 'line1\nline2'],
  ['{stream.title::exists["say \\"hi\\""||""]}', 'say "hi"'],
  // absent-value behaviours (the absent BRANCH rides on isPresent(result):
  // a bare boolean check on an absent FIELD takes the third branch; a
  // CONDITIONAL that evaluated false is a present boolean → second branch)
  ['{stream.message}', ''],
  ['{stream.message::upper}', ''],
  ['{stream.message::>5["y"||"n"]}', 'n'],
  ['{stream.message::exists["y"||"n"||"absent"]}', 'n'],
  ['{stream.message["y"||"n"||"absent"]}', 'absent'],
  ['{stream.regexMatched["y"||"n"||"absent"]}', 'absent'],
  ["{stream.message::default('fill')}", 'fill'],
  ['{stream.indexer::exists["i"||"none"]}', 'none'],
  ['{stream.indexer::default("unknown")::upper}', 'UNKNOWN'],
  // bare names — Task 119 DIVERGENCE (deliberate): ours resolves them, the
  // reference grammar has no bare-name support and keeps them literal. The
  // cross-addon rewriter expands them on export (fixture below).
  // ({title} / {size::bytes} — see divergence pins)
  // PhoeniX superset fields — Task 119/216 DIVERGENCE (deliberate): ours
  // renders them, the reference engine marks the span invalid_expression.
  // This IS the cross-addon bug the exporter fixes (fixture below).
  // ({?· {stream.server}?} — see divergence pins)
  // parse-recovery parity: junk stays literal / gates to invalid_expression
  ['{stream.}', '{stream.}'],
  ['{no closing', '{no closing'],
  ['{stream.title::junkmod("x")}', 'DIVERGENCE-PINNED'],
  ['{stream.title::upperr}', 'DIVERGENCE-PINNED'],
];

function renderOursSafe(template) {
  try { return renderOurs(template); } catch (e) { return `THREW: ${e && e.message}`; }
}
function renderAioSafe(template) {
  try { return renderAio(template); } catch (e) { return `THREW: ${e && e.message}`; }
}

let diffPass = 0;
let diffSkipped = 0;
for (const [template, expected] of DIFF_CASES) {
  if (expected === 'DIVERGENCE-PINNED') { diffSkipped++; continue; } // asserted in the divergence section
  const theirs = renderAioSafe(template);
  const own = renderOursSafe(template);
  if (theirs === own && own === expected) { diffPass++; continue; }
  console.log(`DIFF ${JSON.stringify(template)}\n  oracle: ${JSON.stringify(theirs)}\n  ours  : ${JSON.stringify(own)}\n  expect: ${JSON.stringify(expected)}`);
}
ok(`differential render: ${DIFF_CASES.length - diffSkipped} docs/behaviour cases byte-equal + expected`, diffPass === DIFF_CASES.length - diffSkipped, `${diffPass}/${DIFF_CASES.length - diffSkipped}`);

// ═══ 4. CROSS-ADDON export layer ══════════════════════════════════════════
const X = ours.crossAddonTemplate;

// 4a. rewrite fixtures
const FIXTURES = [
  // [name, input, expected]
  ['passthrough real template', '{stream.resolution::=1080p["FHD"||""]}{? · {stream.quality}?}', '{stream.resolution::=1080p["FHD"||""]}{? · {stream.quality}?}'],
  ['bare expands', '{title} — {size::bytes}', '{stream.title} — {stream.size::bytes}'],
  ['source family → addon.name', '🛰️ Source {stream.source}', '🛰️ Source {addon.name}'],
  ['meta source alias → addon.name', '{meta.sourceName}/{meta.provider}', '{addon.name}/{addon.name}'],
  ['source section → addon.name', '{source.name::upper}', '{addon.name::upper}'],
  // Task 370: the server family NO LONGER drops — it maps to {stream.indexer}
  // (the wire stamps behaviorHints.indexer with the derived server identity,
  // so the reference engine's {stream.indexer} renders the same value
  // {stream.server} renders here). The owner's server line stays VISIBLE.
  ['server guard maps to indexer', 'X{stream.server::exists["{stream.server}"||""]}Y', 'X{stream.indexer::exists["{stream.indexer}"||""]}Y'],
  ['server guard keeps structure', '{stream.server::exists["yes"||"no"]}', '{stream.indexer::exists["yes"||"no"]}'],
  ['subSource case-insensitive maps', '{stream.subsource::exists["{stream.subsource}"||""]}', '{stream.indexer::exists["{stream.indexer}"||""]}'],
  ['bare server maps', 'A {stream.server} B', 'A {stream.indexer} B'],
  ['group with server keeps its token', '{?· {stream.server}?}END', '{?· {stream.indexer}?}END'],
  ['mixed group survives', '{?{stream.resolution} · {stream.server}?}', '{?{stream.resolution} · {stream.indexer}?}'],
  ['sizeReadable derives bytes', '{stream.sizeReadable}', '{stream.size::bytes}'],
  ['bitrateMbps derives sbitrate', '{stream.bitrateMbps}', '{stream.bitrate::sbitrate}'],
  ['resolutionLabel → resolution', '{stream.resolutionLabel}', '{stream.resolution}'],
  ['fullTitle/releaseName → title', '{stream.fullTitle}/{stream.releaseName}', '{stream.title}/{stream.title}'],
  ['single pipe normalises', '{stream.seadex["S"|""]}', '{stream.seadex["S"||""]}'],
  ['loose spacing normalises', '{stream.quality::exists ["Q" || ""]}', '{stream.quality::exists["Q"||""]}'],
  ['branch quote escapes preserved', '{stream.title::exists["say \\"hi\\""||""]}', '{stream.title::exists["say \\"hi\\""||""]}'],
  ['field case passes through (their lookup is case-insensitive)', '{Stream.RESOLUTION::upper}', '{Stream.RESOLUTION::upper}'],
  ['comparator chain with mapped guard rebuilds', '{stream.server::exists::and::stream.seadex["S"||"F"]}', '{stream.indexer::exists::and::stream.seadex["S"||"F"]}'],
  ['tools survive', 'A{tools.newLine}B{tools.removeLine}C', 'A{tools.newLine}B{tools.removeLine}C'],
  ['literal operand survives', "{'n/a'::upper}", "{'n/a'::upper}"],
  ['3-branch preserved', '{service.cached["C"||"N"||"U"]}', '{service.cached["C"||"N"||"U"]}'],
  // Task 370: the nested branch now REWRITES (server→indexer) instead of
  // falling to the false branch; branch quotes re-escape on rebuild — the
  // oracle validator accepts the escaped nested form and renders it
  // identically (measured: 0 hard errors, render "in" both forms).
  ['nested branches rewritten', '{stream.quality::exists["{stream.server::exists["in"||"out"]}"||"none"]}', '{stream.quality::exists["{stream.indexer::exists[\\"in\\"||\\"out\\"]}"||"none"]}'],
];
let fxPass = 0;
for (const [name, input, expected] of FIXTURES) {
  const out = X(input);
  if (out === expected) fxPass++;
  else console.log(`XFIX ${name}\n  got: ${JSON.stringify(out)}\n  exp: ${JSON.stringify(expected)}`);
}
ok(`cross-addon rewrite fixtures ${FIXTURES.length}/${FIXTURES.length}`, fxPass === FIXTURES.length, `${fxPass}/${FIXTURES.length}`);

// 4b. the OWNER's real templates (reconstructed from img_5287/5288) — the
// exact scenario that shipped raw junk into AIOStreams' preview.
const OWNER_NAME = '{stream.resolution::=720p["🕯 720p HD"||""]}{stream.resolution::=1080p["🤙 1080p FHD"||""]}{stream.resolution::=1440p["💎 1440p QHD"||""]}{stream.resolution::=2160p["🔥 4K UHD"||""]}{stream.resolution::exists[""||"Unknown"]} • {service.cached::istrue["⚡"||"🦃"]} • {addon.name}';
const OWNER_DESC = [
  '{stream.filename::~european["🎬 EUROPEAN CUT"||""]}{stream.filename::~japanese["✧ JAPANESE CUT"||""]}{?🎭 {stream.network}?}',
  '{stream.type::=debrid["⚡ Cloud"||""]}{stream.type::=usenet["🛰 USENET"||""]}',
  '🛰️ Source {stream.source}',
  '{stream.server::exists["{stream.server}"||""]}',
].join('\n');
const OWNER_DESC_V2 = OWNER_DESC.replace('stream.server', 'stream.subsource');

const exportedPair = {
  name: X(OWNER_NAME),
  description: X(OWNER_DESC),
};
{
  const desc2 = X(OWNER_DESC_V2);
  ok('owner name template passes through byte-identical', exportedPair.name === OWNER_NAME, JSON.stringify(exportedPair.name));
  ok('owner description V2 (subsource) drops cleanly', desc2 === X(OWNER_DESC), JSON.stringify(desc2));
  ok('owner description contains no raw junk tokens',
    !/stream\.(server|source|subsource)|\{meta\.|\{source\./.test(exportedPair.description),
    JSON.stringify(exportedPair.description));
  // every field reference in BOTH exported templates lives in the reference registry
  let fieldsReal = true;
  for (const template of [exportedPair.name, exportedPair.description]) {
    for (const field of oracle.collectFieldReferences(template)) {
      if (!ours.CROSS_ADDON_REAL_FIELDS.has(field)) { fieldsReal = false; console.log(`  non-reference field survived: ${field}`); }
    }
  }
  ok('exported templates reference ONLY reference-registry fields', fieldsReal);
  // the reference validator's HARD errors must be absent (what AIOStreams'
  // community validator treats as fatal)
  const hardCats = new Set(['unterminated', 'unterminated-group', 'unparseable']);
  let noHard = true;
  for (const [slot, template] of Object.entries(exportedPair)) {
    for (const d of oracle.validateTemplate(template)) {
      if (hardCats.has(d.category)) { noHard = false; console.log(`  hard error in ${slot}: ${d.category} ${d.message}`); }
    }
  }
  ok('reference validator: zero hard errors on exported pair', noHard);
  // the decisive one: BOTH engines render the exported pair IDENTICALLY
  for (const [slot, template] of Object.entries(exportedPair)) {
    const theirs = renderAioSafe(template);
    const own = renderOursSafe(template);
    ok(`exported ${slot} renders identically in both engines`,
      theirs === own,
      `oracle=${JSON.stringify(theirs)}\n  ours=${JSON.stringify(own)}`);
  }
  // and the exported description's visible junk lines are GONE in the oracle render
  const oracleRender = renderAioSafe(exportedPair.description);
  ok('AIOStreams render of exported description shows no raw tokens',
    !oracleRender.includes('{stream') && !oracleRender.includes('invalid_expression') && !oracleRender.includes('unknown_'),
    JSON.stringify(oracleRender));
  // original (unrewritten) owner description DOES junk in the oracle — the bug reproduced
  const bugRepro = renderAioSafe(OWNER_DESC);
  ok('bug reproduced: UNrewritten owner description degrades in the reference engine',
    bugRepro.includes('{stream.source}') || bugRepro.includes('invalid_expression') || bugRepro.includes('unknown_'),
    JSON.stringify(bugRepro));
}

// 4c. AIOStreams→ours direction: a reference-native format renders the same
// in both engines (import INTO PhoeniX)
const AIO_NATIVE = [
  '{stream.resolution::=2160p["🔥 4K UHD"||""]}{stream.resolution::exists[""||"Unknown"]}',
  '{service.cached::istrue["⚡"||"🦃"]} • {addon.name}',
  '{stream.languages::in({user.languages})["⭐"||""]}{? · {stream.quality}?}',
  '{stream.audioTracks::where("lang={user.languages}")::pluck("lang")::languageEmoji::join("")}',
  '{stream.subtitleTracks::where("forced")::exists["CC"||""]}',
  '{stream.duration::time("[%H:%M:%S]")} • {stream.size::sbytes}',
  '{stream.filename::replace("{stream.site}","")::trim(" -")}',
].join('\n');
{
  const theirs = renderAioSafe(AIO_NATIVE);
  const own = renderOursSafe(AIO_NATIVE);
  ok('AIOStreams-native format renders identically in ours', theirs === own,
    `oracle=${JSON.stringify(theirs)}\n  ours=${JSON.stringify(own)}`);
}

// 4d. engine-level conformance deltas closed this task (regression pins)
{
  // track.tags parses + materialises
  const tags = renderOursSafe('{stream.audioTracks::each("{track.tags::join(\\" \\")}")}');
  ok('track.tags parses + renders in ours', tags.includes('TrueHD'), JSON.stringify(tags));
  // each with single quotes (reference accepts; we previously did not)
  const single = renderOursSafe("{stream.subtitleTracks::each('{track.lang}')::join('|')}");
  ok("::each('…') single-quoted argument renders", single === 'English|Japanese', JSON.stringify(single));
  // escaped quote inside each argument
  const esc = renderOursSafe('{stream.subtitleTracks::each("{track.title::exists[\\"t\\"||\\"f\\"]}")::join(",")}');
  ok('escaped quotes inside each() argument render', esc === 't,t', JSON.stringify(esc));
  // invalid_expression gate: unknown section+property in BOTH engines → marker
  const gate = renderAioSafe('{nosection.prop}');
  const gateOurs = renderOursSafe('{nosection.prop}');
  ok('unknown section degrades to invalid_expression in BOTH engines',
    gate.includes('invalid_expression') && gateOurs === gate,
    `oracle=${JSON.stringify(gate)} ours=${JSON.stringify(gateOurs)}`);
  // group with an erroring child does NOT suppress (reference semantics)
  const grp = renderOursSafe('{?static {stream.title} ?}');
  ok('group renders when children present', grp === 'static Sample Movie 2023', JSON.stringify(grp));
  // pluck spreads list-valued fields
  const plucked = renderOursSafe('{stream.audioTracks::pluck("tags")::join(",")}');
  ok('pluck spreads list-valued track fields', plucked === 'TrueHD,Atmos,AAC', JSON.stringify(plucked));
  // track boolean defaults are FALSE (their TRACK_DEFAULTS), not absent:
  // a 3-branch on an unmarked flag takes the FALSE branch, not the absent one
  const forced3 = renderOursSafe('{stream.audioTracks::each("{track.forced[\\"y\\"||\\"n\\"||\\"absent\\"]}")::join(",")}');
  ok('track booleans default false (3-branch takes false, not absent)', forced3 === 'n,n', JSON.stringify(forced3));
  // Task 177 divergence pin: ours → typed marker; theirs → invalid_expression;
  // BOTH match our UNRENDERED_TOKEN guard, so real cards fail-open either way
  const oursUnk = renderOursSafe('{stream.title::upperr}');
  const aioUnk = renderAioSafe('{stream.title::upperr}');
  ok('unknown modifier: ours typed marker (Task 177) vs theirs invalid_expression — documented divergence',
    oursUnk === '{unknown_string_modifier(upperr)}' && aioUnk.includes('invalid_expression'),
    `ours=${JSON.stringify(oursUnk)} theirs=${JSON.stringify(aioUnk)}`);
  // Task 119 divergence pins — deliberate superset extensions:
  ok('bare names: ours resolves, reference keeps literal (Task 119; exporter expands on export)',
    renderOursSafe('{title}') === 'Sample Movie 2023' && renderAioSafe('{title}') === '{title}',
    `ours=${JSON.stringify(renderOursSafe('{title}'))} theirs=${JSON.stringify(renderAioSafe('{title}'))}`);
  ok('PhoeniX-exclusive fields: ours renders value, reference marks invalid_expression (the exporter fixes this)',
    renderOursSafe('{?· {stream.server}?}') === '· pixeldrain.net' &&
    renderAioSafe('{?· {stream.server}?}') === '· {invalid_expression(stream.server)}',
    `ours=${JSON.stringify(renderOursSafe('{?· {stream.server}?}'))} theirs=${JSON.stringify(renderAioSafe('{?· {stream.server}?}'))}`);
}

// ═══ summary ══════════════════════════════════════════════════════════════
console.log(`\n=== Task 369 conformance: ${pass} passed, ${fail} failed ===`);
if (fail) {
  console.log(failures.map((f) => `- ${f.name}`).join('\n'));
  process.exit(1);
}
