// src/utils/formatter.cjs
//
// Task 98 — STREAM NAME / DESCRIPTION TEMPLATE ENGINE (configure UI's
// "Custom formatter"). Task 100 — AIOStreams-compatible grammar.
//
// Template syntax (superset of the original Task 98 grammar, aligned with the
// AIOStreams community formatter so its shared templates render identically):
//
//   {stream.resolution}                        → value or ""
//   {'text'::upper}                            → quoted literal operand
//   {field::modifier1::modifier2}              → modifier chain
//   {field::exists["A"||"B"]}                  → conditional branches
//   {field["A"||"B"||"C"]}                     → boolean field; 3rd = absent
//   {a::exists::and::b::exists["A"||"B"]}      → and/or/xor condition chains
//   {?literal {field} more?}                   → optional group: renders only
//                                                when EVERY field inside is
//                                                present (not just non-empty
//                                                output)
//   {tools.newLine} / {tools.removeLine}       → layout directives (sentinels;
//                                                a removeLine line is dropped
//                                                from the finished text)
//   {addon.name}                               → THIS addon's display name
//                                                (official AIOStreams docs:
//                                                "Display name of the addon")
//   {source.name}                              → the provider source that
//                                                returned the stream
//                                                ("4KHDHub", "Videasy", …)
//   {config.addonName}                         → the addon instance's display
//                                                name (official docs; Task 143
//                                                re-added it as an alias of
//                                                {addon.name} — Task 125 had
//                                                removed OUR old config section
//                                                whose shape no longer exists)
//   {metadata.*} {user.*} {service.*}          → request/config/service data
//
// TRACK LISTS (Task 143): {stream.audioTracks} / {stream.subtitleTracks}
//   materialise as track[] — narrow with ::where, take fields with ::pluck,
//   or render each item with ::each ({track.*} inside). Docs examples:
//   {stream.subtitleTracks::where('forced')::pluck('lang')::languageEmoji}
//   {stream.audioTracks::each("{track.lang::languageCode} {track.tag}
//   {track.channels}")::join(' | ')}
//
// COMPARATORS (return booleans; chainable with and/or/xor):
//   exists, istrue, isfalse, in('a','b'), =X, >X, >=X, <X, <=X,
//   $X (starts with), ^X (ends with), ~X (contains)
//
// MODIFIERS: upper, lower, title, trim, smallcaps, subscript, superscript,
//   translate('a','b'), replace('a','b'), remove(...), keep(...), truncate(n),
//   date('pattern'), length, reverse, base64, default('x'), string,
//   bytes/bytes10/bytes2/sbytes/rbytes/..., bitrate family, time('pattern'),
//   star/pstar, hex/octal/binary/comma, join('sep'), unique, slice, first,
//   last, random, sort/rsort/lsort, languageCode, languageEmoji, where(...),
//   pluck('f'), each("template") (object lists only)
//
// FIELDS: full registry below. A field with no data renders "" for modifiers
//   and "absent" for conditionals/branches — templates degrade gracefully.
//
// SAFETY: a template can only produce strings for the card's name/title.
// Render is length-capped (clean line-boundary cut), exception-guarded, and
// any unresolved token / engine error marker in the output falls back to the
// card's original text — a broken custom template can never crash /stream or
// put junk on a card.

const NEW_LINE_SENTINEL = '\u0011';
const REMOVE_LINE_SENTINEL = '\u0012';
const SENTINEL_PATTERN = /[\u0011\u0012]/g;
const MAX_RENDER_LENGTH = 8000;
// R14-03 (run-14, HIGH: formatter-group-recursion-unbounded-depth): this cap
// used to gate ONLY the render side (renderNodes bails beyond it — documented
// "beyond 5 levels the branch emits nothing") while parseTemplate's {?…?}
// recursion ran depthless — a nested-group template re-parsed its whole body
// at every level (O(n²) parse+render, ~300ms @16k measured on ONE template),
// and /stream parses 2 templates per card across 30-70 cards → tens of
// seconds of event-loop stall from ONE seeded template. parseTemplate now
// threads `depth` and consumes an over-depth group span WHOLESALE with no
// output — parse cost is O(n) per level (≤5 levels), the recursion is
// bounded, and the emitted-tree contract matches the render side exactly
// (over-depth branches emit nothing). Real templates nest ≤3 levels.
const MAX_TEMPLATE_DEPTH = 5;
const MAX_EACH_RENDERS = 256;

const hasSentinel = (text) =>
  typeof text === 'string' && (text.includes(NEW_LINE_SENTINEL) || text.includes(REMOVE_LINE_SENTINEL));
const sanitise = (text) =>
  hasSentinel(text)
    ? text.split(NEW_LINE_SENTINEL).join('').split(REMOVE_LINE_SENTINEL).join('')
    : text;
const substituteTools = (text) =>
  String(text)
    .replaceAll('{tools.newLine}', NEW_LINE_SENTINEL)
    .replaceAll('{tools.removeLine}', REMOVE_LINE_SENTINEL);

// Post-pass: drop lines carrying a removeLine directive, then expand newLine
// sentinels into real newlines. Values can never forge these — they are
// stripped from stream data as it enters the render.
function applyTools(out) {
  if (!out || !hasSentinel(out)) return out;
  const lines = out.split('\n');
  const kept = lines.filter((line) => !line.includes(REMOVE_LINE_SENTINEL));
  return kept.join('\n').split(NEW_LINE_SENTINEL).join('\n');
}

// Task 118: real-card tidy — kills the "black gaps" class.
//  (a) Optional groups ({?…?}) whose fields are absent collapse to "" but
//      leave their surrounding newlines behind → blank lines BETWEEN the
//      title line and the size line on the card (the user's screenshot:
//      big empty gaps for some sources). Every line that is only whitespace
//      is dropped; per-line trailing spaces/tabs are trimmed too.
//  (b) Scraped titles can carry invisible junk (NBSP / zero-width /
//      bidi / BOM). NBSP-only lines defeat (a), so normalise first.
// Runs BEFORE applyTools: a line holding only the newLine sentinel is not
// whitespace, so an intentional {tools.newLine} blank line survives.
const INVISIBLE_CHARS = /[\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
// NOTE: \u200d (ZERO WIDTH JOINER) is deliberately NOT stripped — it composes
// legit emoji sequences (the 🐦‍🔥 brand glyph in the Default preset and native
// buildName needs it; stripping it degraded cards to two loose emojis 🐦🔥).
function tidyRenderedText(out) {
  if (!out) return out;
  // Task 143: single-line outputs go through the same per-line pass as
  // multi-line ones — the docs' optional-group example "{?📅 {stream.age} ?}"
  // renders "📅 30d" with NO trailing space (the group's inner tail gap dies
  // with the line-trim; single-line renders kept it before).
  return String(out)
    .replace(INVISIBLE_CHARS, '')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .filter((line) => line.trim() !== '')
    .join('\n');
}

// ── field registry (case-insensitive lookup; unknown fields stay literal) ──
const FIELD_REGISTRY = {
  stream: [
    'filename', 'folderName', 'size', 'bitrate', 'folderSize', 'library',
    'quality', 'resolution', 'subbed', 'dubbed', 'languages',
    'mediaInfoQuality', 'uLanguages', 'subtitles', 'uSubtitles',
    'languageEmojis', 'uLanguageEmojis', 'subtitleEmojis', 'uSubtitleEmojis',
    'languageCodes', 'uLanguageCodes', 'subtitleCodes', 'uSubtitleCodes',
    'smallLanguageCodes', 'uSmallLanguageCodes', 'smallSubtitleCodes',
    'uSmallSubtitleCodes', 'wedontknowwhatakilometeris',
    'uWedontknowwhatakilometeris', 'visualTags', 'audioTags', 'audioTracks',
    'subtitleTracks', 'releaseGroup', 'regexMatched', 'rankedRegexMatched',
    'regexScore', 'nRegexScore', 'encode', 'audioChannels', 'edition',
    'editions', 'remastered', 'regraded', 'repack', 'proper', 'uncensored',
    'unrated', 'upscaled', 'hasChapters', 'network', 'site', 'container',
    'extension', 'indexer', 'year', 'title', 'country', 'episodeTitle',
    'date', 'folderSeasons', 'formattedFolderSeasons', 'seasons', 'season',
    'formattedSeasons', 'episodes', 'episode', 'formattedEpisodes',
    'folderEpisodes', 'formattedFolderEpisodes', 'seasonEpisode',
    'seasonPack', 'seeders', 'private', 'freeleech', 'age', 'ageHours',
    'duration', 'infoHash', 'type', 'message', 'proxied', 'seadex',
    'seadexBest', 'seScore', 'nSeScore', 'seMatched', 'rseMatched',
    'preloading', 'idMatched',
    // Task 137: remaining REAL stream metadata the sources provide (file
    // names / release names / HLS manifests) — previously parsed by
    // enrichMeta but not reachable from templates.
    'bitDepth', 'specialTags', 'resolutionLabel', 'subSource', 'bitrateMbps',
    // addon-specific extensions (kept for existing user templates):
    // Task 118: releaseName = the RAW release/page title (source or
    // extractor-provided) — {stream.title} is its CLEANED form.
    'provider', 'fullTitle', 'source', 'server', 'sizeReadable', 'releaseName',
    // Task 216: identity aliases — the user's editor tries these names after
    // the server-chain work ({stream.serverName}/{stream.sourceName} were the
    // natural spellings and stayed literal). Each mirrors its canonical field:
    // serverName ≡ {stream.server} (the junk-guarded DERIVED chain), and
    // sourceName/extractorLabel expose the raw stamps the chain consumes.
    'serverName', 'sourceName', 'extractorLabel',
  ],
  // Task 216: the {meta.*} SECTION — the user wrote {meta.serverName},
  // {meta.sourceName}, {meta.subsource}, {meta.provider} in the editor and
  // every one stayed LITERAL on the card (the namespace didn't exist — the
  // registered spelling was {metadata.*}, a different surface). These alias
  // the card's own identity/enrichment stamps so the natural spellings work:
  //   {meta.serverName}   ≡ {stream.server}  — the junk-guarded DERIVED server
  //                          chain (CineWave→Pixeldrain, HubCloud (FSL)→FSL…)
  //   {meta.sourceName}   ≡ {stream.source} — the provider source label
  //   {meta.sourceLabel}  — same value, the engine's own spelling
  //   {meta.extractorLabel} — the RAW extractor stamp ("HubCloud (FSL)")
  //   {meta.provider}     — provider/host stamp (falls back to stream.name)
  //   {meta.subSource}    — the per-file host stamp (4khdhub host labels)
  // Case-insensitive lookup: {meta.subsource} ≡ {meta.subSource}.
  meta: [
    'serverName', 'sourceName', 'sourceLabel', 'extractorLabel', 'provider',
    'subSource',
  ],
  metadata: [
    'queryType', 'type', 'isAnime', 'title', 'titles', 'year', 'yearEnd',
    'runtime', 'episodeRuntime', 'genres', 'originalLanguage', 'country',
    'season', 'episode', 'absoluteEpisode', 'relativeAbsoluteEpisode',
    'episodeTitle', 'episodeTitles', 'latestSeason', 'daysSinceRelease',
    'daysSinceFirstAired', 'daysSinceLastAired', 'hasNextEpisode',
    'daysUntilNextEpisode', 'anilistId', 'malId', 'hasSeaDex',
  ],
  user: [
    'languages', 'subtitles', 'resolutions', 'qualities', 'visualTags',
    'audioTags', 'audioChannels', 'encodes', 'streamTypes', 'releaseGroups',
    'keywords',
  ],
  // Task 369: real-engine parity — the reference FIELD_REGISTRY also declares
  // `tags` ("Audio format, then Atmos or DTS:X if present", string[]; `tag` is
  // its deprecated first-element form). Ours was the only track field missing,
  // so community templates using {track.tags} stayed literal in ::each.
  track: [
    'lang', 'codec', 'tag', 'tags', 'channels', 'title', 'default', 'forced',
    'commentary', 'dub', 'original', 'hearingImpaired', 'visualImpaired',
  ],
  service: ['id', 'shortName', 'name', 'cached'],
  addon: ['name', 'presetId', 'manifestUrl'],
  // Task 143 (official docs): {config.addonName} — "The name of the
  // AIOStreams instance (Branding → Addon name; ADDON_NAME)". Same value
  // as {addon.name}; community templates carry it, and until now they
  // fail-opened to the built-in card. (Task 125 removed OUR old config
  // section; the docs-documented shape is the addon display name.)
  config: ['addonName'],
  // Task 125 (USER CONTRACT, memory.md §30): the provider source that
  // returned the stream, as its own easy-to-use section.
  source: ['name'],
  debug: ['json', 'jsonf'],
};

const CANONICAL_FIELDS = new Map(
  Object.entries(FIELD_REGISTRY).flatMap(([section, properties]) =>
    properties.map((property) => [
      `${section}.${property}`.toLowerCase(),
      [section, property],
    ])
  )
);
const canonicaliseField = (section, property) =>
  CANONICAL_FIELDS.get(`${section}.${property}`.toLowerCase());

// ── languages: code → display name / emoji (mirrors src/utils/language.js) ──
const LANGUAGE_MAP = {
  multi: ['Multi', '🌐'], sq: ['Albanian', '🇦🇱'], ar: ['Arabic', '🇸🇦'],
  bg: ['Bulgarian', '🇧🇬'], bn: ['Bengali', '🇧🇩'], cs: ['Czech', '🇨🇿'],
  da: ['Danish', '🇩🇰'], de: ['German', '🇩🇪'], el: ['Greek', '🇬🇷'],
  // Task 142: en → 🇬🇧 (real-engine parity — AIOStreams' languages.ts maps
  // english:'🇬🇧'; community templates pair English with the UK flag)
  en: ['English', '🇬🇧'], es: ['Spanish', '🇪🇸'], et: ['Estonian', '🇪🇪'],
  fa: ['Persian', '🇮🇷'], fi: ['Finnish', '🇫🇮'], fr: ['French', '🇫🇷'],
  gu: ['Gujarati', '🇮🇳'], he: ['Hebrew', '🇮🇱'], hi: ['Hindi', '🇮🇳'],
  hr: ['Croatian', '🇭🇷'], hu: ['Hungarian', '🇭🇺'], id: ['Indonesian', '🇮🇩'],
  it: ['Italian', '🇮🇹'], ja: ['Japanese', '🇯🇵'], kn: ['Kannada', '🇮🇳'],
  ko: ['Korean', '🇰🇷'], lt: ['Lithuanian', '🇱🇹'], lv: ['Latvian', '🇱🇻'],
  ml: ['Malayalam', '🇮🇳'], mr: ['Marathi', '🇮🇳'], nl: ['Dutch', '🇳🇱'],
  no: ['Norwegian', '🇳🇴'], pa: ['Punjabi', '🇮🇳'], pl: ['Polish', '🇵🇱'],
  pt: ['Portuguese', '🇧🇷'], ro: ['Romanian', '🇷🇴'], ru: ['Russian', '🇷🇺'],
  sk: ['Slovak', '🇸🇰'], sl: ['Slovenian', '🇸🇮'], sr: ['Serbian', '🇷🇸'],
  sv: ['Swedish', '🇸🇪'], ta: ['Tamil', '🇮🇳'], te: ['Telugu', '🇮🇳'],
  th: ['Thai', '🇹🇭'], tr: ['Turkish', '🇹🇷'], uk: ['Ukrainian', '🇺🇦'],
  ur: ['Urdu', '🇵🇰'], vi: ['Vietnamese', '🇻🇳'], zh: ['Chinese', '🇨🇳'],
};

const regionalFlag = (code) => {
  const up = code.toUpperCase();
  return /^[A-Z]{2}$/.test(up)
    ? String.fromCodePoint(...[...up].map((c) => 0x1f1a5 + c.charCodeAt(0)))
    : '';
};

const normaliseLangCode = (code) => {
  const lower = String(code).toLowerCase().trim();
  const aliases = { fre: 'fr', ger: 'de', cze: 'cs', rum: 'ro', dut: 'nl', gre: 'el', chi: 'zh', may: 'ms', tib: 'bo', wel: 'cy' };
  const base = aliases[lower] ?? lower;
  return base.split('-')[0];
};

const languageName = (value) => {
  const code = normaliseLangCode(value);
  if (LANGUAGE_MAP[code]) return LANGUAGE_MAP[code][0];
  const byName = Object.values(LANGUAGE_MAP).find(([n]) => n.toLowerCase() === String(value).toLowerCase().trim());
  return byName ? byName[0] : String(value).toUpperCase();
};

const languageCode = (value) => {
  const code = normaliseLangCode(value);
  if (LANGUAGE_MAP[code]) return code.toUpperCase();
  const byName = Object.entries(LANGUAGE_MAP).find(([, [n]]) => n.toLowerCase() === String(value).toLowerCase().trim());
  return byName ? byName[0].toUpperCase() : String(value).toUpperCase();
};

const languageEmoji = (value) => {
  const code = normaliseLangCode(value);
  if (LANGUAGE_MAP[code]) return LANGUAGE_MAP[code][1];
  const byName = Object.entries(LANGUAGE_MAP).find(([, [n]]) => n.toLowerCase() === String(value).toLowerCase().trim());
  return byName ? byName[1][1] || byName[1] : regionalFlag(code);
};

// ── formatting helpers (byte/bitrate/duration/date/star/smallcaps) ──
function formatBytes(bytes, k, round = false) {
  if (!Number.isFinite(bytes) || bytes === 0) return '0 B';
  const sizes = k === 1024 ? ['B', 'KiB', 'MiB', 'GiB', 'TiB'] : ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  let value = parseFloat((bytes / Math.pow(k, i)).toFixed(2));
  if (round) value = Math.round(value);
  return `${value} ${sizes[i]}`;
}

function formatSmartBytes(bytes, k) {
  if (!Number.isFinite(bytes) || bytes === 0) return '0 B';
  const sizes = k === 1024 ? ['B', 'KiB', 'MiB', 'GiB', 'TiB'] : ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const rawValue = bytes / Math.pow(k, i);
  const integerPart = Math.floor(rawValue);
  let formattedValue;
  if (integerPart >= 100) formattedValue = String(Math.round(rawValue));
  else if (integerPart >= 10) formattedValue = rawValue % 1 === 0 ? rawValue.toFixed(0) : rawValue.toFixed(1);
  else formattedValue = String(parseFloat(rawValue.toFixed(2)));
  return `${formattedValue} ${sizes[i]}`;
}

function formatBitrate(bitrate, round = false) {
  if (!Number.isFinite(bitrate) || bitrate <= 0) return '0 bps';
  const sizes = ['bps', 'Kbps', 'Mbps', 'Gbps', 'Tbps'];
  const i = Math.min(sizes.length - 1, Math.max(0, Math.floor(Math.log(bitrate) / Math.log(1000))));
  let value = bitrate / Math.pow(1000, i);
  value = round ? Math.round(value) : parseFloat(value.toFixed(2));
  return `${value} ${sizes[i]}`;
}

function formatSmartBitrate(bitrate) {
  if (!Number.isFinite(bitrate) || bitrate <= 0) return '0 bps';
  const sizes = ['bps', 'Kbps', 'Mbps', 'Gbps', 'Tbps'];
  const i = Math.min(sizes.length - 1, Math.max(0, Math.floor(Math.log(bitrate) / Math.log(1000))));
  const rawValue = bitrate / Math.pow(1000, i);
  const integerPart = Math.floor(rawValue);
  let formattedValue;
  if (integerPart >= 100) formattedValue = String(Math.round(rawValue));
  else if (integerPart >= 10) formattedValue = rawValue % 1 === 0 ? rawValue.toFixed(0) : rawValue.toFixed(1);
  else formattedValue = String(parseFloat(rawValue.toFixed(2)));
  return `${formattedValue} ${sizes[i]}`;
}

function formatDuration(durationInMs) {
  const seconds = Math.floor(durationInMs / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours > 0) return `${hours}h:${minutes % 60}m:${seconds % 60}s`;
  if (seconds % 60 > 0) return `${minutes % 60}m:${seconds % 60}s`;
  return `${minutes % 60}m`;
}

// %token pattern renderer shared by date + duration patterns.
// [ ... ] marks an optional group dropped when every token inside is zero.
function renderPattern(pattern, resolve) {
  const stack = [{ text: '', zero: true, sawToken: false }];
  const closeGroup = () => {
    const group = stack.pop();
    const parent = stack[stack.length - 1];
    if (!group.sawToken || !group.zero) {
      parent.text += group.text;
      parent.sawToken = parent.sawToken || group.sawToken;
      if (!group.zero) parent.zero = false;
    }
  };
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    const top = stack[stack.length - 1];
    if (char === '%') {
      const next = pattern[i + 1];
      if (next === undefined) { top.text += '%'; break; }
      if (next === '%' || next === '[' || next === ']') { top.text += next; i += 1; continue; }
      const token = next === '-' ? pattern.slice(i + 1, i + 3) : next;
      const resolved = resolve(token);
      if (resolved === undefined) top.text += `%${token}`;
      else {
        top.text += resolved.text;
        top.sawToken = true;
        if (!resolved.zero) top.zero = false;
      }
      i += token.length;
      continue;
    }
    if (char === '[') { stack.push({ text: '', zero: true, sawToken: false }); continue; }
    if (char === ']' && stack.length > 1) { closeGroup(); continue; }
    top.text += char;
  }
  while (stack.length > 1) closeGroup();
  return stack[0].text;
}

const DURATION_UNITS = ['H', 'M', 'S'];
// Task 136 VERIFICATION (was an open question): the AIOStreams docs table says
// "{stream.duration} | number | Media duration in seconds", but the REFERENCE
// engine (Viren070/AIOStreams packages/core/src/formatters/utils.ts
// normaliseDuration) treats < 1000 as MINUTES (×60×1000) and ≥ 1000 as
// MILLISECONDS — this implementation is byte-equivalent to that logic. The
// docs table is inaccurate; do NOT "fix" this to seconds. (Probes: 5025000 →
// "1h:23m:45s" both engines; 83 → "83 min" both engines.)
const normaliseDuration = (duration) => {
  if (!Number.isFinite(duration) || duration < 0) return 0;
  return duration < 1000 ? duration * 60 * 1000 : duration;
};

function formatDurationPattern(durationInMs, pattern) {
  const units = new Set();
  renderPattern(pattern, (token) => {
    const unit = token.startsWith('-') ? token.slice(1) : token;
    if (!DURATION_UNITS.includes(unit)) return undefined;
    units.add(unit);
    return { text: '' };
  });
  const totalSeconds = Math.max(0, Math.floor(durationInMs / 1000));
  const totalMinutes = Math.floor(totalSeconds / 60);
  const values = {
    H: Math.floor(totalSeconds / 3600),
    M: units.has('H') ? totalMinutes % 60 : totalMinutes,
    S: units.has('H') || units.has('M') ? totalSeconds % 60 : totalSeconds,
  };
  return renderPattern(pattern, (token) => {
    const padded = !token.startsWith('-');
    const value = values[padded ? token : token.slice(1)];
    if (value === undefined) return undefined;
    return { text: padded ? String(value).padStart(2, '0') : String(value), zero: value === 0 };
  });
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ordinalise = (day) => {
  const teens = day % 100;
  if (teens >= 11 && teens <= 13) return `${day}th`;
  switch (day % 10) {
    case 1: return `${day}st`;
    case 2: return `${day}nd`;
    case 3: return `${day}rd`;
    default: return `${day}th`;
  }
};

function formatDatePattern(value, pattern) {
  const parts = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(value).trim());
  if (!parts) return value;
  const [year, month, day] = [Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])];
  const date = new Date(Date.UTC(year, month, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return value;
  const tokens = {
    Y: String(year),
    y: String(year % 100).padStart(2, '0'),
    m: String(month + 1).padStart(2, '0'),
    '-m': String(month + 1),
    d: String(day).padStart(2, '0'),
    '-d': String(day),
    o: ordinalise(day),
    B: MONTH_NAMES[month],
    b: MONTH_NAMES[month].slice(0, 3),
    A: DAY_NAMES[date.getUTCDay()],
    a: DAY_NAMES[date.getUTCDay()].slice(0, 3),
  };
  return renderPattern(pattern, (token) => (tokens[token] !== undefined ? { text: tokens[token] } : undefined));
}

const SMALL_CAPS_MAP = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ғ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 'ꜱ', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' };
const makeSmall = (code) => String(code).split('').map((char) => SMALL_CAPS_MAP[char.toUpperCase()] || char).join('');

const stars = (padWithEmpty) => (value) => {
  const FULL = '★';
  const HALF = '⯪';
  const EMPTY = '☆';
  const full = Math.floor(value / 20);
  const half = value % 20 >= 10 ? 1 : 0;
  return FULL.repeat(full) + HALF.repeat(half) + (padWithEmpty ? EMPTY.repeat(5 - full - half) : '');
};

// ═══════════════════════════════ parser ═══════════════════════════════════
// Grammar:
//   template  := (text | group | tool | expression)*
//   group     := '{?' template '?}'                     (nested groups OK)
//   tool      := '{tools.newLine}' | '{tools.removeLine}'
//   expression:= '{' ws operand ('::' cmp '::' operand)* ws check? ws '}'
//   operand   := quoted-literal modifiers? | section.property modifiers?
//   cmp       := and | or | xor | neq | equal | left | right
//   check     := '[' '"'yes'"' '||' '"'no'"' ('||' '"'absent'"')? ']'
// Never throws: unparseable spans degrade to literal text (and clearly
// expression-shaped junk emits an invalid_expression marker the fail-open
// guard turns into the card's original text).

const COMPARATORS = ['and', 'or', 'xor', 'neq', 'equal', 'left', 'right'];
const isIdentChar = (c) => /[A-Za-z0-9_]/.test(c);

function parseOperand(src, pos) {
  // quoted literal stands in for a field
  let literal;
  let path;
  let p = pos;
  if (src[p] === "'" || src[p] === '"') {
    const quote = src[p];
    p += 1;
    const from = p;
    while (p < src.length && src[p] !== quote) p += 1;
    if (p >= src.length) return undefined;
    literal = src.slice(from, p);
    p += 1;
    pos = p;
  } else {
    const start = p;
    while (p < src.length && isIdentChar(src[p])) p += 1;
    const section = src.slice(start, p);
    if (!section) return undefined;
    if (src[p] === '.') {
      p += 1;
      const propStart = p;
      while (p < src.length && isIdentChar(src[p])) p += 1;
      const property = src.slice(propStart, p);
      if (!property) return undefined;
      const canonical = canonicaliseField(section, property);
      // an unknown property is not an expression at all → stays literal
      if (!canonical) return undefined;
      path = `${canonical[0]}.${canonical[1]}`;
      pos = p;
    } else {
      // Task 119: AIOStreams-style BARE field names — {title} ≡ {stream.title},
      // {size} ≡ {stream.size}, … AIOStreams templates carry a flat namespace,
      // so formats imported from (or written like) AIOStreams previously stayed
      // LITERAL ("{title}" shipped on the card). Unknown bare names still stay
      // literal (documented "unknown fields stay literal" contract).
      const bare = canonicaliseField('stream', section);
      if (!bare) return undefined;
      path = `${bare[0]}.${bare[1]}`;
      pos = p;
    }
  }

  const modifiers = [];
  for (;;) {
    const q = skipWs(src, pos);
    if (!src.startsWith('::', q)) break;
    const save = q;
    const after = q + 2;
    // a comparator (and/or/…) ends this operand rather than extending it
    if (COMPARATORS.some((c) => src.startsWith(`${c}::`, after))) { break; }
    const mod = parseModifier(src, skipWs(src, after));
    if (mod === undefined) { pos = save; break; }
    modifiers.push(mod.source);
    pos = mod.end;
  }
  return { path, literal, modifiers, end: pos };
}

// name or name(args…). Modifier names are known (case-insensitive):
//   call modifiers   — `name(…)` with quote/paren-aware argument scanning
//   prefix operators — `=x` `>0` `>=x` `<x` `<=x` `$x` `^x` `~x` + ident check
//   plain modifiers  — bare known names with a boundary check
function parseModifier(src, pos) {
  const start = pos;
  for (const name of CALL_MODIFIER_NAMES) {
    const head = src.slice(pos, pos + name.length + 1);
    if (head.toLowerCase() !== `${name}(`) continue;
    let p = pos + name.length + 1;
    let depth = 1;
    let inStr = null;
    while (p < src.length && depth > 0) {
      const c = src[p];
      if (inStr) {
        if (c === '\\' && src[p + 1] === inStr) { p += 2; continue; }
        if (c === inStr) inStr = null;
      } else if (c === '"' || c === "'") inStr = c;
      else if (c === '(') depth += 1;
      else if (c === ')') depth -= 1;
      p += 1;
    }
    if (depth !== 0) return undefined;
    return { source: src.slice(start, p), end: p };
  }
  for (const operator of PREFIX_OPERATORS_PARSE) {
    if (!src.startsWith(operator, pos)) continue;
    // Task 142: AIOStreams check values may contain hyphens AND spaces
    // ('WEB-DL', 'HC HD-Rip', 'DD+ Atmos') and whitespace may sit between
    // the value and the [check] bracket ('=BluRay ["…"||""]'). The old
    // ident-char scan stopped at the first non-[A-Za-z0-9_] char, so
    // '=WEB-DL' parsed as 'WEB' and '=BluRay [' lost its check entirely →
    // invalid_expression → the fail-open guard then discarded the WHOLE
    // template (imported community formatters silently fell back to the
    // built-in card text). Scan to the real boundary — '[' check opener,
    // the '::' of a chained comparator, or the '}' expression end — then
    // trim trailing whitespace. Identical results for every previously
    // parsing template (their values never contained these chars).
    let p = pos + operator.length;
    let vStart = p;
    while (vStart < src.length && /\s/.test(src[vStart])) vStart += 1;
    let vEnd = vStart;
    while (vEnd < src.length && src[vEnd] !== '[' && src[vEnd] !== '}' && !src.startsWith('::', vEnd)) vEnd += 1;
    while (vEnd > vStart && /\s/.test(src[vEnd - 1])) vEnd -= 1;
    if (vEnd === vStart) return undefined; // operator with no check value
    return { source: src.slice(start, vEnd), end: vEnd };
  }
  {
    let p = pos;
    while (p < src.length && isIdentChar(src[p])) p += 1;
    const name = src.slice(pos, p).toLowerCase();
    if (name && PLAIN_MODIFIER_NAMES.has(name)) {
      return { source: src.slice(start, p), end: p };
    }
    // Task 177 — unknown modifier names now DEGRADE docs-exact instead of
    // invalidating the whole expression. The old `return undefined` made the
    // operand parse abort at this modifier, the template then failed as
    // {invalid_expression}, and the real-card fail-open guard discarded the
    // ENTIRE user template for one typo ({stream.title::upperr} → native
    // name, zero signal beyond a generic preview marker). Docs behaviour
    // (mirroring the known-name-wrong-type path below at eval): the unknown
    // name reaches compileModifier → resolves undefined → the existing typed
    // marker path renders {unknown_string_modifier(name)} (or number/array/
    // boolean/object by input) — preview becomes actionable ("upperr is not a
    // string modifier") and real cards keep the established fail-open
    // contract (UNRENDERED_TOKEN still matches the marker). Balanced call
    // groups are captured too, so {field::junkmod('x')} degrades the same way.
    if (name && src[p] === '(') {
      let depth = 1;
      let q = p + 1;
      let inStr = null;
      while (q < src.length && depth > 0) {
        const c = src[q];
        if (inStr) {
          if (c === '\\' && src[q + 1] === inStr) { q += 2; continue; }
          if (c === inStr) inStr = null;
        } else if (c === '"' || c === "'") inStr = c;
        else if (c === '(') depth += 1;
        else if (c === ')') depth -= 1;
        q += 1;
      }
      if (depth === 0) return { source: src.slice(start, q), end: q };
    }
    if (name) return { source: src.slice(start, p), end: p }; // unknown bare name
    return undefined;
  }
}

// `["yes"||"no"]` — brace depth tracked so nested conditionals' quotes don't
// close the branch; \" escapes are honoured.
// Task 176: the branch separator may also be a SINGLE pipe — `exists["A"|"B"]`
// — which is what the configure UI's own helper text teaches ("conditionals
// like {field:exists[\"A\"|\"B\"]}") and what AIOStreams community formatters
// write in the wild. The old parser accepted only `||`, so every single-pipe
// conditional degraded to invalid_expression and the real-card fail-open
// guard then discarded the WHOLE template — the user's saved formatter
// silently shipped built-in cards (measured 2026-10-04:
// {stream.languages::exists["🌍› English | Hindi"|""]} → invalid_expression
// → fallback; fix verified: parses, yes-branch renders). `||` is still
// accepted first, so every docs-exact template is byte-identical. Branch
// quotes make a single `|` + quote unambiguous, and whitespace around the
// separator / before branch quotes is tolerated (Task 142 spirit).
function parseCheck(src, pos) {
  const start = pos;
  if (src[pos] !== '[') return undefined;
  pos += 1;
  const branch = () => {
    pos = skipWs(src, pos);
    if (src[pos] !== '"') return undefined;
    pos += 1;
    let text = '';
    let depth = 0;
    while (pos < src.length) {
      const c = src[pos];
      if (c === '\\' && src[pos + 1] === '"') { text += '"'; pos += 2; continue; }
      if (c === '{') depth += 1;
      else if (c === '}') depth = Math.max(0, depth - 1);
      else if (c === '"' && depth === 0) { pos += 1; return text; }
      text += c;
      pos += 1;
    }
    return undefined;
  };
  const sep = () => {
    pos = skipWs(src, pos);
    if (src.startsWith('||', pos)) { pos += 2; return true; }
    if (src[pos] === '|') { pos += 1; return true; }
    return false;
  };
  const yes = branch();
  if (yes === undefined) return undefined;
  if (!sep()) return undefined;
  const no = branch();
  if (no === undefined) return undefined;
  let absent;
  if (sep()) {
    absent = branch();
    if (absent === undefined) return undefined;
  }
  pos = skipWs(src, pos);
  if (src[pos] !== ']') return undefined;
  pos += 1;
  return { yes, no, absent, end: pos, start };
}

const skipWs = (src, pos) => { while (pos < src.length && /\s/.test(src[pos])) pos += 1; return pos; };
const skipWsBack = (src, pos) => { while (pos > 0 && /\s/.test(src[pos - 1])) pos -= 1; return pos; };

function parseExpression(src, pos) {
  const start = pos;
  if (src[pos] !== '{') return undefined;
  let p = skipWs(src, pos + 1);
  const first = parseOperand(src, p);
  if (!first) return undefined;
  p = first.end;
  const operands = [first];
  const comparators = [];
  for (;;) {
    const q = skipWs(src, p);
    if (!src.startsWith('::', q)) break;
    const after = q + 2;
    const cmp = COMPARATORS.find((c) => src.startsWith(`${c}::`, after));
    if (!cmp) break;
    const np = after + cmp.length + 2;
    const next = parseOperand(src, skipWs(src, np));
    if (!next) return undefined;
    comparators.push(cmp);
    operands.push(next);
    p = next.end;
  }
  let check;
  // Task 142: whitespace may sit between the operand and the [check]
  // bracket ('=BluRay ["…"||""]' — AIOStreams community formatters style).
  // The old code only found the bracket when it directly touched the
  // operand (skipWsBack cannot cross the gap it backs into), so any
  // spaced form degraded to invalid_expression.
  const q = skipWs(src, p);
  if (src[q] === '[') {
    check = parseCheck(src, q);
    if (check) p = check.end;
  }
  p = skipWs(src, p);
  if (src[p] !== '}') return undefined;
  return {
    kind: 'expression',
    path: first.path,
    literal: first.literal,
    modifiers: first.modifiers,
    extraOperands: operands.slice(1).map((o) => ({ path: o.path, literal: o.literal, modifiers: o.modifiers })),
    comparators,
    check,
    end: p + 1,
    start,
  };
}

function parseGroupBody(src, pos) {
  if (!src.startsWith('{?', pos)) return undefined;
  const from = pos + 2;
  let p = from;
  let depth = 1;
  while (p < src.length) {
    if (src.startsWith('{?', p)) { depth += 1; p += 2; continue; }
    if (src.startsWith('?}', p)) {
      depth -= 1;
      if (depth === 0) return { body: src.slice(from, p), end: p + 2 };
      p += 2;
      continue;
    }
    p += 1;
  }
  return undefined;
}

function parseTool(src, pos) {
  const lower = src.slice(pos, pos + 18).toLowerCase();
  if (lower.startsWith('{tools.newline}')) return { kind: 'tool', tool: 'newLine', end: pos + 15 };
  if (lower.startsWith('{tools.removeline}')) return { kind: 'tool', tool: 'removeLine', end: pos + 18 };
  return undefined;
}

// text nodes: literal backslash-n becomes a real newline at render time
// R14-03: parseTemplate is depth-capped — see MAX_TEMPLATE_DEPTH above.
function parseTemplate(src, depth = 0) {
  // r22 security-audit run-1 (confirmed high: formatter-template-quadratic-parse-dos):
  // the unmatched-'{' failure path below is Θ(n²) on '}'-free templates
  // (measured 121.7ms @20k chars; 16 parses ≈ 1.9s per max-shape anonymous
  // preview request). Two linear bounds:
  //   1. the parse input is capped at 20000 chars — matches the addonConfig
  //      save cap, so ANY savable template parses in full. (Task 343 tamtaro
  //      fix: the old 4096 cap truncated the BUILT-IN tamtaro description
  //      preset — 4515 chars — mid-token at exactly char 4096; the cut landed
  //      inside {stream.seadex::…::length::>0[…]} leaving a raw unclosed
  //      fragment, the template's whole tail never rendered, every real card
  //      fail-opened to the native text, and the editor preview showed the raw
  //      token — the user-reported "tamtaro shows the token itself".) Longer
  //      inputs remain truncation-garbage by definition, and the per-card
  //      /stream parse stays bounded for a saved junk template;
  //   2. the closing-probe window is 2048 chars — spans beyond it are prose
  //      by definition (real tokens are <200 chars); the '}' positions are
  //      precomputed in one linear pass and read through a monotonic pointer,
  //      so the whole parse is O(n) (Task 343).
  const PROBE_WINDOW = 2048;
  if (src.length > 20000) src = src.slice(0, 20000);
  // Task 343: one linear pass collecting every '}' position; the walk below
  // reads them through a monotonic pointer (i only moves forward), so the
  // closing probe is O(n) total instead of a 2048-char slice+scan per
  // unmatched '{' (the old windowed-slice probe measured 129ms on the r22 B3
  // shape once the input cap rose to 20000 — the precompute returns it to
  // ~1ms with byte-identical semantics).
  const closePositions = [];
  for (let j = src.indexOf('}'); j !== -1; j = src.indexOf('}', j + 1)) closePositions.push(j);
  let closePtr = 0;
  const nodes = [];
  let i = 0;
  let text = '';
  const flush = () => { if (text) { nodes.push({ kind: 'text', text }); text = ''; } };
  while (i < src.length) {
    if (src[i] !== '{') { text += src[i]; i += 1; continue; }
    if (src.startsWith('{?', i)) {
      const group = parseGroupBody(src, i);
      if (group !== undefined) {
        if (depth >= MAX_TEMPLATE_DEPTH) {
          // R14-03: over-depth — the span is consumed WHOLESALE with NO
          // output (parseGroupBody is a linear scan; the recursion stops;
          // the emit contract matches renderNodes' documented "beyond 5
          // levels the branch emits nothing").
          i = group.end;
          continue;
        }
        flush();
        nodes.push({ kind: 'group', nodes: parseTemplate(group.body, depth + 1), start: i, end: group.end });
        i = group.end;
        continue;
      }
    }
    const tool = parseTool(src, i);
    if (tool) { flush(); nodes.push(tool); i = tool.end; continue; }
    const expr = parseExpression(src, i);
    if (expr) { flush(); nodes.push(expr); i = expr.end; continue; }
    // not an expression: "{prose" stays prose; clearly expression-shaped junk
    // (e.g. "{stream." with a broken tail) emits an engine-error marker so the
    // fail-open guard can ship the card's original text instead of junk
    // Task 142 (real-engine parity, measured on AIOStreams v2 core): the
    // {invalid_expression(...)} marker fires ONLY for well-formed
    // `section.prop` spans whose field/modifier NAME lookup failed. Grammar-
    // broken spans — no closing brace, empty prop ('{stream.}'), or an
    // unclosed argument paren — render as LITERAL text there (prose rule /
    // modifier-arguments class), never as markers.
    // Task 343: unified closing probe — the first '}' at or after i, taken
    // only when it sits within PROBE_WINDOW (the old dual-path form — full
    // indexOf on a short tail, windowed slice on a long one — reduces to
    // exactly this rule; a '}' beyond the window is prose by definition).
    while (closePtr < closePositions.length && closePositions[closePtr] < i) closePtr++;
    const rawClose = closePtr < closePositions.length ? closePositions[closePtr] : -1;
    const closing = rawClose !== -1 && rawClose - i <= PROBE_WINDOW ? rawClose : -1;
    if (closing === -1) {
      // Task 343: an unclosed '{' is prose — the marker branch below needs a
      // closed span, so skip it WITHOUT materialising the whole remaining
      // string (the old `inner = src.slice(i + 1)` + 2 regexes per unclosed
      // brace was the real quadratic: 129ms @20k once the input cap rose).
      text += src[i];
      i += 1;
      continue;
    }
    const inner = src.slice(i + 1, closing);
    const bracesClosed = true;
    // Task 369: reference parity for the failure-substitution gate. The real
    // engine substitutes {invalid_expression(...)} for ANY closed span whose
    // inner text "looks like an expression" (any `ident.ident` head — its
    // LOOKS_LIKE_EXPRESSION) with no nested `{`; it has NO known-section
    // allow-list and NO paren-balance requirement. The old narrow gate left
    // {meta.subSource}-class spans (sections the reference engine doesn't
    // know) as raw literal text on cards. Our 2048-char closing-probe window
    // (Task 343 DoS bound) is deliberately kept — spans beyond it are prose
    // by the established security contract.
    const looksLikeExpression = /^\s*[A-Za-z_][A-Za-z0-9_]*\s*\.\s*[A-Za-z_][A-Za-z0-9_]*/.test(inner);
    if (bracesClosed && !inner.includes('{') && looksLikeExpression) {
      flush();
      nodes.push({ kind: 'text', text: `{invalid_expression(${inner.trim()})}` });
      i = closing === -1 ? src.length : closing + 1;
      continue;
    }
    text += src[i];
    i += 1;
  }
  flush();
  return nodes;
}

// ═══════════════════════ modifier compilation ══════════════════════════════
const DIGITS = '0123456789+-=()';
const SUBSCRIPT_DIGITS = '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎';
const SUPERSCRIPT_DIGITS = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾';

function mapChars(value, from, to) {
  const table = new Map();
  const source = [...from];
  const target = [...to];
  for (let i = 0; i < source.length && i < target.length; i++) table.set(source[i], target[i]);
  return [...value].map((c) => table.get(c) ?? c).join('');
}

const isPresent = (value) => {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return /\S/.test(value);
  if (Array.isArray(value)) return value.length > 0;
  return true;
};

const isObjectList = (value) => Array.isArray(value) && typeof value[0] === 'object' && value[0] !== null;
const isReplaceable = (value) => typeof value === 'string' || (Array.isArray(value) && !isObjectList(value));

// Task 143: track-list materialisation ({stream.audioTracks} /
// {stream.subtitleTracks} — docs type track[]). Only the registry fields are
// kept (a real meta.subtitles item carries a URL — never leaks), strings are
// capped, booleans strict. null when nothing usable → renders absent.
const TRACK_STRING_FIELDS = ['lang', 'title', 'codec', 'tag', 'channels'];
// Task 369: `tags` is a string[] (real engine: "[Audio format, Atmos]") —
// carried as its own list class so {track.tags::join(' ')} renders docs-exact.
const TRACK_LIST_FIELDS = ['tags'];
const TRACK_BOOL_FIELDS = ['default', 'forced', 'hearingImpaired', 'commentary', 'dub', 'original', 'visualImpaired'];
// Task 217: inside ::each an item may LACK a track field (pvTrack drops false
// booleans; sources omit optional keys) — a raw {track.x} then threw
// {unknown_propertyName}, which the per-modifier catch turned into
// {unknown_array_modifier(each(...))} and KILLED the whole each render — even
// when the template used the docs' 3-branch form built exactly for the absent
// case. Null-filling every track key per item gives the documented semantics:
// absent renders '' (or the absent branch), never aborts the list.
const TRACK_NULL_FIELDS = Object.fromEntries([
  // Task 369: reference parity with their TRACK_DEFAULTS (base.ts
  // formatterTracks) — STRINGS and lists null-fill (absent renders ''),
  // BOOLEAN flags default FALSE, not null: {track.forced} on a track that
  // never marked forced renders "false" there, and a 3-branch
  // {track.forced["y"||"n"||"absent"]} takes the FALSE branch, not the
  // absent one. Our old all-null fill diverged on exactly that case.
  ...TRACK_STRING_FIELDS, ...TRACK_LIST_FIELDS,
].map((f) => [f, null]).concat(TRACK_BOOL_FIELDS.map((f) => [f, false])));
function pvTrack(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return null;
  const out = {};
  for (const f of TRACK_STRING_FIELDS) {
    const s = typeof t[f] === 'string' ? t[f].trim().slice(0, 80) : '';
    if (s) out[f] = s;
  }
  // Task 369: {track.tags} — string list, deduped, capped (same pvList
  // discipline the stream-surface lists use).
  for (const f of TRACK_LIST_FIELDS) {
    const v = t[f];
    if (Array.isArray(v)) {
      const items = [...new Set(v.map((x) => (typeof x === 'string' ? x.trim().slice(0, 40) : '')).filter(Boolean))];
      if (items.length) out[f] = items.slice(0, 8);
    }
  }
  for (const f of TRACK_BOOL_FIELDS) if (t[f] === true) out[f] = true;
  return Object.keys(out).length ? out : null;
}
function pvTrackList(v, max = 16) {
  if (!Array.isArray(v)) return null;
  // Task 372: real sources stamp track families as string[] of language
  // NAMES (nuvio/moviesmod.cjs ['Hindi','English'], Vidy.js [s.audioLang],
  // castle.cjs languageName strings, normalizeAudioTracks flatten) — map
  // each string to its {lang} object (the same law the subtitleTracks
  // fallback applies to meta.subtitles) so {stream.audioTracks::each} and
  // friends POPULATE on real cards instead of collapsing to null.
  const items = v
    .slice(0, max)
    .map((t) => pvTrack(typeof t === 'string' ? { lang: t } : t))
    .filter(Boolean);
  return items.length ? items : null;
}

// replaceAll bounded by MAX_RENDER_LENGTH (a modifier can multiply its input)
function boundedReplaceAll(value, search, replacement) {
  if (!search) return value;
  const growth = replacement.length - search.length;
  const worstCase = growth <= 0 ? value.length : value.length + Math.floor(value.length / search.length) * growth;
  if (worstCase <= MAX_RENDER_LENGTH) return value.split(search).join(replacement);
  let out = '';
  let from = 0;
  while (out.length < MAX_RENDER_LENGTH) {
    const at = value.indexOf(search, from);
    if (at === -1) { out += value.slice(from); break; }
    out += value.slice(from, at) + replacement;
    from = at + search.length;
  }
  return out.length > MAX_RENDER_LENGTH ? out.slice(0, MAX_RENDER_LENGTH) : out;
}

function replaceIn(value, search, replacement) {
  if (typeof value === 'string') return boundedReplaceAll(value, search, replacement);
  const target = search.toLowerCase();
  return value.map((item) => (String(item).toLowerCase() === target ? replacement : item));
}

const quotedArguments = (inner) => {
  const args = [];
  const pattern = /"([^"]*)"|'([^']*)'/g;
  let m;
  while ((m = pattern.exec(inner)) !== null) args.push(m[1] ?? m[2] ?? '');
  return args;
};

const referenceArguments = (inner) => {
  const withoutQuoted = inner.replace(/"[^"]*"|'[^']*'/g, '');
  const found = new Set();
  const pattern = /\{\s*([A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*)\s*\}/g;
  let m;
  while ((m = pattern.exec(withoutQuoted)) !== null) found.add(m[1]);
  return [...found];
};

const unquote = (arg) => {
  const q = arg ? arg[0] : undefined;
  return arg && arg.length >= 2 && (q === "'" || q === '"') && arg.endsWith(q) ? arg.slice(1, -1) : undefined;
};

// object-list filter for ::where('cond', …) — cond: field, field=a|b,
// field~a|b, !cond; case-insensitive. A value part may be a {section.property}
// reference ("References mix with literals, in both forms" — docs) resolved at
// filter time via resolveValues, same mechanism as keep/remove/in. Semantics
// mirror the reference engine's object-filter.ts: bare field = TRUTHINESS
// (!!field — where('forced') must not match forced:false), = = includes,
// ~ = contains, empty reference list contributes no values.
const WHERE_REFERENCE = /^\{\s*([A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*)\s*\}$/;
function compileObjectFilter(conditions) {
  const whereParts = (raw) => raw.split('|').map((v) => v.trim());
  const whereRefs = (parts) => parts.map((v) => WHERE_REFERENCE.exec(v)?.[1]).filter(Boolean);
  const whereLiterals = (parts) => parts.filter((v) => !WHERE_REFERENCE.test(v)).map((v) => v.toLowerCase());
  const parsed = conditions.map((raw) => {
    let cond = raw;
    let negate = false;
    if (cond.startsWith('!')) { negate = true; cond = cond.slice(1); }
    const contains = /^([^~]+)~(.*)$/.exec(cond);
    const equals = /^([^=]+)=(.*)$/.exec(cond);
    if (contains) {
      const parts = whereParts(contains[2]);
      return { negate, field: contains[1].trim(), op: '~', literals: whereLiterals(parts), references: whereRefs(parts) };
    }
    if (equals) {
      const parts = whereParts(equals[2]);
      return { negate, field: equals[1].trim(), op: '=', literals: whereLiterals(parts), references: whereRefs(parts) };
    }
    return { negate, field: cond, op: 'set', literals: [], references: [] };
  });
  return (item, resolveValues) => {
    const result = parsed.every(({ negate, field, op, literals, references }) => {
      const val = item?.[field];
      if (op === 'set') {
        // reference engine: !!object[key] !== negate — truthiness, so a present
        // boolean false does NOT satisfy the bare condition (Task 136)
        return !!val !== negate;
      }
      if (val === undefined || val === null) return false;
      const values = [...literals];
      if (references.length && resolveValues) {
        for (const ref of references) {
          for (const v of resolveValues(ref) ?? []) values.push(String(v).toLowerCase());
        }
      }
      const list = Array.isArray(val) ? val.map((v) => String(v).toLowerCase()) : [String(val).toLowerCase()];
      const hit = values.some((v) => (op === '~' ? list.some((item2) => item2.includes(v)) : list.includes(v)));
      return negate ? !hit : hit;
    });
    return result;
  };
}

// ── conditional modifiers (return booleans) ────────────────────────────────
// Task 369: reference port of scanTemplateArgument — scans a quoted template
// argument in either quote kind, honouring `\<quote>` escapes and nested-brace
// depth, returning the UNESCAPED content. undefined when the span never closes.
function eachTemplateArg(source) {
  if (!/^each\(/i.test(source)) return undefined;
  let start = 'each('.length;
  while (/\s/.test(source[start] ?? '')) start += 1;
  const quote = source[start];
  if (quote !== '"' && quote !== "'") return undefined;
  let content = '';
  let depth = 0;
  let pos = start + 1;
  while (pos < source.length) {
    const char = source[pos];
    if (char === '\\' && source[pos + 1] === quote) { content += quote; pos += 2; continue; }
    if (char === '{') depth += 1;
    else if (char === '}') depth = Math.max(0, depth - 1);
    else if (char === quote && depth === 0) return content;
    content += char;
    pos += 1;
  }
  return undefined;
}

const CONDITIONAL_EXACT = {
  istrue: (value) => value === true,
  isfalse: (value) => value === false,
  exists: isPresent,
};
const PREFIX_OPERATORS = ['>=', '<=', '>', '<', '$', '^', '~', '=']; // longest first
const PREFIX_OPS = {
  $: (v, c) => (typeof v === 'string' ? v.startsWith(c) : v?.[0] === c),
  '^': (v, c) => (typeof v === 'string' ? v.endsWith(c) : v?.[v.length - 1] === c),
  '~': (v, c) => v.includes(c),
  '=': (v, c) => v === c,
  '>=': (v, c) => v >= c,
  '>': (v, c) => v > c,
  '<=': (v, c) => v <= c,
  '<': (v, c) => v < c,
};

function compileConditional(lower) {
  const isExact = Object.prototype.hasOwnProperty.call(CONDITIONAL_EXACT, lower);
  const operator = !isExact ? PREFIX_OPERATORS.find((op) => lower.startsWith(op)) : undefined;
  if (!isExact && !operator) return undefined;
  const rawCheck = operator ? lower.slice(operator.length) : '';
  const arrayCapable = operator ? ['$', '^', '~'].includes(operator) : false;
  return (value) => {
    try {
      if (!isPresent(value)) return false; // absent values are false
      if (isExact) return CONDITIONAL_EXACT[lower](value);
      if (isObjectList(value)) return undefined;
      const arrayValue = Array.isArray(value) && value.every((i) => typeof i === 'string')
        ? value.map((i) => i.toLowerCase())
        : undefined;
      const stringValue = String(value).toLowerCase();
      const check = /\s/.test(stringValue) ? rawCheck : rawCheck.replace(/\s/g, '');
      const numericValue = Number(stringValue.replace(/,\s/g, ''));
      const numericCheck = Number(check.replace(/,\s/g, ''));
      const numericCapable = ['<', '<=', '>', '>=', '='].includes(operator);
      const numeric = numericCapable && !isNaN(numericValue) && !isNaN(numericCheck);
      return PREFIX_OPS[operator](
        numeric ? numericValue : ((arrayCapable ? arrayValue : undefined) ?? stringValue),
        numeric ? numericCheck : check
      );
    } catch {
      return false;
    }
  };
}

// ── plain (argument-free) modifiers, dispatched by runtime type ────────────
const sortBy = (ascending) => (value) => [...value].sort((a, b) => {
  const result = typeof a === 'number' && typeof b === 'number'
    ? a - b
    : String(a).localeCompare(String(b), undefined, { numeric: true });
  return ascending ? result : -result;
});
const arrayGetOrDefault = (value, index) => (value.length > 0 ? String(value[index]) : '');
const mapLanguages = (value, convert) => [...new Set(value.map((i) => convert(String(i))).filter(Boolean))];

const STRING_MODIFIERS = {
  upper: (v) => v.toUpperCase(),
  lower: (v) => v.toLowerCase(),
  trim: (v) => v.trim(),
  title: (v) => v.split(' ').map((w) => w.toLowerCase()).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '),
  length: (v) => v.length.toString(),
  reverse: (v) => v.split('').reverse().join(''),
  base64: (v) => Buffer.from(v, 'utf8').toString('base64'),
  string: (v) => v,
  smallcaps: (v) => makeSmall(v),
  subscript: (v) => mapChars(v, DIGITS, SUBSCRIPT_DIGITS),
  superscript: (v) => mapChars(v, DIGITS, SUPERSCRIPT_DIGITS),
  languagecode: (v) => languageCode(v),
  languageemoji: (v) => languageEmoji(v),
};
const NUMBER_MODIFIERS = {
  comma: (v) => v.toLocaleString(),
  hex: (v) => v.toString(16),
  octal: (v) => v.toString(8),
  binary: (v) => v.toString(2),
  bytes: (v) => formatBytes(v, 1000),
  sbytes: (v) => formatSmartBytes(v, 1000),
  sbytes10: (v) => formatSmartBytes(v, 1000),
  sbytes2: (v) => formatSmartBytes(v, 1024),
  rbytes: (v) => formatBytes(v, 1000, true),
  bytes10: (v) => formatBytes(v, 1000),
  rbytes10: (v) => formatBytes(v, 1000, true),
  bytes2: (v) => formatBytes(v, 1024),
  rbytes2: (v) => formatBytes(v, 1024, true),
  bitrate: (v) => formatBitrate(v),
  rbitrate: (v) => formatBitrate(v, true),
  sbitrate: (v) => formatSmartBitrate(v),
  string: (v) => v.toString(),
  time: (v) => formatDuration(normaliseDuration(v)),
  star: stars(false),
  pstar: stars(true),
};
const ARRAY_MODIFIERS = {
  join: (v) => v.join(', '),
  length: (v) => v.length.toString(),
  first: (v) => arrayGetOrDefault(v, 0),
  last: (v) => arrayGetOrDefault(v, v.length - 1),
  random: (v) => arrayGetOrDefault(v, Math.floor(Math.random() * v.length)),
  sort: sortBy(true),
  rsort: sortBy(false),
  lsort: (v) => [...v].sort(),
  reverse: (v) => [...v].reverse(),
  unique: (v) => {
    const seen = new Set();
    return v.filter((item) => {
      const key = String(item).toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  },
  languagecode: (v) => mapLanguages(v, languageCode),
  languageemoji: (v) => mapLanguages(v, languageEmoji),
  string: (v) => v.toString(),
};
const BOOLEAN_MODIFIERS = { string: (v) => String(v) };
const OBJECT_LIST_MODIFIERS = new Set(['length', 'reverse']);

function compilePlain(lower) {
  return (value) => {
    if (typeof value === 'string') return STRING_MODIFIERS[lower]?.(value);
    if (Array.isArray(value)) {
      if (isObjectList(value) && !OBJECT_LIST_MODIFIERS.has(lower)) return undefined;
      return ARRAY_MODIFIERS[lower]?.(value);
    }
    if (typeof value === 'number') return NUMBER_MODIFIERS[lower]?.(value);
    if (typeof value === 'boolean') return BOOLEAN_MODIFIERS[lower]?.(value);
    return undefined;
  };
}

// ── parameterised modifiers ────────────────────────────────────────────────
function compileParameterised(source, lower) {
  const open = source.indexOf('(');
  if (open === -1 || !source.endsWith(')')) return undefined;
  const name = lower.slice(0, open);
  const inner = source.slice(open + 1, -1);

  switch (name) {
    case 'replace': {
      // {section.prop} search form: replace('{user.x}','y')
      const variableForm = /^\s*\{([^}]+)\}\s*,\s*(['"])([\s\S]*)\2\s*$/.exec(inner);
      if (variableForm) {
        const [, variablePath, , rawReplacement] = variableForm;
        const replacementText = substituteTools(rawReplacement);
        return (value, parseValue, ctx) => {
          if (!isReplaceable(value)) return undefined;
          const resolved = ctx.resolveVariable(variablePath, parseValue);
          return resolved ? replaceIn(value, resolved, replacementText) : value;
        };
      }
      const openQuote = source.charAt('replace('.length);
      const closeQuote = source.charAt(source.length - 2);
      const body = source.slice('replace('.length + 1, -2);
      const parts = body.split(new RegExp(`${openQuote}\\s*,\\s*${closeQuote}`));
      const [rawSearch, replacement, extra] = parts;
      if (extra !== undefined || !rawSearch || replacement === undefined) {
        return (value) => (isReplaceable(value) ? value : undefined);
      }
      const variableKey = rawSearch.startsWith('{') && rawSearch.endsWith('}') ? rawSearch.slice(1, -1) : undefined;
      const replacementText = substituteTools(replacement);
      return (value, parseValue, ctx) => {
        if (!isReplaceable(value)) return undefined;
        if (!variableKey) return replaceIn(value, rawSearch, replacementText);
        const resolved = ctx.resolveVariable(variableKey, parseValue);
        if (!resolved) return value;
        return replaceIn(value, resolved, replacementText);
      };
    }
    case 'remove':
    case 'keep': {
      const args = quotedArguments(inner);
      const references = referenceArguments(inner);
      if (args.length === 0 && references.length === 0) return () => undefined;
      const targets = args.filter(Boolean);
      const loweredSet = new Set(targets.map((t) => t.toLowerCase()));
      const keeping = name === 'keep';
      return (value, parseValue, ctx) => {
        if (typeof value === 'string') {
          if (keeping) return undefined; // keeping part of a string has no meaning
          const removals = [...targets];
          for (const ref of references) {
            for (const v of ctx.resolveValues(ref, parseValue) ?? []) removals.push(v);
          }
          let result = value;
          for (const target of removals) result = result.split(target).join('');
          return result;
        }
        if (Array.isArray(value) && !isObjectList(value)) {
          const set = new Set(loweredSet);
          for (const ref of references) {
            for (const v of ctx.resolveValues(ref, parseValue) ?? []) set.add(v.toLowerCase());
          }
          return value.filter((item) => set.has(String(item).toLowerCase()) === keeping);
        }
        return undefined;
      };
    }
    case 'join': {
      const raw = unquote(inner);
      if (raw === undefined) return undefined;
      const separator = substituteTools(raw);
      return (value) => (Array.isArray(value) && !isObjectList(value) ? value.join(separator) : undefined);
    }
    case 'where': {
      let filter;
      try { filter = compileObjectFilter(quotedArguments(inner)); } catch { return () => undefined; }
      return (value, parseValue, ctx) =>
        Array.isArray(value) && (!value.length || isObjectList(value))
          ? value.filter((item) => filter(item, (path) => ctx.resolveValues(path, parseValue)))
          : undefined;
    }
    case 'pluck': {
      const key = unquote(inner);
      if (key === undefined) return undefined;
      return (value) => {
        if (!Array.isArray(value)) return undefined;
        if (value.length && !isObjectList(value)) return undefined;
        const found = new Set();
        for (const item of value) {
          // Task 369: reference parity — a list-valued field spreads its
          // entries ({track.tags} plucked from a track list), strings only.
          const field = item?.[key];
          for (const entry of Array.isArray(field) ? field : [field]) {
            if (typeof entry === 'string' && entry) found.add(sanitise(entry));
          }
        }
        return [...found];
      };
    }
    case 'each': {
      // Task 369: port of the reference eachTemplate/scanTemplateArgument —
      // the argument is a QUOTED TEMPLATE in either quote kind, `\"` escapes
      // the quote, and a quote inside a nested `{…}` never closes it. The old
      // double-quote-only regex made ::each('…') (community spelling) resolve
      // undefined → {unknown_string_modifier(each('…'))}.
      const tm = eachTemplateArg(source);
      if (!tm) return undefined;
      const innerNodes = parseTemplate(tm);
      return (value, parseValue, ctx) => {
        if (!Array.isArray(value)) return undefined;
        if (value.length && !isObjectList(value)) return undefined;
        const out = [];
        let renders = 0;
        for (const item of value) {
          if (renders >= MAX_EACH_RENDERS) break;
          renders += 1;
          // Task 217: null-fill track keys so an absent field on ONE item
          // renders empty instead of throwing through the whole each.
          const text = renderNodes(innerNodes, { ...parseValue, track: { ...TRACK_NULL_FIELDS, ...item } }, 1, ctx, true);
          if (/\S/.test(text)) out.push(text);
        }
        return out;
      };
    }
    case 'truncate': {
      const limit = parseInt(inner, 10);
      if (isNaN(limit) || limit < 0) return undefined;
      return (value) => {
        if (typeof value !== 'string') return undefined;
        const graphemes = [...new Intl.Segmenter().segment(value)];
        if (graphemes.length <= limit) return value;
        return graphemes.slice(0, limit).map((s) => s.segment).join('').replace(/\s+$/, '') + '…';
      };
    }
    case 'slice': {
      const parts = inner.split(',').map((p) => parseInt(p.trim(), 10));
      if (isNaN(parts[0])) return undefined;
      const end = parts.length > 1 && !isNaN(parts[1]) ? parts[1] : undefined;
      return (value) => (Array.isArray(value) ? value.slice(parts[0], end) : undefined);
    }
    case 'default': {
      const fallback = unquote(inner);
      if (fallback === undefined) return undefined;
      return (value) => (isPresent(value) ? value : fallback);
    }
    case 'trim': {
      const chars = unquote(inner);
      if (chars === undefined) return undefined;
      const strip = new Set(chars);
      return (value) => {
        if (typeof value !== 'string') return undefined;
        const points = [...value];
        let start = 0;
        let end = points.length;
        while (start < end && strip.has(points[start])) start += 1;
        while (end > start && strip.has(points[end - 1])) end -= 1;
        return points.slice(start, end).join('');
      };
    }
    case 'translate': {
      const [from, to] = quotedArguments(inner);
      if (from === undefined || to === undefined) return undefined;
      return (value) => (typeof value === 'string' ? mapChars(value, from, to) : undefined);
    }
    case 'in': {
      const options = quotedArguments(inner).map((o) => o.toLowerCase());
      const references = referenceArguments(inner);
      if (options.length === 0 && references.length === 0) return undefined;
      const literalSet = new Set(options);
      return (value, parseValue, ctx) => {
        if (value === null || value === undefined) return false;
        if (isObjectList(value)) return undefined;
        const set = new Set(literalSet);
        for (const ref of references) {
          for (const v of ctx.resolveValues(ref, parseValue) ?? []) set.add(v.toLowerCase());
        }
        if (Array.isArray(value)) {
          return value.some((item) => typeof item === 'string' && set.has(item.toLowerCase()));
        }
        return set.has(String(value).toLowerCase());
      };
    }
    case 'time': {
      const pattern = unquote(inner);
      if (pattern === undefined) return undefined;
      return (value) => (typeof value === 'number' ? formatDurationPattern(normaliseDuration(value), pattern) : undefined);
    }
    case 'date': {
      const pattern = unquote(inner);
      if (pattern === undefined) return undefined;
      return (value) => (typeof value === 'string' ? formatDatePattern(value, pattern) : undefined);
    }
    default:
      return undefined;
  }
}

// Order matters: conditionals first (::exists, ::>5 apply to every type).
function compileModifier(source) {
  const lower = source.toLowerCase();
  return compileConditional(lower) ?? compileParameterised(source, lower) ?? compilePlain(lower);
}

// Known modifier names for the parser (case-insensitive). Conditional
// modifiers (exists/istrue/isfalse) are argument-free, so they parse as plain
// names and dispatch through compileConditional at render time.
const PLAIN_MODIFIER_NAMES = new Set([
  ...Object.keys(STRING_MODIFIERS),
  ...Object.keys(NUMBER_MODIFIERS),
  ...Object.keys(ARRAY_MODIFIERS),
  ...Object.keys(BOOLEAN_MODIFIERS),
  ...Object.keys(CONDITIONAL_EXACT),
]);
const CALL_MODIFIER_NAMES = ['default', 'trim', 'translate', 'replace', 'remove', 'keep', 'join', 'where', 'pluck', 'each', 'truncate', 'slice', 'in', 'time', 'date'];
const PREFIX_OPERATORS_PARSE = ['>=', '<=', '>', '<', '$', '^', '~', '='];

// ═══════════════════════════════ renderer ═════════════════════════════════
// A render error (unknown modifier on a present value, non-boolean check
// operand, …) throws EngineError; formatStream turns that into the card's
// original text — junk never reaches a card.

class EngineError extends Error {}

function renderNodes(nodes, values, depth, ctx, inEach = false) {
  if (depth > MAX_TEMPLATE_DEPTH) return ''; // documented: beyond 5 levels the branch emits nothing
  let out = '';
  for (const node of nodes) {
    if (node.kind === 'text') out += node.text.replace(/\\n/g, '\n');
    else if (node.kind === 'tool') out += node.tool === 'newLine' ? NEW_LINE_SENTINEL : REMOVE_LINE_SENTINEL;
    else if (node.kind === 'group') out += renderGroup(node, values, depth, ctx, inEach);
    else out += renderExpression(node, values, depth, ctx, inEach);
    if (out.length > MAX_RENDER_LENGTH) { out = out.slice(0, MAX_RENDER_LENGTH); break; }
  }
  return out;
}

// A group renders only when every check-less field reference inside resolves
// to a present value — the FIELD matters, not the rendered text.
function renderGroup(node, values, depth, ctx, inEach) {
  for (const child of node.nodes) {
    if (child.kind !== 'expression' || child.check) continue;
    // Task 369: reference semantics — a child that ERRORS never suppresses
    // the group ("if (resolved.error === undefined && resolved.present ===
    // false) return ''"). resolveOperand throws EngineError for unknown
    // section/property shapes; swallow it and keep rendering the group.
    let resolved;
    try { resolved = resolveExpression(child, values, depth, ctx, inEach); } catch { continue; }
    if (resolved && resolved.error === undefined && resolved.present === false) return '';
  }
  return renderNodes(node.nodes, values, depth, ctx, inEach);
}

function resolveOperand(operand, values, ctx) {
  if (operand.literal !== undefined) {
    let value = operand.literal;
    for (const source of operand.modifiers) {
      const next = compileModifier(source)(value, values, ctx);
      if (next === undefined) break;
      value = next;
      if (typeof value === 'string' && value.length > MAX_RENDER_LENGTH) { value = value.slice(0, MAX_RENDER_LENGTH); break; }
    }
    return { result: value, present: true };
  }

  const [section, property] = splitPath(operand.path);
  const sectionValue = values[section];
  if (!sectionValue) throw new EngineError(`{unknown_variableType(${section})}`);
  const raw = sectionValue[property];
  if (raw === undefined) throw new EngineError(`{unknown_propertyName(${section}.${property})}`);

  let result = typeof raw === 'string' ? sanitise(raw)
    : Array.isArray(raw) && raw.some((i) => typeof i === 'string' && hasSentinel(i))
      ? raw.map((i) => (typeof i === 'string' ? sanitise(i) : i))
      : raw;

  const present = isPresent(raw) || operand.modifiers.some((m) => m.toLowerCase().startsWith('default('));

  for (const source of operand.modifiers) {
    const input = result;
    let next;
    try { next = compileModifier(source)(input, values, ctx); } catch { next = undefined; }
    if (next !== undefined) {
      result = next;
      if (typeof result === 'string' && result.length > MAX_RENDER_LENGTH) { result = result.slice(0, MAX_RENDER_LENGTH); break; }
      continue;
    }
    // a modifier on an absent value renders nothing
    if (input === null || input === undefined) return { result: '', present };
    // Task 143: docs-exact inline errors — "Applying one to the wrong type is
    // an error and is shown inline, e.g. {stream.filename::bytes} renders
    // {unknown_string_modifier(bytes)}." The marker becomes the operand's
    // value and the REST of the template keeps rendering around it. Real
    // cards are still protected: the marker matches the UNRENDERED_TOKEN
    // fail-open guard, so broken templates never ship to Stremio.
    const marker = `{unknown_${Array.isArray(input) ? 'array' : typeof input}_modifier(${source})}`;
    return { result: marker, present, error: marker };
  }
  if (isObjectList(result)) {
    // docs: "A track list can't be printed directly: narrow it with ::where,
    // then … ::pluck, or render each track with ::each" — the direct print is
    // an inline error, not an abort.
    const marker = `{unrenderable_list(${section}.${property})}`;
    return { result: marker, present, error: marker };
  }
  return { result, present };
}

const splitPath = (path) => path.split('.');

function resolveExpression(node, values, depth, ctx, inEach) {
  const first = { path: node.path, literal: node.literal, modifiers: node.modifiers };
  if (!node.extraOperands.length) return resolveOperand(first, values, ctx);

  const operandPresence = (op) => {
    if (op.literal !== undefined) return true;
    if (op.modifiers.some((m) => m.toLowerCase().startsWith('default('))) return true;
    const [section, property] = splitPath(op.path);
    const sectionValue = values[section];
    return sectionValue ? isPresent(sectionValue[property]) : false;
  };

  let present = operandPresence(first);
  for (let i = 0; i < node.comparators.length; i++) {
    const next = operandPresence(node.extraOperands[i]);
    present = node.comparators[i] === 'or' ? present || next : present && next;
  }

  const allSame = node.comparators.every((c) => c === node.comparators[0]);
  const canShortCircuit = allSame && (node.comparators[0] === 'and' || node.comparators[0] === 'or');

  let result = resolveOperand(first, values, ctx);
  if (result.error) return result;

  for (let i = 0; i < node.comparators.length; i++) {
    const comparator = node.comparators[i];
    if (canShortCircuit) {
      if (comparator === 'and' && result.result === false) return { result: false, present };
      if (comparator === 'or' && result.result === true) return { result: true, present };
    }
    const next = resolveOperand(node.extraOperands[i], values, ctx);
    if (next.error) return next;
    const a = result.result;
    const b = next.result;
    let combined;
    switch (comparator) {
      case 'and': combined = a && b; break;
      case 'or': combined = a || b; break;
      case 'xor': combined = (a || b) && !(a && b); break;
      case 'neq': combined = a !== b; break;
      case 'equal': combined = a === b; break;
      case 'left': combined = a; break;
      case 'right': combined = b; break;
      default: throw new EngineError(`{unable_to_compare(${comparator})}`);
    }
    result = { result: combined, present };
  }
  return { result: result.result, present };
}

function renderExpression(node, values, depth, ctx, inEach) {
  if (!node.check) {
    const resolved = resolveExpression(node, values, depth, ctx, inEach);
    if (resolved.error !== undefined) return resolved.error;
    return String(resolved.result ?? '');
  }
  const resolved = resolveExpression(node, values, depth, ctx, inEach);
  if (resolved.error !== undefined) return resolved.error;
  if (!isPresent(resolved.result)) {
    // absent renders nothing unless a third branch says otherwise
    return node.check.absent !== undefined
      ? renderNodes(parseTemplate(node.check.absent), values, depth + 1, ctx, inEach)
      : '';
  }
  if (resolved.result !== true && resolved.result !== false) {
    // Task 143: inline error (docs behaviour) — a non-boolean operand under a
    // [check] renders its marker in place; the fail-open guard catches it on
    // real cards.
    return `{cannot_coerce_boolean_for_check_from(${resolved.result})}`;
  }
  const branchText = resolved.result ? node.check.yes : node.check.no;
  return renderNodes(parseTemplate(branchText), values, depth + 1, ctx, inEach);
}

// Render a parsed template against a value map. Errors propagate as
// EngineError so the caller can fail open.
function renderParsed(nodes, values, depth = 0, inEach = false) {
  const ctx = {
    resolveVariable: (path, parseValue) => {
      const [section, property] = canonicaliseField(...splitPath(path)) ?? [];
      if (!section) return undefined;
      return parseValue?.[section]?.[property];
    },
    resolveValues: (path, parseValue) => {
      const [section, property] = canonicaliseField(...splitPath(path)) ?? [];
      if (!section) return undefined;
      const v = parseValue?.[section]?.[property];
      if (Array.isArray(v)) return v.map((i) => String(i));
      if (v === null || v === undefined) return undefined;
      return [String(v)];
    },
  };
  return renderNodes(nodes, values, depth, ctx, inEach);
}

// Legacy entry: render a template string against a value map (nested sections
// like {stream:{resolution:'2160p'}} or flat dotted keys like
// {'stream.resolution':'2160p'}).
function renderTemplate(template, values) {
  if (typeof template !== 'string' || !template) return '';
  let map = values;
  if (values && Object.keys(values).some((k) => k.includes('.'))) {
    map = {};
    for (const [key, value] of Object.entries(values)) {
      const [section, property] = key.split('.');
      if (!property) continue;
      map[section] = map[section] || {};
      map[section][property] = value;
    }
  }
  try {
    return capRender(applyTools(renderParsed(parseTemplate(template), map || {})));
  } catch {
    return '';
  }
}

function capRender(out) {
  if (out.length <= MAX_RENDER_LENGTH) return out;
  const cut = out.slice(0, MAX_RENDER_LENGTH);
  const nl = cut.lastIndexOf('\n');
  return (nl > MAX_RENDER_LENGTH * 0.5 ? cut.slice(0, nl) : cut).trimEnd() + ' …';
}

// ═══════════════════ field map (our resolver data → template surface) ══════
// Every registry property is materialised (null when we have no data) so a
// template referencing an absent field renders "" / absent — never an error.

function sectionDefaults(section) {
  return Object.fromEntries(FIELD_REGISTRY[section].map((p) => [p, null]));
}

const CONTAINER_EXTS = ['mkv', 'mp4', 'avi', 'ts', 'm2ts', 'iso', 'mov', 'webm', 'flv', 'wmv', 'mpg', 'mpeg'];

function deriveFileMeta(urlStr, proxied, format, filenameHint) {
  let filename = null;
  let container = null;
  let extension = null;
  if (urlStr && !proxied) {
    try {
      const u = new URL(urlStr);
      const base = decodeURIComponent((u.pathname.split('/').pop() || '')).trim();
      if (/^[^\s]+\.[a-z0-9]{2,4}$/i.test(base)) {
        filename = base;
        extension = `.${base.split('.').pop().toLowerCase()}`;
        const ext = extension.slice(1);
        if (CONTAINER_EXTS.includes(ext)) container = ext;
      }
    } catch { /* not a parseable URL — no file meta */ }
  }
  // Task 371: the reference derives container/extension from the FILE when the
  // URL cannot provide them (parser/file.ts runs PTT over behaviorHints
  // filename; merge.ts:135 fileParsed?.container || folderParsed?.container).
  // A proxied or extension-less URL no longer blanks the family when the card
  // carries a filename stamp — same fallback order, same CONTAINER_EXTS law.
  if (!filename && typeof filenameHint === 'string' && filenameHint.trim()) {
    const base = filenameHint.trim().split(/[\\/]/).pop().trim();
    if (/^[^\s]+\.[a-z0-9]{2,4}$/i.test(base)) {
      filename = base;
      extension = `.${base.split('.').pop().toLowerCase()}`;
      const ext = extension.slice(1);
      if (CONTAINER_EXTS.includes(ext)) container = ext;
    }
  }
  if (!container && typeof format === 'string' && format.toLowerCase().includes('mp4')) {
    container = 'mp4';
    extension = extension || '.mp4';
  }
  return { filename, container, extension };
}

// ── Task 103: preview-scenario surface ──
// The configuration page's scenario preview lets the user exercise EVERY
// registry field. These validators normalise scenario-supplied values (they
// also guard real meta, which simply never carries these keys). Everything is
// null-safe: absent/invalid input → null → the field renders empty, exactly
// like today.
const pvStr = (v, cap) => {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s ? s.slice(0, cap) : null;
};
const pvInt = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.floor(n) : null;
};
const pvPos = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const pvNonNeg = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const pvBool = (v) => (typeof v === 'boolean' ? v : null);
// Task 142: real-engine parity — {stream.age} formats a NUMBER of hours
// compactly (formatHours: <24 → 'Nh', else floor(h/24)+'d'); strings pass
// through (scenario surface).
const pvAge = (v) => {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v < 24 ? `${v}h` : `${Math.floor(v / 24)}d`;
  return (v != null && v !== '') ? String(v).slice(0, 24) : null;
};
const pvList = (v, itemCap = 120, maxItems = 8) => {
  if (!Array.isArray(v)) return null;
  const items = [...new Set(v
    .map((x) => (typeof x === 'string' ? x.trim().slice(0, itemCap) : ''))
    .filter(Boolean))];
  return items.length ? items.slice(0, maxItems) : null;
};
// Task 143: number[] scenario fields ({stream.seasons} / {stream.episodes} /
// {stream.folderSeasons} / {stream.folderEpisodes} — docs type number[])
const pvNumList = (v, maxItems = 16) => {
  if (!Array.isArray(v)) return null;
  const items = v.map((x) => Number(x)).filter((n) => Number.isFinite(n)).map((n) => Math.floor(n));
  return items.length ? items.slice(0, maxItems) : null;
};
// '10d'/'12h'/'30m'/'2y' → hours (mirrors the reference preview's age input)
const pvAgeHours = (v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  const m = /^([0-9]+)([smhdy])$/i.exec(s);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  switch (m[2].toLowerCase()) {
    case 'm': return Math.round((n / 60) * 100) / 100;
    case 'h': return n;
    case 'd': return n * 24;
    case 'y': return n * 24 * 365;
    default: return null;
  }
};
// Stream types the scenario select offers (reference set). Real cards always
// fall through to 'http' — this addon serves direct/HTTP-hosted streams.
const SCENARIO_STREAM_TYPES = new Set([
  'p2p', 'live', 'stremio-usenet', 'archive', 'usenet', 'debrid', 'http',
  'external', 'youtube', 'error', 'statistic', 'info',
]);
// Debrid services for {service.*} tokens (id → { name, shortName }). Preview
// input only — the addon itself has no service integrations.
const SCENARIO_SERVICES = {
  realdebrid: { name: 'Real-Debrid', shortName: 'RD' },
  alldebrid: { name: 'AllDebrid', shortName: 'AD' },
  premiumize: { name: 'Premiumize', shortName: 'PM' },
  debridlink: { name: 'Debrid-Link', shortName: 'DL' },
  torbox: { name: 'TorBox', shortName: 'TB' },
  easynews: { name: 'Easynews', shortName: 'EN' },
  offcloud: { name: 'OffCloud', shortName: 'OC' },
  easydebrid: { name: 'EasyDebrid', shortName: 'ED' },
};

// ═══════════════ cleanReleaseTitle — Task 118 ═══════════════
// {stream.title} must be the CONTENT title, not the release string. Sources
// and extractors put several shapes into meta.title:
//   • raw page/release filename   "Kaiju.No.8.S02E01.2160p.DV.HEVC.HDR10…mkv"
//   • our curated display titles  "Kaiju No. 8 (4KHDHub 2160p) [12.4GB]"
//   • site rich titles            "[MoviesDrive 2160p WebDL HEVC]Name.2023… — file.mkv"
// Parse all of them down to the bare name ("Kaiju No. 8"), pass clean titles
// through untouched. Conservative by design: any parse that ends up empty or
// trivial falls back to the (cleaned) input, never null-out a real name.
const CLEAN_TITLE_EXT = /\.(?:mkv|mp4|avi|ts|m2ts|mov|wmv|flv|webm|m4v|mpg|mpeg)$/i;
// Quality/codec/source/size keywords that mark a parenthesised or bracketed
// group as a TAG (not part of the title).
const CLEAN_TITLE_TAG_GROUP = /[\[(][^\])]*?(?:(?:19|20)\d{2}|\d{3,4}[pi]\b|\b\d+k\b|\b(?:dv|dovi|hdr10?\+?|hlg|hevc|h\.?26[45]|x26[45]|avc|xvid|av1|web[ -]?(?:dl|rip)|webdl|webrip|bluray|blu[ -]?ray|bdrip|bd(?:25|50)|remux|hybrid|(?:8|10)bit|repack|proper|internal|remastered|extended|unrated|hdtv|dvdrip|hdts|cam(?:rip)?|aac|eac3|ac3|dts(?:-hd)?|truehd|atmos|ddp?\d?|flac|opus|dual[ -]?audio|dubbed|esubs?|complete[dm]?|upscale|4khdhub|moviesdrive|hdhub4u|uhdmovies|vegamovies|bollyflix|hdhub|hubcloud|hubdrive|phoenix)\b|\d+(?:\.\d+)?\s*[kmgt]b\b)[^\])]*?[\])]/gi;
// Task 119: container extensions + site/source tags that trail release
// filenames ("Sample Movie (2024).mkv.hdhub4u") — these end the title walk.
const CLEAN_TITLE_STOP = /^(?:(?:\d{3,4}[pi])|(?:19|20)\d{2}|s\d{1,2}(?:e\d{1,3})?|\d{1,2}x\d{2}|\d+(?:\.\d+)?(?:gb|mb|tb|kb)|dv|dovi|hdr10?\+?|hlg|hevc|h\.?26[45]|x26[45]|avc|xvid|av1|web-?dl|webdl|web-?rip|webrip|bluray|blu-?ray|bdrip|bd25|bd50|remux|hybrid|10bit|8bit|repack|proper|internal|remastered|extended|unrated|hdtv|dvdrip|hdts|cam|camrip|dubbed|dualaudio|multiaudio|complete[dm]?|upscale|aac|eac3|ac3|dts|truehd|atmos|ddp?\d?|flac|opus|mkv|mp4|avi|ts|m2ts|mov|wmv|flv|webm|m4v|mpg|mpeg|4khdhub|hdhub4u|hdhub|moviesdrive|uhdmovies|vegamovies|bollyflix|hubcloud|hubdrive|hublinks|hblinks|phoenix|mkvcage|toonshub|moviesmod|esubs?|subs?|download|fullmovie|freedownload)$/i;
// Task 119: language words that mark a SLASH-COMPOSITE token as release junk
// ("hindi/english", "5.1-english/esubs") — a standalone title word is never
// slashed, and "Kiss/Kill" contains no language/stop segment, so titles with
// slashes survive. Deliberately NOT applied to standalone tokens (a real
// title can contain a language word: "English Vinglish", "Hindi Medium").
const CLEAN_TITLE_LANG = /^(?:multi|hindi|english|tamil|telugu|malayalam|kannada|bengali|bangla|marathi|punjabi|gujarati|urdu|spanish|espanol|castellano|french|francais|german|deutsch|italian|korean|japanese|chinese|mandarin|cantonese|russian|arabic|turkish|portuguese|polish|dutch|swedish|danish|norwegian|finnish|greek|hebrew|persian|farsi|thai|vietnamese|indonesian|malay|filipino|tagalog|ukrainian|czech|hungarian|romanian|dual|audio|dubbed|esub?s?|subs?|fan+dubbed)$/i;
const CLEAN_TITLE_YEAR = /^(?:19|20)\d{2}$/;
const CLEAN_TITLE_SEPARATORS = /^[·|,\-–—]\s+|\s+[·|,\-–—]$/;
// Task 124: STRONG-ANCHORED MID-CUT classes (space-separated page titles).
// The Task 119 tail-pop only stripped STRONG junk at the END, so weak junk
// (language words / dubbed / dual-audio / ORG / V2 …) sitting BETWEEN the
// title and a strong tag survived: "Sample Movie (2024) Hindi Dubbed 1080p
// HDRip x264 AAC 700MB" → "Sample Movie (2024) Hindi Dubbed 1080p HDRip".
// STRONG = a token that alone marks release junk (anchor for the cut);
// WEAK = release-flavoured words that only die when a STRONG token follows
// (a real title can contain them: "English Vinglish", "Hindi Medium").
const CLEAN_TITLE_MIDCUT_STRONG = /^(?:\d{3,4}p|4k|\d+(?:\.\d+)?(?:gb|mb|tb|kb)|dv|dovi|hdr10\+?|hdr|sdr|hlg|hevc|h264|h265|x264|x265|avc|xvid|av1|webdl|webrip|bluray|blu-ray|bdrip|bd25|bd50|remux|hybrid|10bit|8bit|repack|proper|internal|remastered|extended|unrated|hdtv|dvdrip|dvdscr|hdrip|hdts|hdcam|predvd|prehd|sprint|camrip|cam|aac|eac3|ac3|dts|truehd|atmos|ddp?\d*|dd|flac|opus|mp3|mkv|mp4|avi|m2ts|mov|wmv|webm|m4v|mpg|mpeg|esubs?|subs?|subbed|dualaudio|multiaudio|complete|upscale|regraded|download|downloadable|fullmovie|freedownload|v\d+|org|org2|cleaned|clean|untouched|lineaudio|hq|webrotp)$/i;
const CLEAN_TITLE_MIDCUT_SITE = /(?:4khdhub|hdhub4u|hdhub|moviesdrive|uhdmovies|vegamovies|bollyflix|hubcloud|hubdrive|hublinks|hblinks|mkvcage|mkvcinemas|toonshub|moviesmod|movieshunt|1xbet|katmoviehd|jalshamoviez|extramovies|cinemavilla|dotmovies|world4ufree|9xmovies|mp4moviez|filmyzilla|filmywap|bolly4u|khatrimaza|moviesverse|moviesflix|hdmoviehub|torrentgalaxy|ytsmx|eztv|rarbg|webrotp|hdrip|dvdscr|predvd|prehd|hdcam)/i;
// soft qualifiers: strong alone, but ALSO allowed inside weak composite
// tokens ("[Hindi (Clean)+English]" strips as a unit)
const CLEAN_TITLE_MIDCUT_SOFT = /^(?:clean|cleaned|org|org2|untouched|hq|lineaudio|v\d+)$/i;
// WEAK tokens: language words + dub/sub/audio qualifiers. Reuses the
// slash-composite language list and adds page-title filler words.
const CLEAN_TITLE_MIDCUT_WEAK = /^(?:multi|hindi|english|tamil|telugu|malayalam|kannada|bengali|bangla|marathi|punjabi|gujarati|urdu|spanish|espanol|castellano|french|francais|german|deutsch|italian|korean|japanese|chinese|mandarin|cantonese|russian|arabic|turkish|portuguese|polish|dutch|swedish|danish|norwegian|finnish|greek|hebrew|persian|farsi|thai|vietnamese|indonesian|malay|filipino|tagalog|ukrainian|czech|hungarian|romanian|dual|audio|dubbed|esub?s?|subs?|fan+dubbed|movie|film)$/i;
// Task 119: STRONG junk tokens for the conservative TAIL-TRIM of strings the
// dotted token walk never touches (no dot-letter in the raw string — e.g.
// space-separated release tails "Name (2023) 2160p WebDL HEVC esub").
// Deliberately excludes bare years and SxxEyy/1x99 markers (a real title or
// curated episode label can end in those: "2012 (2009)", "Name S01E01") and
// standalone language words ("English Vinglish (2012)"). Curated '·'-rich
// titles keep their A12 pass-through contract (guarded by the caller).
const CLEAN_TITLE_TAIL_JUNK = /^(?:(?:\d{3,4}[pi])|\d+(?:\.\d+)?(?:gb|mb|tb|kb)|dv|dovi|hdr10?\+?|hdr|sdr|hlg|hevc|h\.?26[45]|x26[45]|avc|xvid|av1|web-?dl|webdl|web-?rip|webrip|bluray|blu-?ray|bdrip|bd25|bd50|remux|hybrid|10bit|8bit|repack|proper|internal|remastered|extended|unrated|hdtv|dvdrip|dvdscr|hdrip|hdts|hdcam|predvd|prehd|cam|camrip|dubbed|dualaudio|multiaudio|dual|audio|complete[dm]?|upscale|aac|eac3|ac3|dts|truehd|atmos|ddp?\d?|dd|ma|flac|opus|mkv|mp4|avi|ts|m2ts|mov|wmv|flv|webm|m4v|mpg|mpeg|4khdhub|hdhub4u|hdhub|moviesdrive|uhdmovies|vegamovies|bollyflix|hubcloud|hubdrive|hublinks|hblinks|phoenix|mkvcage|toonshub|moviesmod|esubs?|subs?|download|fullmovie|freedownload)$/i;

// Task 124: strong-anchored mid-cut — see the 3.5 comment inside
// cleanReleaseTitle. Returns the cut string, or null when nothing fired
// (no strong anchor, curated '·' title, cut would eat the whole string).
// Tokenisation keeps the ORIGINAL separators (split with captures) so dotted
// inputs keep their dots when only a suffix dies ("Sample.Movie.Hindi.Dubbed.
// 1080p.WEB-DL" → "Sample.Movie").
// Task 124: shared strong/weak token classifiers (mid-cut + leading strip).
// STRONG = a token that alone marks release junk (quality/codec/site/size).
const cleanTitleNorm = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '');
function cleanTitleIsStrong(tok) {
  if (CLEAN_TITLE_MIDCUT_SITE.test(tok)) return true;
  const n = cleanTitleNorm(tok);
  if (!n) return false;
  if (CLEAN_TITLE_MIDCUT_STRONG.test(n)) return true;
  // slash/plus composite ("dv/hevc/hindi/english", "hindi+english"): any
  // strong or language segment marks the whole token as release junk.
  if (/[+/_]/.test(tok)) {
    const segs = tok.split(/[+/_]/).map(cleanTitleNorm).filter(Boolean);
    if (segs.some((seg) => CLEAN_TITLE_MIDCUT_STRONG.test(seg) || CLEAN_TITLE_LANG.test(seg))) return true;
  }
  return false;
}
// WEAK = release-flavoured filler that only dies when a STRONG token
// follows (a real title can contain language words: "English Vinglish").
function cleanTitleIsWeak(tok) {
  const n = cleanTitleNorm(tok);
  if (!n) return false;
  if (CLEAN_TITLE_MIDCUT_WEAK.test(n)) return true;
  // composite ("[Hindi-English]", "[Hindi (Clean)+English]", "Dual-Audio"):
  // every letter-segment must read as release filler (weak / language /
  // soft qualifier) for the WHOLE token to die
  if (/[^a-z\d]/i.test(tok)) {
    const segs = String(tok).toLowerCase().split(/[^a-z]+/).filter(Boolean);
    if (segs.length > 1 && segs.every((seg) => CLEAN_TITLE_MIDCUT_WEAK.test(seg) || CLEAN_TITLE_LANG.test(seg) || CLEAN_TITLE_MIDCUT_SOFT.test(seg))) return true;
  }
  return false;
}
// Task 124 (prod verify P7/P10): junk can LEAD the string — CineWave/PixelDrain
// cards carry meta.title like "2160p [PixelDrain] Inception.2010.4K-2160p.SDR.
// …HEVC.x265-HDHub4u.Tv.mkv". The mid-cut bails when the anchor sits at index
// 0 and the dotted walk eats everything → raw fallback. Strip the CONTIGUOUS
// STRONG prefix ("2160p", then the leading bracket loop removes "[PixelDrain]")
// so the release name reaches the walk. All-tag strings ("2160p.DV.HEVC") and
// real-title heads ("Hindi Medium", "2012 (2009)", "Blade Runner 2049") bail.
function stripLeadingStrongTokens(s) {
  if (!s) return s;
  const SIZE_DOT = '\u0003';
  const work = String(s).replace(/(\d)\.(\d)/g, `$1${SIZE_DOT}$2`);
  const re = /[^\s._]+/g;
  const tokens = [];
  let m;
  while ((m = re.exec(work))) tokens.push({ tok: m[0], end: m.index + m[0].length });
  if (tokens.length < 2) return s;
  let j = 0;
  while (j < tokens.length && cleanTitleIsStrong(tokens[j].tok)) j++;
  // j = first non-strong index; nothing to strip (j===0) or the string is
  // ALL strong tags (j===tokens.length — the A20 all-tag fallback) → keep
  if (j === 0 || j >= tokens.length) return s;
  const out = work.slice(tokens[j - 1].end).split(SIZE_DOT).join('.').replace(/^[\s._]+/, '').trim();
  return (out && out.length >= 2) ? out : s;
}

function strongAnchoredMidCut(s) {
  if (!s || s.includes('·')) return null;
  // digit.digit dots ("18.9GB", "12.4GB") are SIZE decimals, not release-name
  // separators — protect them so "18.9GB" stays ONE token (a naive split
  // made "18" + "9GB", leaving "Movie Name 18" behind after the cut)
  const SIZE_DOT = '\u0003';
  const work = String(s).replace(/(\d)\.(\d)/g, `$1${SIZE_DOT}$2`);
  // tokens with their ORIGINAL char offsets — the cut is a contiguous
  // suffix, so the kept head is the original string truncated at the last
  // kept token's end (byte-exact: "Kaiju No. 8" keeps its abbreviation dot)
  const tokens = [];
  const re = /[^\s._]+/g;
  let m;
  while ((m = re.exec(work))) tokens.push({ tok: m[0], end: m.index + m[0].length });
  if (tokens.length < 2) return null;
  const isStrong = cleanTitleIsStrong;
  const isWeak = cleanTitleIsWeak;
  const isStop = (tok) => {
    // bare year or year-paren (title contract: keep the year)
    if (/^\(?(?:19|20)\d{2}\)?$/.test(String(tok).trim())) return true;
    return !isWeak(tok); // any non-weak real word stops the walk
  };
  // first strong token index
  let firstStrong = -1;
  for (let t = 0; t < tokens.length; t++) {
    if (isStrong(tokens[t].tok)) { firstStrong = t; break; }
  }
  if (firstStrong <= 0) return null;
  let end = firstStrong;
  while (end > 0 && !isStop(tokens[end - 1].tok)) end--;
  // guard: a cut that would leave a single token ("Sample Movie 2160p" →
  // "Sample" because "Movie" reads weak; "The Movie 1080p") is wrong — bail
  // and let the conservative tail-pop do its safer work downstream
  if (end <= 1) return null;
  // guard: a cut that stripped weak filler and would leave only an article
  // ("A Movie 1080p" → "A") is wrong — keep the original instead. Real two-
  // word heads ("The Grey 1080p" → "The Grey") had no stripping (end ===
  // firstStrong) and keep their cut.
  if (end === 2 && end < firstStrong && /^(?:the|a|an|le|la|el|los|las|der|die|das|il)$/i.test(String(tokens[0].tok).trim())) return null;
  // cut the SUFFIX at the last kept token's end — everything from the first
  // stripped weak token (if any) through the anchor onward dies together
  const out = work.slice(0, tokens[end - 1].end).split(SIZE_DOT).join('.').replace(/[\s._]+$/, '').trim();
  if (!out || out.replace(/[^\w]/g, '').length < 2) return null;
  return out !== s ? out : null;
}

function cleanReleaseTitle(raw) {
  if (raw == null) return null;
  let s = String(raw)
    .replace(INVISIBLE_CHARS, '')
    .replace(/\u00a0/g, ' ')
    .trim();
  if (!s) return null;

  // 1. Container extension, extractor rich-title separators.
  s = s.replace(CLEAN_TITLE_EXT, '');
  s = s.split(/\s+[—–]\s+|\s+--\s+/)[0].trim();

  // 2. Leading junk loop — bracket tags AND strong tokens alternate at the
  //    head ("[MoviesDrive] Name 2023 1080p", "2160p [PixelDrain]
  //    Inception.2010…mkv"): strip until stable. Years never strip here (a
  //    leading bare year can be title content: "2012").
  let prevLead;
  do {
    prevLead = s;
    s = s.replace(/^\s*(?:\[[^\]]*\]\s*)+/, ''); // "[MoviesDrive …]", "[YTS]"
    s = stripLeadingStrongTokens(s);             // "2160p [PixelDrain] …"
  } while (s !== prevLead);
  if (!s) return null;

  // 3. Parenthesised/bracketed tag groups anywhere ("(4KHDHub 2160p)",
  //    "[12.4GB]") — repeat until stable for nested neighbours.
  //    Task 119 (user contract): a BARE YEAR PAREN "(2024)" is part of the
  //    display title — "Sample Movie (2024)" must survive cleaning (their
  //    example's good line) — so protect it from the tag-group loop. Groups
  //    with anything besides the year keep dying as tags.
  const yearParens = [];
  s = s.replace(/\((\s*(?:19|20)\d{2}\s*)\)/g, (m, inner) => {
    yearParens.push(`(${inner.trim()})`);
    return `\u0002${yearParens.length - 1}\u0002`;
  });
  let prev;
  do { prev = s; s = s.replace(CLEAN_TITLE_TAG_GROUP, ' '); } while (s !== prev);
  s = s.replace(/\u0002(\d+)\u0002/g, (m, i) => yearParens[Number(i)] ?? '');
  s = s.replace(/\s{2,}/g, ' ').replace(CLEAN_TITLE_SEPARATORS, '').replace(CLEAN_TITLE_SEPARATORS, '').trim();
  if (!s) return null;

  // 3.5 Task 124: STRONG-ANCHORED MID-CUT — kills the space-separated class
  //  the dotted walk and the tail-pop both miss ("Sample Movie (2024) Hindi
  //  Dubbed 1080p HDRip x264 AAC 700MB" kept "Hindi Dubbed 1080p HDRip").
  //  Cut at the FIRST strong token, then walk backwards stripping WEAK
  //  tokens (languages/dub/sub/audio filler). Bare years and year-parens
  //  STOP the backward walk, so "Sample Movie (2024)", "Blade Runner 2049",
  //  "2012 (2009)" and "English Vinglish (2012)" keep their numbers. Never
  //  fires on curated '·'-rich titles or strings with no strong token.
  const midCut = strongAnchoredMidCut(s);
  if (midCut) s = midCut;

  // 3.6 Orphan bracket cleanup — malformed page titles ("Sample Movie 2024)")
  //  leave an unbalanced trailing ')' (or leading '('); strip only the
  //  unbalanced excess at the edges.
  const opens = (s.match(/\(/g) || []).length;
  const closes = (s.match(/\)/g) || []).length;
  if (closes > opens) s = s.replace(/\)+$/, '').trim();
  else if (opens > closes) s = s.replace(/^\(+/, '').trim();
  if (!s) return null;

  // 4. Token walk — only for strings that LOOK like dotted release names
  //    (a '.' immediately followed by a letter). Curated titles use spaces
  //    and "·"/"—" separators; "12.4GB" digits keep them out of this class,
  //    so curated titles pass through without any stop-token risk.
  //    Task 119: non-dotted NON-curated strings still get a conservative
  //    TAIL-TRIM of strong junk tokens ("Name (2023) 2160p WebDL HEVC esub"
  //    → "Name (2023)") — never touches '·'-rich curated titles, bare years,
  //    SxxEyy labels or standalone language words.
  if (!/\.[a-zA-Z]/.test(String(raw))) {
    if (!s.includes('·')) {
      const parts = s.split(/\s+/).filter(Boolean);
      while (parts.length > 1) {
        const last = parts[parts.length - 1].replace(CLEAN_TITLE_SEPARATORS, '');
        if (last && CLEAN_TITLE_TAIL_JUNK.test(last)) { parts.pop(); continue; }
        break;
      }
      const trimmed = parts.join(' ').replace(CLEAN_TITLE_SEPARATORS, '').replace(CLEAN_TITLE_SEPARATORS, '').trim();
      if (trimmed && trimmed !== s) return trimmed;
    }
    return s;
  }
  // Release-ish only: a trailing standalone size / resolution is a tag.
  s = s.replace(/\s+\d+(?:\.\d+)?\s*[kmgt]b$/i, '').trim();
  s = s.replace(/\s+\d{3,4}[pi]$/i, '').trim();
  if (!s) return null;

  // Protect real abbreviation dots ("Kaiju.No.8" → "Kaiju No. 8", not
  // "Kaiju No 8") from the dot-splitter; the placeholder carries its own
  // word boundary so the split keeps "No." as its own token.
  s = s.replace(/\b(No|Mr|Mrs|Dr|St|Ms|Prof|Jr|Sr|Vs|Vol|Pt)\./gi, '$1\u0001 ');
  const tokens = s.split(/[\s._]+/).filter(Boolean);
  const kept = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (/^[-–][\w]/.test(token)) break;            // "-GROUP" release group
    const bare = token.replace(/^[-–—]+|[-–—]+$/g, '');
    // Task 119: a slash-composite whose segments read as release junk
    // ("hevc/hindi/english", "hindi/english") ends the title — see
    // CLEAN_TITLE_LANG (standalone language words are NOT stops).
    if (bare.includes('/') && bare.split('/').some((seg) => CLEAN_TITLE_STOP.test(seg) || CLEAN_TITLE_LANG.test(seg))) break;
    if (CLEAN_TITLE_STOP.test(bare)) {
      // "1917.2019.2160p" / "Blade.Runner.2049.2017.2160p": a year token
      // directly followed by ANOTHER year is part of the title — keep it.
      const next = tokens[i + 1] && tokens[i + 1].replace(/^[-–—]+|[-–—]+$/g, '');
      if (CLEAN_TITLE_YEAR.test(bare) && CLEAN_TITLE_YEAR.test(next || '')) {
        kept.push(bare);
        continue;
      }
      break;
    }
    kept.push(token);
  }
  let out = kept.join(' ').replace(/\u0001/g, '.').replace(/\s{2,}/g, ' ').trim();
  // A parse that ate everything (title IS a tag-looking word) → keep input.
  if (!out || out.replace(/[^\w]/g, '').length < 2) out = s.replace(/\u0001/g, '.');
  return out || null;
}

// ── Task 370: the SERVER identity chain, module-level ──
// Byte-for-byte the same chain fieldsForStream has run since Task 213/215/216
// (meta.serverName → meta.extractorLabel → meta.provider → meta.subSource,
// every link junk-guarded, "HubCloud (FSL)" → "FSL", URL-host family fallback).
// WHY it moved to module scope: the WIRE layer must stamp the IDENTICAL value
// into behaviorHints.indexer (StreamResolver card build) so AIOStreams'
// {stream.indexer} renders exactly what {stream.server} renders here — one
// derivation, two surfaces, no drift. Exported for the wire layer and tests.
// Task 370 ROUTER GUARD (user ask: "servers like FSL, mega, pixeldrain"):
// measured on prod-shaped data — nuvio-routed sources (uhdmovies, movieshunt,…)
// carry meta.extractorLabel = 'Nuvio' (NuvioExtractor.label — the RELAY API,
// not a delivery host), and the old chain served it verbatim, so
// {stream.server} rendered "Nuvio" instead of the real delivery host. The
// routing-only extractor labels below never name a server; skipping them lets
// the chain fall through to the URL-host family fallback (googleusercontent →
// HubCDN, r2.dev → R2, fsl-buckets → FSL, …). Delivery-page labels
// (HubCloud, DoodStream, FileMoon, Megaplay, …) stay — they ARE where the
// file lives.
// Task 370 SERVICE-TOKEN GUARD (bug hunt): AIOStreams' base StreamParser runs
// parseServiceData over our ORIGINAL name text (packages/core/src/parser/
// streams.ts getServiceRegexes over SERVICE_DETAILS knownNames) — a server
// label shaped like a debrid short-name ("Aio" from aio.example.com, "Nzb",
// "Trb", or a stamped "DL"/"TB") makes their engine classify our direct-http
// cards as DEBRID (false service → wrong type/badges/cached logic). Server
// labels never ARE debrid services here, so the short-name class is junk by
// definition. buildName's native line and enrichMeta §11 subSource use the
// same guard (exported) — name line, template token and wire stamp agree.
const SERVICE_TOKEN_RE = /^(rd|ad|pm|dl|tb|en|oc|pp|po|sn|nd|am|aio|nzb|trb|pkp|real-?debrid|all-?debrid|premiumize|debrid-?link|torbox|easynews|offcloud|pikpak|put\.?io|stremio-?nntp)$/i;
const SERVER_JUNK_RE = /^(hls|dash|direct|download|stream(ing)?|video|play|watch|file|link|server|main|default|auto|best|original|mp4|mkv|webm|m3u8|multi|dual|sub(s)?|dub(s)?|unknown|null|undefined|n\/a|nuvio|proxy|embed|external|vidking)$/i;
const isJunkServerToken = (v) => {
  const s = String(v ?? '').trim();
  if (!s || s.length > 120) return true;                 // empty / absurd
  if (SERVER_JUNK_RE.test(s)) return true;               // 'hls', 'direct', ...
  if (SERVICE_TOKEN_RE.test(s)) return true;             // debrid short-name shapes
  if (/^https?:\/\//i.test(s)) return true;              // a URL is not a name
  if (/^[0-9a-f]{16,}$/i.test(s.replace(/[-_.]/g, ''))) return true; // hex blobs / random ids
  return false;
};
const cleanServerIdentity = (raw) => {
  const v = raw == null ? null : String(raw).trim();
  if (!v || isJunkServerToken(v)) return null;
  const paren = v.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (paren) {
    const prefix = paren[1].trim();
    const tail = paren[2].trim();
    if (tail && !isJunkServerToken(tail)) return tail;   // 'HubCloud (FSL)' → 'FSL'
    if (prefix && !isJunkServerToken(prefix)) return prefix; // 'HubCloud (Download)' → 'HubCloud'
    return null;
  }
  return v;
};
function deriveServerIdentity(meta, urlStr) {
  let serverValue = null;
  for (const link of [meta?.serverName, meta?.extractorLabel, meta?.provider, meta?.subSource]) {
    const v = cleanServerIdentity(link);
    if (v) { serverValue = v.slice(0, 120); break; }
  }
  if (!serverValue && urlStr) {
    // FINAL fallback — derived from the stream URL host (never a per-source
    // hardcode): known CDN families render their real name (mirrors the
    // Task 213 DIRECT_SERVER_NAMES set); any other host renders its first
    // meaningful label. Junk-guarded: IP literals, hex-slab hosts and stub
    // labels stay null — an honest void beats a made-up name.
    try {
      const host = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, '');
      if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host) && !/^[0-9a-f]{16,}\./.test(host)) {
        const SERVER_FAMILIES = [
          [/pixeldrain/, 'Pixeldrain'],
          [/r2\.dev$|r2\.cloudflarestorage/, 'R2'],
          [/fileshub|fsl-buckets/, 'FSL'],
          [/files\.jiomovies/, 'FSLv2'],
          [/googleusercontent/, 'HubCDN'],
          [/hubcloud/, 'HubCloud'],
          [/hubdrive/, 'HubDrive'],
          [/gofile/, 'Gofile'],
        ];
        const fam = SERVER_FAMILIES.find(([re]) => re.test(host));
        if (fam) {
          serverValue = fam[1];
        } else {
          const label = host.split('.')[0];
          // Task 216: NO RANDOM STRINGS AND NUMBERS (user contract) — proxy
          // worker hosts like sweet-pond-114b.terapiyo244.workers.dev used to
          // derive "Sweet-pond-114b". A label carrying a digit or a three-part
          // word-word-id shape is a generated host id, not a server name —
          // skip it (an honest void beats a made-up name).
          if (label.length > 2 && !/^[0-9a-f]{12,}$/.test(label) && !SERVER_JUNK_RE.test(label)
              && !/\d/.test(label) && label.split('-').length < 3) {
            serverValue = label.charAt(0).toUpperCase() + label.slice(1);
          }
        }
      }
    } catch { /* not a URL — stays null (honest void) */ }
  }
  return serverValue;
}

// ── Task 370: {stream.site} population — release-name site tokens ──
// The reference pipeline populates {stream.site} via @viren070/parse-torrent-
// title (packages/core/src/parser/streams.ts getParsedFile → FileParser →
// PTT): the www/domain token carried IN THE RELEASE NAME ("…-[www.UHDMovies.
// win].mkv" → site "www.UHDMovies.win"). Our sources never stamp meta.site,
// so the token rendered empty on every real card (the user's "{stream.site}
// is not working"). This derives it from the raw release/page text with the
// SAME shapes PTT 0.9.2 uses (handlers 5, 393–398, in PTT's order — 391/392
// are eztv-specific, handler 6 is a no-value remove). Differential-tested
// against the real PTT package in scripts/task370_parity_server_site.mjs.
const SITE_PATTERNS = [
  { re: /^(www?[., ][\w-]+[. ][\w-]+(?:[. ][\w-]+)?)\s+-\s*/i, g: 1 },
  { re: /\[([^\[\].]+\.[^\].]+)\](?:\.\w{2,4}$|\s)/i, g: 2 },
  { re: /[{\[(](www.\w*.\w+)[)}\]]/i, g: 1 },
  { re: /[[({\u3010].*?((?:www?.?)?(?:\w+-)?\w+(?:[.\s](?:com|org|net|ms|tv|mx|co|party|vip|nu|pics))\b).*?[\])\u3011]/i, g: 1 },
  { re: /-(www\.[\w-]+\.[\w-]+(?:\.[\w-]+)*)\.(\w{2,4})$/i, g: 1 },
  { re: /\[([^\[\].]+\.[^\].]+)\](?:\.\w{2,4})?(?:$|\s)/i, g: 1 },
  { re: /[{\[(](www\.[\w-]+\.[\w-]+(?:\.[\w-]+)*)[)}\]]/i, g: 1 },
];
function deriveReleaseSite(meta, urlStr) {
  // Rawer-first: the stashed release name (playimdb/imdbplay file names), the
  // page/release title every source stamps, then the URL basename (direct
  // file hosts often carry the release filename). First hit wins.
  const texts = [
    meta?.releaseName,
    meta?.title,
    (() => { try { return urlStr ? decodeURIComponent(new URL(urlStr).pathname.split('/').pop() || '') : ''; } catch { return ''; } })(),
  ];
  for (const text of texts) {
    // PTT runs its size handler (154: \b\d+(.|,)\d+?(MB|GB|TB)\b, remove)
    // BEFORE the site handlers — "[12.4GB]" never reaches the site match
    // there. Mirror the strip so "[2.5GB]" brackets can't pose as sites.
    // Bounded work: page titles can be long; site tokens live in the first
    // 300 chars by construction (domain tokens at the name's head/tail).
    const s = String(text || '').slice(0, 300).replace(/\b\d+(?:[.,]\d+)?[\s-]?(?:KB|MB|GB|TB)\b/gi, '');
    if (!s) continue;
    for (const { re, g } of SITE_PATTERNS) {
      const m = s.match(re);
      const value = m ? String(m[g] ?? '').trim() : '';
      // domain-shaped or nothing: a dot is what makes a site token a site
      if (value && value.includes('.') && value.length <= 60 && !/\s/.test(value)) {
        return value;
      }
    }
  }
  return null;
}

function fieldsForStream(meta, stream, addonName, extras = {}) {
  const height = Number(meta?.height) || 0;
  const resolution = height >= 2160 ? '2160p'
    : height >= 1440 ? '1440p'
    : height >= 1080 ? '1080p'
    : height >= 720 ? '720p'
    : height >= 480 ? '480p'
    : height >= 360 ? '360p' : null;
  const bytes = Number(meta?.bytes) > 0 ? Number(meta.bytes) : null;
  const urlStr = String(extras.url || '');
  const proxied = /\/(range-)?proxy(\?|$|\/)/.test(urlStr);
  const { filename, container, extension } = deriveFileMeta(
    urlStr, proxied, meta?.format,
    // Task 371: the reference's filename ingestion order (parser/streams.ts
    // getFilename → behaviorHints.filename, base.ts:626 stream.filename) —
    // the explicit card filename beats the URL basename when both exist.
    pvStr(meta?.filename, 300) || pvStr(stream?.filename, 300)
      || pvStr(stream?.behaviorHints?.filename, 300)
  );
  // Task 370: the SERVER identity chain now lives at module level
  // (deriveServerIdentity above) so the wire layer stamps the IDENTICAL value
  // into behaviorHints.indexer — {stream.server} here == {stream.indexer}
  // inside AIOStreams. Semantics unchanged since Task 213/215/216: per-source
  // server labels first (MegaPlay SUB/DUB, Itachi rows, RiveStream…,
  // extractor labels "HubCloud (FSL)" → "FSL", 4khdhub subSource, …), every
  // link junk-guarded, URL-host family fallback last (Pixeldrain/R2/FSL/…).
  const serverValue = deriveServerIdentity(meta, urlStr);

  const codes = (Array.isArray(meta?.countryCodes) ? meta.countryCodes : [])
    .map((c) => String(c || '').toLowerCase().trim())
    .filter((c) => c && c !== 'multi'); // 'multi' is not a language (same as the default card display)
  const langNames = [...new Set(codes.map((c) => LANGUAGE_MAP[c]?.[0]).filter(Boolean))];
  const langEmojis = [...new Set(codes.map((c) => LANGUAGE_MAP[c]?.[1]).filter(Boolean))];
  const langCodes = [...new Set(codes.map((c) => (LANGUAGE_MAP[c] ? c.toUpperCase() : null)).filter(Boolean))];
  const smallLangCodes = langCodes.map((c) => makeSmall(c));

  const subTracks = Array.isArray(meta?.subtitles) ? meta.subtitles : [];
  // Task 142 (real-engine parity): subtitle langs arrive as CODES ('en'),
  // full NAMES ('English') or provider labels — normalise through the same
  // name→code resolver the languageCode/languageEmoji modifiers use, so
  // {stream.subtitleCodes}/{stream.subtitleEmojis} populate for real cards
  // whose meta.subtitles carry display names (measured: torrentio community
  // template's "Subs / 🇬🇧" segment rendered empty because subCodes held
  // 'english', which LANGUAGE_MAP — keyed by code — could not resolve).
  const subCodes = [...new Set(subTracks.map((t) => {
    const raw = String(t?.lang || '').toLowerCase().trim();
    if (!raw) return '';
    const code = normaliseLangCode(raw);
    if (LANGUAGE_MAP[code]) return code;
    const byName = Object.entries(LANGUAGE_MAP).find(([, [n]]) => n.toLowerCase() === raw);
    return byName ? byName[0] : raw;
  }).filter(Boolean))];
  const subNames = [...new Set(subCodes.map((c) => LANGUAGE_MAP[c]?.[0]).filter(Boolean))];
  const subEmojis = [...new Set(subCodes.map((c) => LANGUAGE_MAP[c]?.[1]).filter(Boolean))];

  const visualTags = meta?.hdr
    ? [...new Set(String(meta.hdr).split(/[,/]/).map((s) => s.trim()).filter(Boolean))]
    : null;
  const audioTags = meta?.audioCodec ? [String(meta.audioCodec)] : null;
  const audioChannels = meta?.audioChannels ? [String(meta.audioChannels)] : null;
  const encode = meta?.codec
    ? String(meta.codec)
    : (typeof meta?.codecs === 'string'
      ? (meta.codecs.includes('avc1') ? 'AVC'
        : meta.codecs.includes('hvc1') || meta.codecs.includes('hev1') ? 'HEVC'
          : meta.codecs.includes('av01') ? 'AV1' : null)
      : null);

  // user.resolutions: the configured quality whitelist, in canonical form
  const ac = extras.config || {};
  const resByTier = [['res_2160', '2160p'], ['res_1440', '1440p'], ['res_1080', '1080p'], ['res_720', '720p'], ['res_480', '480p'], ['res_360', '360p']];
  // Task 371: real installs ride the NORMALIZED config — normalizeConfig
  // converts the res_ toggles into cfg.heights ([2160,1080]) and drops the
  // raw keys, so the old raw-key read measured {user.resolutions} absent on
  // EVERY real card (live sweep). The heights channel is primary; the raw
  // read stays as the legacy/scenario fallback.
  const userResolutions = (Array.isArray(ac?.heights) && ac.heights.length
    ? ac.heights.map((h) => `${Number(h)}p`)
    : resByTier
      .filter(([key]) => ac[key] === 'on' || ac[key] === true)
      .map(([, label]) => label));
  const userRes = userResolutions.length ? userResolutions : null;

  const requestType = extras.requestType === 'series' ? 'series' : extras.requestType === 'movie' ? 'movie' : null;
  let metadataSeason = Number.isFinite(extras.requestSeason) ? extras.requestSeason : null;
  let metadataEpisode = Number.isFinite(extras.requestEpisode) ? extras.requestEpisode : null;
  if (metadataSeason === null && metadataEpisode === null && requestType === 'series' && typeof extras.requestId === 'string') {
    const parts = extras.requestId.split(':');
    const s = parseInt(parts[1], 10);
    const e = parseInt(parts[2], 10);
    if (Number.isFinite(s)) metadataSeason = s;
    if (Number.isFinite(e)) metadataEpisode = e;
  }

  // Task 143: docs u* contract — "languages filtered to those you have
  // configured (preferred, required, or included but not excluded)". The
  // preview scenario supplies the configured lists (extras.user); real cards
  // have no language configuration, so the lists pass through unfiltered.
  const uIn = extras.user && typeof extras.user === 'object' ? extras.user : null;
  const uList = (key) => {
    const v = uIn?.[key];
    return Array.isArray(v) && v.length ? v.map((i) => String(i).slice(0, 80)) : null;
  };
  const userLanguagesList = uList('languages');
  // docs: "{user.subtitles} — Configured subtitles, falling back to languages
  // when unset"
  const userSubtitlesList = uList('subtitles') ?? userLanguagesList;
  // Task 143: the u* filter matches across the docs' accepted shapes — a
  // user list may hold NAMES ('English') or ISO codes ('en'); stream lists
  // hold names / codes / emojis. Everything resolves to a base code before
  // comparing (English→en, EN→en, 🇺🇸→en).
  const emojiToCode = (v) => {
    for (const [code, [, emoji]] of Object.entries(LANGUAGE_MAP)) if (emoji === v) return code;
    return null;
  };
  const langCodeOf = (value) => {
    const s = String(value ?? '').trim();
    if (!s) return null;
    const asEmoji = emojiToCode(s);
    if (asEmoji) return normaliseLangCode(asEmoji);
    return normaliseLangCode(languageCode(s));
  };
  const userLangCodeSet = new Set((userLanguagesList ?? []).map(langCodeOf).filter(Boolean));
  const userSubCodeSet = new Set((userSubtitlesList ?? []).map(langCodeOf).filter(Boolean));
  const filterByUserLang = (list, set) => {
    if (!set || !set.size) return list;
    return list.filter((x) => set.has(langCodeOf(x)));
  };
  const uLangNames = filterByUserLang(langNames, userLangCodeSet);
  const uLangCodes = filterByUserLang(langCodes, userLangCodeSet);
  const uLangEmojis = filterByUserLang(langEmojis, userLangCodeSet);
  // small-caps variants are 1:1 maps of the code lists — derive from the
  // FILTERED codes (a small-caps string can't round-trip langCodeOf)
  const uSmallLangCodes = uLangCodes.map((c) => makeSmall(c));
  const uSubNames = filterByUserLang(subNames, userSubCodeSet);
  const uSubCodes = filterByUserLang(subCodes, userSubCodeSet);
  const uSubEmojis = filterByUserLang(subEmojis, userSubCodeSet);

  // Task 302: the card's bitrate in bps — ANY obtainable provenance (see the
  // streamSection.bitrate note): real manifest BANDWIDTH, else the honest
  // direct-file estimate/declaration. Computed once, feeds bitrate+bitrateMbps.
  const bitrateBps = Number(meta?.bandwidth) > 0 ? Number(meta.bandwidth)
    : Number(meta?.bitrateEstimate) > 0 ? Number(meta.bitrateEstimate) : null;

  // Task 371: the reference's derived season/episode display family (base.ts
  // getPaddedNumber forms): seasons [1] → 'S01', [1,3] → 'S01-03'; episodes
  // [5] → 'E05'; seasonEpisode = ['S01','E05']. enrichMeta §12 (PTT) stamps
  // the raw lists on real cards; the preview scenario supplies them too.
  const seasonsList = pvNumList(meta?.seasons);
  const episodesList = pvNumList(meta?.episodes);

  const streamSection = {
    ...sectionDefaults('stream'),
    // scenario overrides first: explicit filename/folderName input beats URL
    // derivation (real meta never carries these keys — derivation unchanged)
    filename: pvStr(meta?.filename, 300) || filename
      || pvStr(stream?.filename, 300) || pvStr(stream?.behaviorHints?.filename, 300),
    // Task 371: {stream.folderName} was REGISTERED but its only feed was
    // meta.folderName, which real meta never carries — measured ABSENT on
    // every card while the reference populates it (base.ts:627
    // stream.folderName ← behaviorHints.folderName via getFolder). Same
    // ingestion chain here; a meta stamp still wins (sources know better).
    folderName: pvStr(meta?.folderName, 300)
      || pvStr(stream?.folderName, 300) || pvStr(stream?.behaviorHints?.folderName, 300),
    container,
    extension,
    size: bytes,
    folderSize: pvPos(meta?.folderSize),
    // Task 302: bitrate rides ANY obtainable provenance — the HLS manifest's
    // real BANDWIDTH first, then the honest direct-file figure (enrichMeta
    // §10c bytes÷runtime estimate, §10d explicit "X kbps" title tokens).
    // bitrateEstimate previously never reached custom templates at all, so a
    // direct-file card could not render {stream.bitrate} even when the
    // estimate existed — the "20Mbps/20Kbps speed for all sources that
    // support it" gap. Manifest bandwidth keeps priority (measured beats
    // derived); {stream.bitrate} renders through formatBitrate's auto-unit
    // ladder (bps→Kbps→Mbps→Gbps), so Kbps-class figures show as Kbps.
    bitrate: bitrateBps,
    // Task 137: bitrate as Mbps (one decimal) — directly renders the
    // "20mb speed" class of metadata the HLS manifests report.
    bitrateMbps: bitrateBps > 0 ? Math.round(bitrateBps / 100000) / 10 : null,
    // Task 217: {stream.mediaInfoQuality} was REGISTERED but never fed — any
    // template carrying it rendered empty on every card. The honest source is
    // the metaProbe HLS RESOLUTION attribute (quality measured off the actual
    // stream, not parsed from a title) — metaProbe.js stamps
    // meta.mediaInfoQuality and this renders it; cards without a probe stay
    // absent (the 3-branch contract).
    mediaInfoQuality: pvStr(meta?.mediaInfoQuality, 40),
    // Task 137: real metadata enrichMeta already parsed but the formatter
    // never exposed: bit depth (10-bit/8-bit), special release tags
    // (PROPER/REPACK/EXTENDED/IMAX/…), the UHD/FHD/HD label and the
    // sub-source host the stream came from.
    bitDepth: meta?.bitDepth ? String(meta.bitDepth) : null,
    specialTags: meta?.specialTags ? String(meta.specialTags) : null,
    resolutionLabel: meta?.resolutionLabel ? String(meta.resolutionLabel) : null,
    subSource: meta?.subSource ? String(meta.subSource) : null,
    quality: meta?.sourceType ? String(meta.sourceType) : null,
    resolution,
    encode,
    languages: langNames.length ? langNames : null,
    languageCodes: langCodes.length ? langCodes : null,
    languageEmojis: langEmojis.length ? langEmojis : null,
    smallLanguageCodes: smallLangCodes.length ? smallLangCodes : null,
    uLanguages: uLangNames.length ? uLangNames : null,
    uLanguageCodes: uLangCodes.length ? uLangCodes : null,
    uLanguageEmojis: uLangEmojis.length ? uLangEmojis : null,
    uSmallLanguageCodes: uSmallLangCodes.length ? uSmallLangCodes : null,
    subtitles: subNames.length ? subNames : null,
    subtitleCodes: subCodes.length ? subCodes : null,
    subtitleEmojis: subEmojis.length ? subEmojis : null,
    smallSubtitleCodes: subCodes.length ? subCodes.map((c) => makeSmall(c)) : null,
    uSubtitles: uSubNames.length ? uSubNames : null,
    uSubtitleCodes: uSubCodes.length ? uSubCodes : null,
    uSubtitleEmojis: uSubEmojis.length ? uSubEmojis : null,
    uSmallSubtitleCodes: uSubCodes.length ? uSubCodes.map((c) => makeSmall(c)) : null,
    // Task 142: real AIOStreams parity — subbed/dubbed are ADVERTISED stream
    // fields in the real engine. Task 371: the reference stamps them as
    // ALWAYS-BOOOLEAN (subbed = parsed.subbed || !!parsed.subtitles.length,
    // dubbed = parsed.dubbed || false), so unknown now renders false — the
    // same branch their cards take. Source stamps (meta.hasSubtitles/isDub)
    // still win over the absent-default.
    subbed: meta?.subbed != null ? !!meta.subbed
      : meta?.hasSubtitles != null ? !!meta.hasSubtitles
      : subTracks.length > 0,
    dubbed: meta?.dubbed != null ? !!meta.dubbed : (meta?.isDub != null ? !!meta.isDub : false),
    // Task 142: real AIOStreams parity (packages/core/src/formatters/base.ts
    // getters) — the joke-named field is an ALIAS of the language-emoji
    // variants list (their languageVariants().usEmojis / userUsEmojis):
    // community templates may reference it.
    wedontknowwhatakilometeris: langEmojis.length ? langEmojis : null,
    uWedontknowwhatakilometeris: uLangEmojis.length ? uLangEmojis : null,
    visualTags: visualTags && visualTags.length ? visualTags : null,
    audioTags: audioTags && audioTags.length ? audioTags : null,
    audioChannels: audioChannels && audioChannels.length ? audioChannels : null,
    // Task 143: track[] fields — the docs' ::where/::pluck/::each surface.
    // audioTracks arrives only from the preview scenario (no real probing
    // yet); subtitleTracks prefers a rich scenario list and falls back to
    // the lang-only list built from meta.subtitles (real + preview).
    audioTracks: pvTrackList(meta?.audioTracks),
    subtitleTracks: pvTrackList(meta?.subtitleTracks)
      ?? (subTracks.length
        ? subTracks.slice(0, 16).map((t) => {
            const lang = String(t?.lang || '').trim().slice(0, 80);
            return lang ? { lang } : null;
          }).filter(Boolean)
        : null),
    releaseGroup: meta?.releaseGroup ? String(meta.releaseGroup) : null,
    network: meta?.streamingPlatform ? String(meta.streamingPlatform) : null,
    // Task 143: remaining docs Release / Season-Episode fields materialise
    // from meta. Task 371: enrichMeta §12 now stamps the whole family from
    // the SAME parser the reference runs (@viren070/parse-torrent-title), so
    // seasons/episodes/year/editions/booleans render on REAL cards too.
    // BOOLEANS ARE ALWAYS PRESENT (reference law, base.ts convertStreamTo
    // ParseValue): proper/repack/regraded/uncensored/unrated/upscaled/
    // hasChapters/seasonPack/idMatched stamp ?? false there — isPresent(false)
    // is TRUE in their compile.ts, so the 3-branch form renders the FALSE
    // branch, never the absent one. The reference's own tamtaro preset
    // ({stream.seasonPack["❖ "||"◈ "||""]}) shows ◈ on every movie card in
    // AIOStreams — the Task 143 absent-render guess diverged and is corrected
    // here ("exactly same engine", user law). The one boolean the reference
    // leaves nullable is freeleech (?? null); remastered is hard-null.
    // Task 370: {stream.site} parity — sources never stamp meta.site, so the
    // token rendered empty on every real card. When no explicit stamp exists,
    // derive the release-name site token the same way the reference pipeline
    // does (parse-torrent-title over the release text).
    site: pvStr(meta?.site, 120) || deriveReleaseSite(meta, urlStr),
    country: pvStr(meta?.country, 40),
    date: pvStr(meta?.date, 32),
    episodeTitle: pvStr(meta?.episodeTitle, 200),
    editions: pvList(meta?.editions, 80),
    edition: pvStr(meta?.edition, 80),
    remastered: null, // reference hard-nulls remastered (base.ts) — never populated there either
    regraded: pvBool(meta?.regraded) ?? false,
    repack: pvBool(meta?.repack) ?? false,
    proper: pvBool(meta?.proper) ?? false,
    uncensored: pvBool(meta?.uncensored) ?? false,
    unrated: pvBool(meta?.unrated) ?? false,
    upscaled: pvBool(meta?.upscaled) ?? false,
    hasChapters: pvBool(meta?.hasChapters) ?? false,
    idMatched: pvBool(meta?.idMatched) ?? false,
    seasonPack: pvBool(meta?.seasonPack) ?? false,
    seasons: seasonsList,
    formattedSeasons: pvStr(meta?.formattedSeasons, 40) || fmtRange(seasonsList, 'S'),
    folderSeasons: pvNumList(meta?.folderSeasons),
    formattedFolderSeasons: pvStr(meta?.formattedFolderSeasons, 40),
    episodes: episodesList,
    formattedEpisodes: pvStr(meta?.formattedEpisodes, 40) || fmtRange(episodesList, 'E'),
    folderEpisodes: pvNumList(meta?.folderEpisodes),
    formattedFolderEpisodes: pvStr(meta?.formattedFolderEpisodes, 40),
    // reference base.ts: seasonEpisode = ['S01','E05'] (multi: ['S01-03','E01-12'])
    seasonEpisode: pvList(meta?.seasonEpisode, 12, 8)
      ?? (seasonsList?.length || episodesList?.length
        ? [fmtRange(seasonsList, 'S'), fmtRange(episodesList, 'E')].filter(Boolean)
        : null),
    // Task 217: {stream.season}/{stream.episode} were REGISTERED but never
    // fed — they rendered empty on every card. A source's per-file stamp wins
    // when present; otherwise a series request's derived season/episode IS
    // the stream's season/episode (every card this addon returns for a series
    // request belongs to the requested episode). Movies stay honestly absent.
    season: meta?.season != null ? pvInt(meta.season) : (requestType === 'series' ? metadataSeason : null),
    episode: meta?.episode != null ? pvInt(meta.episode) : (requestType === 'series' ? metadataEpisode : null),
    // Task 118: {stream.title} is the CLEAN content title — release/page
    // titles that look like "Name.Year.2160p.DV.HEVC…" / "Name (4KHDHub
    // 2160p) [12.4GB]" / "[MoviesDrive …]Name… — file" are parsed down to
    // the bare name (the user's report: full release names with dv/hevc
    // rendered where only the title was asked for). The untouched raw
    // string stays reachable as {stream.releaseName}.
    title: cleanReleaseTitle(meta?.title),
    // RAW string for power users: the extractor/page release name when the
    // extractor stashed one, else the source's own meta.title.
    releaseName: meta?.releaseName ? String(meta.releaseName) : (meta?.title ? String(meta.title) : null),
    // reference parity: parsedFile.year is a STRING there ('2010'/'2019-2024'),
    // so string modifiers like ::replace(' -20','-') work — never a number
    // (a numeric year throws unknown_number_modifier and fail-opens the card)
    year: (meta?.year != null && meta.year !== '') ? String(meta.year).slice(0, 20) : null,
    // scenario selects (real cards always fall through to the defaults):
    type: SCENARIO_STREAM_TYPES.has(meta?.streamType) ? meta.streamType : 'http',
    proxied: pvBool(meta?.proxied) ?? proxied,
    indexer: pvStr(meta?.indexer, 120) || serverValue,
    seeders: pvNonNeg(meta?.seeders),
    age: pvAge(meta?.age),
    // Task 371: {stream.ageHours} was REGISTERED but pvAgeHours only parsed
    // the '10d'/'6h' STRING forms the preview stamps — a numeric age (the
    // reference's own shape: base.ts:746 ageHours = stream.age || null, age
    // already in hours) rendered ABSENT. Numeric hours now pass through,
    // matching the reference law byte-for-byte.
    ageHours: pvAgeHours(meta?.age) ?? pvPos(meta?.age),
    // Task 302: durationMinutes (enrichMeta §10b — the source-stashed
    // runtime: playimdb's "⏱️ 96 min" lines and the h/m release forms) now
    // renders through {stream.duration}. Task 371: the docs contract is
    // "Media duration in seconds" — the unit-explicit durationSeconds stamp
    // wins (§12), legacy raw stashes ride the unit ladder (≤400 minutes,
    // <60k seconds, ≥60k milliseconds).
    duration: pvPos(meta?.durationSeconds)
      ?? normaliseDurationSeconds(pvPos(meta?.duration) ?? pvPos(meta?.durationMinutes)),
    infoHash: pvStr(meta?.infoHash, 64),
    message: pvStr(meta?.message, 300),
    library: pvBool(meta?.library) ?? false,
    private: pvBool(meta?.private) ?? false,
    // Task 371: reference leaves freeleech NULLABLE (base.ts: ?? null) —
    // the only boolean that keeps the absent branch on their cards.
    freeleech: pvBool(meta?.freeleech),
    preloading: pvBool(meta?.preloading) ?? false,
    // scoring (registry fields; real meta never carries them — stays null).
    // Task 371: nRegexScore/nSeScore are PERCENTAGES in the reference
    // (base.ts: round(score/max*100) clamped 0-100), not the raw max —
    // same-input parity with their cards.
    regexMatched: pvStr(meta?.regexMatched, 120),
    rankedRegexMatched: pvList(meta?.rankedRegexMatched),
    regexScore: pvInt(meta?.regexScore),
    nRegexScore: pvInt(meta?.regexScore) != null && pvInt(meta?.maxRegexScore) > 0
      ? Math.max(0, Math.min(100, Math.round((pvInt(meta.regexScore) / pvInt(meta.maxRegexScore)) * 100)))
      : null,
    seMatched: pvStr(meta?.seMatched, 120),
    rseMatched: pvList(meta?.rseMatched),
    seScore: pvInt(meta?.seScore),
    nSeScore: pvInt(meta?.seScore) != null && pvInt(meta?.maxSeScore) > 0
      ? Math.max(0, Math.min(100, Math.round((pvInt(meta.seScore) / pvInt(meta.maxSeScore)) * 100)))
      : null,
    seadex: pvBool(meta?.seadex) ?? false,
    seadexBest: pvBool(meta?.seadexBest) ?? false,
    // addon-specific extensions (existing user templates keep working):
    provider: stream?.name ? String(stream.name) : null,
    fullTitle: stream?.title ? String(stream.title) : null,
    source: meta?.sourceLabel ? String(meta.sourceLabel) : null,
    server: serverValue,
    // Task 216: identity aliases (see FIELD_REGISTRY) — the derived server
    // chain under its natural name, plus the raw stamps the chain consumes.
    serverName: serverValue,
    sourceName: meta?.sourceLabel ? String(meta.sourceLabel) : null,
    extractorLabel: meta?.extractorLabel ? String(meta.extractorLabel).slice(0, 120) : null,
    sizeReadable: bytes ? humanSize(bytes) : null,
  };
  // Task 216: the {meta.*} section — identity aliases of the card's own
  // stamps (nulls keep the documented absent-branch contract for templates
  // whose cards carry no stamp).
  const metaSection = {
    ...sectionDefaults('meta'),
    serverName: serverValue,
    sourceName: meta?.sourceLabel ? String(meta.sourceLabel).slice(0, 60) : null,
    sourceLabel: meta?.sourceLabel ? String(meta.sourceLabel).slice(0, 60) : null,
    extractorLabel: meta?.extractorLabel ? String(meta.extractorLabel).slice(0, 120) : null,
    provider: meta?.provider ? String(meta.provider).slice(0, 120) : (stream?.name ? String(stream.name).slice(0, 120) : null),
    subSource: meta?.subSource ? String(meta.subSource).slice(0, 60) : null,
  };
  const addonLabel = String(addonName || 'PhoeniX');
  // Task 125 (USER CONTRACT, kept in memory.md §30): {addon.name} is THIS
  // addon's display name — the official AIOStreams docs (Addon section:
  // presetId / name / manifestUrl) define it as "Display name of the addon",
  // i.e. the addon instance generating the response, not an upstream
  // provider. The provider source that returned the stream got its own
  // easy-to-understand code: {source.name}. {config.addonName} was removed
  // (redundant with {addon.name}); templates still carrying it render the
  // literal token and the card fail-opens to the native text. The provider
  // label also stays reachable via the legacy extension {stream.source}.
  const sourceProvider = meta?.sourceLabel ? String(meta.sourceLabel).slice(0, 60) : null;
  // Task 103: scenario service/addon/metadata surfaces. Absent input keeps the
  // exact real-card shape (service all-null, metadata from the request).
  const svcIn = extras.service && typeof extras.service === 'object' ? extras.service : null;
  const svcId = svcIn && SCENARIO_SERVICES[pvStr(svcIn.id, 40)] ? pvStr(svcIn.id, 40) : null;
  const svcDef = svcId ? SCENARIO_SERVICES[svcId] : null;
  const addonIn = extras.addon && typeof extras.addon === 'object' ? extras.addon : null;
  const mo = extras.metadata && typeof extras.metadata === 'object' ? extras.metadata : null;
  const mdType = mo && (mo.type === 'movie' || mo.type === 'series') ? mo.type : requestType;
  const mdAnime = pvBool(mo?.isAnime) ?? false;
  const mdYear = mo?.year != null ? pvInt(mo.year) : null;
  const values = {
    stream: streamSection,
    meta: metaSection,
    service: {
      ...sectionDefaults('service'),
      id: svcId,
      shortName: svcDef ? svcDef.shortName : null,
      name: svcDef ? svcDef.name : null,
      cached: svcId ? (pvBool(svcIn.cached) ?? false) : null,
    },
    addon: {
      ...sectionDefaults('addon'),
      name: addonLabel,
      presetId: addonIn ? pvStr(addonIn.presetId, 120) : null,
      manifestUrl: addonIn ? pvStr(addonIn.manifestUrl, 2000) : null,
    },
    source: { ...sectionDefaults('source'), name: sourceProvider },
    metadata: {
      ...sectionDefaults('metadata'),
      type: mdType,
      queryType: mdType ? (mdAnime ? `anime.${mdType}` : mdType) : null,
      isAnime: mdAnime,
      title: mo && mo.title != null ? pvStr(mo.title, 300) : null,
      titles: mo ? pvList(mo.titles) : null,
      year: mdYear,
      yearEnd: mo?.yearEnd != null ? pvInt(mo.yearEnd) : null,
      // season/episode: scenario overrides, else the request-derived values
      season: mo?.season != null ? pvInt(mo.season) : metadataSeason,
      episode: mo?.episode != null ? pvInt(mo.episode) : metadataEpisode,
      episodeTitle: mo ? (pvList(mo.episodeTitles, 200, 1)?.[0] ?? null) : null,
      episodeTitles: mo ? pvList(mo.episodeTitles, 200) : null,
      genres: mo ? pvList(mo.genres, 60) : null,
      runtime: mo?.runtime != null ? pvInt(mo.runtime) : null,
      episodeRuntime: mo?.episodeRuntime != null ? pvInt(mo.episodeRuntime) : null,
      absoluteEpisode: mo?.absoluteEpisode != null ? pvInt(mo.absoluteEpisode) : null,
      relativeAbsoluteEpisode: mo?.relativeAbsoluteEpisode != null ? pvInt(mo.relativeAbsoluteEpisode) : null,
      originalLanguage: mo ? pvStr(mo.originalLanguage, 40) : null,
      country: mo ? pvStr(mo.country, 8) : null,
      latestSeason: mo?.latestSeason != null ? pvInt(mo.latestSeason) : null,
      daysSinceRelease: mo?.daysSinceRelease != null ? pvInt(mo.daysSinceRelease) : null,
      daysSinceFirstAired: mo?.daysSinceFirstAired != null ? pvInt(mo.daysSinceFirstAired) : null,
      daysSinceLastAired: mo?.daysSinceLastAired != null ? pvInt(mo.daysSinceLastAired) : null,
      hasNextEpisode: pvBool(mo?.hasNextEpisode) ?? false,
      daysUntilNextEpisode: mo?.daysUntilNextEpisode != null ? pvInt(mo.daysUntilNextEpisode) : null,
      anilistId: mo?.anilistId != null ? pvInt(mo.anilistId) : null,
      malId: mo?.malId != null ? pvInt(mo.malId) : null,
      hasSeaDex: pvBool(mo?.hasSeaDex) ?? false,
    },
    // Task 143: {user.*} lists. Real cards only ever had resolutions (the
    // quality whitelist); the docs' remaining lists (languages, subtitles,
    // visualTags, …) are preview-scenario input via extras.user so templates
    // using ::in({user.languages}) / ::keep({user.audioTags}) /
    // ::where('lang={user.languages}') can be exercised. Docs contract:
    // "{user.subtitles} — Configured subtitles, falling back to languages
    // when unset". Scenario lists override; empty scenario lists lose.
    user: {
      ...sectionDefaults('user'),
      resolutions: (uIn && uList('resolutions')) || userRes,
      // Task 371: the docs' user.* = "what you have CONFIGURED". The
      // configured-languages channel on real installs is the subtitle
      // language preference (config.subPrimaryLangs) — scenario lists still
      // win; {user.subtitles} keeps the docs' "falling back to languages"
      // law. The remaining lists (qualities/visualTags/encodes/…) have no
      // PhoeniX config feature — scenario surface only (on AIOStreams its
      // own config feeds them — same semantics, their channel).
      languages: userLanguagesList
        ?? (Array.isArray(ac?.subPrimaryLangs) && ac.subPrimaryLangs.length
          ? ac.subPrimaryLangs.map((c) => String(c).slice(0, 12)).slice(0, 16) : null),
      subtitles: userSubtitlesList
        ?? (Array.isArray(ac?.subPrimaryLangs) && ac.subPrimaryLangs.length
          ? ac.subPrimaryLangs.map((c) => String(c).slice(0, 12)).slice(0, 16) : null),
      qualities: uList('qualities'),
      visualTags: uList('visualTags'),
      audioTags: uList('audioTags'),
      audioChannels: uList('audioChannels'),
      encodes: uList('encodes'),
      streamTypes: uList('streamTypes'),
      releaseGroups: uList('releaseGroups'),
      keywords: uList('keywords'),
    },
    config: {
      ...sectionDefaults('config'),
      // docs: "The name of the AIOStreams instance (Branding → Addon name)"
      addonName: addonLabel,
    },
    debug: {
      // Task 216: the debug surface now shows BOTH identity namespaces —
      // {stream.*} and the new {meta.*} — so "Type {debug.jsonf} to see all
      // available variables" keeps its promise. Null fields are dropped:
      // the raw stream section alone blew the 2000-char cap, so {meta.*} was
      // invisible at the tail (measured: cut at position 2000 mid-string).
      // A compact fill-only view shows exactly the fields that RENDER on
      // this card; the full shape stays in the field-registry docs table.
      json: JSON.stringify(debugView(streamSection, metaSection)).slice(0, 2000),
      jsonf: JSON.stringify(debugView(streamSection, metaSection), null, 2).slice(0, 2000),
    },
  };
  return values;
}

// Task 216: fill-only debug view — drops null/empty fields so both the
// {stream.*} and {meta.*} namespaces fit inside the 2000-char debug cap and
// the visible JSON is exactly the set of tokens that render on this card.
function debugView(streamSection, metaSection) {
  const compact = (section) => Object.fromEntries(
    Object.entries(section).filter(([, v]) => v !== null && v !== undefined && v !== '')
  );
  return { stream: compact(streamSection), meta: compact(metaSection) };
}

function humanSize(n) {
  if (!Number.isFinite(n) || n <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}

// Task 371: the reference's formatted season/episode range string (base.ts
// getPaddedNumber + formattedSeasonString forms, byte-exact):
// [1] → 'S01' · [1,2,3] → 'S01-03' (only the FIRST number carries the
// prefix, exactly like base.ts' `S${pad(first)}-${pad(last)}`).
const pad2 = (n) => String(n).padStart(2, '0');
function fmtRange(list, prefix) {
  if (!Array.isArray(list) || !list.length) return null;
  return list.length === 1
    ? `${prefix}${pad2(list[0])}`
    : `${prefix}${pad2(list[0])}-${pad2(list[list.length - 1])}`;
}

// Task 371: {stream.duration} renders SECONDS (docs: "Media duration in
// seconds"). Our real-card provenance is unit-explicit where possible
// (enrichMeta §10b durationMinutes → §12 stamps durationSeconds); legacy
// raw stashes ride the unit ladder — ≤400 can only be minutes (§10b's own
// guard caps at 300, AniList episode runtimes ≤ 65), <60k reads as seconds,
// and anything larger is milliseconds (Stremio-style stashes).
function normaliseDurationSeconds(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n <= 400) return Math.round(n * 60);
  if (n < 60000) return Math.round(n);
  return Math.round(n / 1000);
}

// ═══════════════════════════ formatStream (resolver entry) ═════════════════
// Output that still carries an unrendered token / engine-error marker means
// the template itself is broken — ship the card's original text instead
// (fail-open, same contract as before; junk can never reach a card).
// Task 216: `meta.` joined the alternation — the user's {meta.serverName}
// templates shipped the LITERAL token onto real cards because unknown tokens
// outside this list never triggered the fail-open (the preview showed the
// literal, Stremio shipped the literal). Any unknown {meta.*} spelling now
// fails open to the native card exactly like the other sections.
const UNRENDERED_TOKEN = /\{(?:stream|addon|source|service|metadata|user|config|debug|tools|meta)\.|invalid_expression|unknown_variableType|unknown_propertyName|unknown_(?:string|number|array|boolean|object)_modifier|cannot_coerce_boolean|unrenderable_list|unable_to_compare/;

// Task 177 — fail-open diagnostics. The fallback used to be silent unless
// FORMATTER_DEBUG was set, so a broken saved template shipped built-in cards
// with NO trail ("formatter not showing as per the format" was undiagnosable
// on prod). Log the fallback ALWAYS, but rate-limited per (reason+template)
// key — one line per 10 minutes per broken template, not one per card.
const _fallbackLogAt = new Map();
function warnFallback(key, detail) {
  const now = Date.now();
  const last = _fallbackLogAt.get(key) || 0;
  if (now - last < 10 * 60 * 1000) return;
  if (_fallbackLogAt.size > 256) _fallbackLogAt.clear();
  _fallbackLogAt.set(key, now);
  console.warn(`[formatter] ${detail}`);
}

function formatStream({ nameTemplate, descriptionTemplate, meta, stream, addonName, config, requestId, requestType, requestSeason, requestEpisode, url, service, addon, metadata, user, inlineErrors, parseValueOverride }) {
  // Task 143: docs-exact preview mode. Official behaviour: "Applying one to
  // the wrong type is an error and is shown inline, e.g. {stream.filename::bytes}
  // renders {unknown_string_modifier(bytes)}." Real cards keep the fail-open
  // contract (a broken template ships the card's ORIGINAL text — junk never
  // reaches Stremio); the editor's preview surfaces the marker INLINE so the
  // user can see exactly which token broke instead of silently getting the
  // built-in card.
  const build = (tpl, fallback, slot) => {
    if (!tpl || !String(tpl).trim()) return tidyRenderedText(fallback);
    try {
      // Task 369: parseValueOverride — test/conformance hook that renders a
      // fixed value map directly (the differential battery feeds BOTH engines
      // the same object). Never set by the card/preview paths.
      const values = parseValueOverride || fieldsForStream(meta, stream, addonName, { config, requestId, requestType, requestSeason, requestEpisode, url, service, addon, metadata, user });
      const raw = capRender(renderParsed(parseTemplate(String(tpl)), values));
      if (UNRENDERED_TOKEN.test(raw) && !inlineErrors) {
        if (process.env.FORMATTER_DEBUG) console.error('[formatter] unrendered token → fallback:', JSON.stringify(raw.slice(0, 120)));
        warnFallback(`tok:${slot}:${String(tpl).slice(0, 120)}`, `template "${String(tpl).slice(0, 60)}" (${slot}) fell back to native — unrendered token: ${JSON.stringify(raw.slice(0, 160))}`);
        return tidyRenderedText(fallback);
      }
      // Task 118: drop blank-only lines (optional-group collapse gaps) and
      // invisible junk BEFORE the sentinel expansion — a {tools.newLine}-only
      // line is not blank, so intentional blank lines survive.
      const out = applyTools(tidyRenderedText(raw));
      if (!out.trim()) {
        // Task 143: the preview shows the TRUTH — a template whose branches
        // legitimately render empty ("...||\"\"") displays empty, exactly like
        // the docs. Only real cards fall back to the native text so a stream
        // never ships with a blank card.
        if (!inlineErrors) {
          if (process.env.FORMATTER_DEBUG) console.error('[formatter] rendered empty → fallback');
          warnFallback(`empty:${slot}:${String(tpl).slice(0, 120)}`, `template "${String(tpl).slice(0, 60)}" (${slot}) fell back to native — rendered empty`);
          return tidyRenderedText(fallback);
        }
        return '';
      }
      return out;
    } catch (e) {
      if (inlineErrors && e instanceof EngineError && /^\{[a-z_]+\(/.test(String(e.message))) {
        // docs: the error marker itself is the rendered output
        return String(e.message);
      }
      if (process.env.FORMATTER_DEBUG) console.error('[formatter] render threw → fallback:', e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e);
      warnFallback(`throw:${slot}:${String(tpl).slice(0, 120)}`, `template "${String(tpl).slice(0, 60)}" (${slot}) fell back to native — render threw: ${String(e && e.message || e).slice(0, 120)}`);
      return tidyRenderedText(fallback);
    }
  };
  return {
    name: build(nameTemplate, stream?.name || 'PhoeniX', 'name'),
    description: build(descriptionTemplate, stream?.title || '', 'description'),
  };
}

// ═══════════════ cross-addon export rewriting (Task 369) ═══════════════════
// The community lingua franca is the REAL AIOStreams formatter engine
// (Viren070/AIOStreams packages/core/src/formatters/engine/fields.ts at the
// commit this file mirrors). OUR registry is a superset — PhoeniX-exclusive
// identity fields ({stream.server}, {stream.source}, {meta.*}, …) render fine
// HERE, but a format carrying them degrades on OTHER addons: the reference
// engine only parses `section.property` heads that exist in ITS registry, so
// {stream.server} stays raw literal text on their cards (the owner's
// img_5287/5288: "🛰️ Source {stream.source}" and the whole
// {stream.server::exists[…]} span shipped as junk inside AIOStreams' preview).
//
// crossAddonTemplate rewrites a template so every FIELD it references exists
// in the reference registry:
//   • provider/source identity family → {addon.name}   (their per-stream
//     addon label — the closest real token for "which provider gave me this")
//   • raw-title family                 → {stream.title}
//   • derived display forms            → the real field + the modifier that
//                                        derives it ({stream.sizeReadable} →
//                                        {stream.size::bytes}, …)
//   • no-equivalent host stamps ({stream.server}/{meta.serverName}/
//     {stream.subSource}/{meta.subSource}/{stream.bitDepth}/
//     {stream.specialTags})            → dropped: a conditional construct
//     falls to its FALSE branch (its guard semantics), a bare reference
//     disappears. Literal prose the user wrote is never touched.
//   • Task 370: the server family LEFT the drop set — {stream.server}/
//     {stream.serverName}/{meta.serverName}/{stream.subSource}/
//     {meta.subSource} → {stream.indexer}: this addon stamps the derived
//     server identity into behaviorHints.indexer (the reference engine's
//     one structured string channel an external addon can feed), so the
//     server renders VISIBLE in AIOStreams instead of collapsing.
// Reference-registry templates pass through byte-identical (span-preserving
// rewrite), bare stream names expand to their full {stream.*} form (the
// reference grammar has no bare-name support), single-pipe branch separators
// normalise to the docs' `||`, and branch quotes re-escape on rebuild.
// Our own renderer keeps accepting the ORIGINAL spellings — this rewrite runs
// only on EXPORT (and in fixtures/tests).

const CROSS_ADDON_REAL_SECTIONS = {
  config: ['addonName'],
  stream: [
    'filename', 'folderName', 'size', 'bitrate', 'folderSize', 'library',
    'quality', 'resolution', 'subbed', 'dubbed', 'languages',
    'mediaInfoQuality', 'uLanguages', 'subtitles', 'uSubtitles',
    'languageEmojis', 'uLanguageEmojis', 'subtitleEmojis', 'uSubtitleEmojis',
    'languageCodes', 'uLanguageCodes', 'subtitleCodes', 'uSubtitleCodes',
    'smallLanguageCodes', 'uSmallLanguageCodes', 'smallSubtitleCodes',
    'uSmallSubtitleCodes', 'wedontknowwhatakilometeris',
    'uWedontknowwhatakilometeris', 'visualTags', 'audioTags', 'audioTracks',
    'subtitleTracks', 'releaseGroup', 'regexMatched', 'rankedRegexMatched',
    'regexScore', 'nRegexScore', 'encode', 'audioChannels', 'edition',
    'editions', 'remastered', 'regraded', 'repack', 'proper', 'uncensored',
    'unrated', 'upscaled', 'hasChapters', 'network', 'site', 'container',
    'extension', 'indexer', 'year', 'title', 'country', 'episodeTitle',
    'date', 'folderSeasons', 'formattedFolderSeasons', 'seasons', 'season',
    'formattedSeasons', 'episodes', 'episode', 'formattedEpisodes',
    'folderEpisodes', 'formattedFolderEpisodes', 'seasonEpisode',
    'seasonPack', 'seeders', 'private', 'freeleech', 'age', 'ageHours',
    'duration', 'infoHash', 'type', 'message', 'proxied', 'seadex',
    'seadexBest', 'seScore', 'nSeScore', 'seMatched', 'rseMatched',
    'preloading', 'idMatched',
  ],
  metadata: [
    'queryType', 'type', 'isAnime', 'title', 'titles', 'year', 'yearEnd',
    'runtime', 'episodeRuntime', 'genres', 'originalLanguage', 'country',
    'season', 'episode', 'absoluteEpisode', 'relativeAbsoluteEpisode',
    'episodeTitle', 'episodeTitles', 'latestSeason', 'daysSinceRelease',
    'daysSinceFirstAired', 'daysSinceLastAired', 'hasNextEpisode',
    'daysUntilNextEpisode', 'anilistId', 'malId', 'hasSeaDex',
  ],
  user: [
    'languages', 'subtitles', 'resolutions', 'qualities', 'visualTags',
    'audioTags', 'audioChannels', 'encodes', 'streamTypes', 'releaseGroups',
    'keywords',
  ],
  track: [
    'lang', 'codec', 'tag', 'tags', 'channels', 'title', 'default', 'forced',
    'commentary', 'dub', 'original', 'hearingImpaired', 'visualImpaired',
  ],
  service: ['id', 'shortName', 'name', 'cached'],
  addon: ['name', 'presetId', 'manifestUrl'],
  debug: ['json', 'jsonf'],
};
const CROSS_ADDON_REAL_FIELDS = new Set(
  Object.entries(CROSS_ADDON_REAL_SECTIONS).flatMap(([section, properties]) =>
    properties.map((property) => `${section}.${property}`)
  )
);

// PhoeniX-exclusive field → its closest REAL token. Keys are OUR canonical
// spellings (the parser's canonicaliseField output); values are the rewrite
// target path plus any modifiers to PREPEND (the derivation the old field
// already baked in). Canonicalised case-insensitively at lookup.
const CROSS_ADDON_FIELD_MAP = new Map(
  Object.entries({
    // provider/source identity — {addon.name} is the reference engine's
    // per-stream provider label (ours stamps the same slot with the addon
    // name, so the two render the same shape of information)
    'stream.source': { path: 'addon.name' },
    'stream.sourceName': { path: 'addon.name' },
    'stream.provider': { path: 'addon.name' },
    'stream.extractorLabel': { path: 'addon.name' },
    'source.name': { path: 'addon.name' },
    'meta.sourceName': { path: 'addon.name' },
    'meta.sourceLabel': { path: 'addon.name' },
    'meta.provider': { path: 'addon.name' },
    'meta.extractorLabel': { path: 'addon.name' },
    // Task 370 (user ask): the SERVER family is no longer dropped — this
    // addon stamps the derived server identity into behaviorHints.indexer on
    // the wire (StreamResolver card build), so the reference engine's
    // {stream.indexer} carries EXACTLY the value {stream.server} renders
    // here (FSL / Pixeldrain / Mega / HubCloud / …). Mapping the template to
    // {stream.indexer} keeps the owner's server line visible in AIOStreams
    // instead of collapsing to the false branch. subSource/meta.subSource
    // join the mapping (same identity in its raw wrapped form — the clean
    // value is what other engines can show). {stream.indexer} is also the
    // alias our own engine gives {stream.server} when no real indexer exists,
    // so both engines render one coherent meaning for the token.
    'stream.server': { path: 'stream.indexer' },
    'stream.serverName': { path: 'stream.indexer' },
    'meta.serverName': { path: 'stream.indexer' },
    'stream.subSource': { path: 'stream.indexer' },
    'meta.subSource': { path: 'stream.indexer' },
    // raw release/page titles → the cleaned title both engines understand
    'stream.fullTitle': { path: 'stream.title' },
    'stream.releaseName': { path: 'stream.title' },
    // derived display forms → the real field + its deriving modifier
    'stream.sizeReadable': { path: 'stream.size', extraModifiers: ['bytes'] },
    'stream.bitrateMbps': { path: 'stream.bitrate', extraModifiers: ['sbitrate'] },
    'stream.resolutionLabel': { path: 'stream.resolution' },
  }).map(([key, value]) => [key.toLowerCase(), value])
);

// PhoeniX-exclusive fields with NO reference equivalent — the per-card
// technical residue this addon derives during resolution (bit depth, source
// special tags). A conditional guarding on one falls to its false branch; a
// bare reference disappears. Task 370: the server family LEFT this set —
// it maps to {stream.indexer} via behaviorHints.indexer on the wire.
const CROSS_ADDON_DROP_FIELDS = new Set(
  [
    'stream.bitDepth', 'stream.specialTags',
  ].map((key) => key.toLowerCase())
);

const crossAddonCanonical = (path) => {
  const dot = path.indexOf('.');
  if (dot === -1) return path;
  const section = path.slice(0, dot);
  const property = path.slice(dot + 1);
  // our registry is the lookup (it is the superset that parsed the field)
  const canonical = canonicaliseField(section, property);
  return canonical ? `${canonical[0]}.${canonical[1]}` : path;
};

function crossAddonMapField(path) {
  const key = crossAddonCanonical(path).toLowerCase();
  if (CROSS_ADDON_DROP_FIELDS.has(key)) return { action: 'drop' };
  const mapped = CROSS_ADDON_FIELD_MAP.get(key);
  if (mapped) {
    return {
      action: 'map',
      path: mapped.path,
      extraModifiers: mapped.extraModifiers ? [...mapped.extraModifiers] : [],
    };
  }
  return { action: 'keep' };
}

const crossAddonEscapeBranch = (text) => String(text).replace(/"/g, '\\"');
const crossAddonQuoteLiteral = (literal) =>
  literal.includes("'") && !literal.includes('"') ? `"${literal}"` : `'${literal}'`;

// Rebuild one operand: [mapped head][extra derivation mods][original mods].
function crossAddonOperandText(operand, mapResult) {
  const mods = [...(mapResult.extraModifiers || []), ...(operand.modifiers || [])];
  const head = operand.literal !== undefined
    ? crossAddonQuoteLiteral(operand.literal)
    : mapResult.path;
  return head + mods.map((m) => `::${m}`).join('');
}

// Rebuild a whole expression from the AST with mapped fields. Branch texts
// are rewritten recursively (they are template strings of their own).
function crossAddonExpression(node, rewriteBranch) {
  const maps = [crossAddonMapField(node.path)];
  for (const extra of node.extraOperands) {
    maps.push(extra.path !== undefined ? crossAddonMapField(extra.path) : { action: 'keep' });
  }
  const dropped = maps.some((m) => m.action === 'drop');
  // a dropped GUARD FIELD falls to the false branch (its "not present"
  // semantics on other addons); a dropped VALUE reference renders nothing.
  if (dropped) {
    return node.check ? rewriteBranch(node.check.no) : '';
  }
  let inner = crossAddonOperandText(
    { literal: node.literal, modifiers: node.modifiers },
    maps[0].action === 'map' ? maps[0] : { path: node.path, extraModifiers: [] }
  );
  for (let i = 0; i < node.extraOperands.length; i++) {
    const extra = node.extraOperands[i];
    const mapResult = maps[i + 1].action === 'map'
      ? maps[i + 1]
      : { path: extra.path, extraModifiers: [] };
    inner += `::${node.comparators[i]}::${crossAddonOperandText(extra, mapResult)}`;
  }
  let text = `{${inner}`;
  if (node.check) {
    text += `["${crossAddonEscapeBranch(rewriteBranch(node.check.yes))}"`;
    text += `||"${crossAddonEscapeBranch(rewriteBranch(node.check.no))}"`;
    if (node.check.absent !== undefined) {
      text += `||"${crossAddonEscapeBranch(rewriteBranch(node.check.absent))}"`;
    }
    text += `]`;
  }
  return `${text}}`;
}

// AST walk returning the rewritten template text. `src` is the exact string
// `nodes` were parsed from (top-level template, group body, or branch text) —
// untouched constructs are emitted from their original spans byte-for-byte.
function crossAddonWalk(nodes, src, depth) {
  let out = '';
  for (const node of nodes) {
    if (node.kind === 'text') { out += node.text; continue; }
    if (node.kind === 'tool') {
      out += node.tool === 'newLine' ? '{tools.newLine}' : '{tools.removeLine}';
      continue;
    }
    if (node.kind === 'group') {
      const body = src.slice(node.start + 2, node.end - 2);
      const inner = crossAddonWalk(node.nodes, body, depth + 1);
      if (inner.trim() === '') continue; // group collapsed — drop it whole
      // a drop emptied the group's LAST real token: `{?· {stream.server}?}`
      // would always render the leftover separator prose on other addons —
      // drop the group when its rewrite removed content and no token remains
      if (inner !== body && !inner.includes('{')) continue;
      out += `{?${inner}?}`;
      continue;
    }
    // expression
    const original = src.slice(node.start, node.end);
    const needsFieldRewrite =
      (node.path !== undefined && crossAddonMapField(node.path).action !== 'keep') ||
      node.extraOperands.some((op) => op.path !== undefined && crossAddonMapField(op.path).action !== 'keep');
    // bare stream names ({title}) must expand to {stream.title}: the
    // reference grammar has no bare-name support. Detect via the ORIGINAL
    // span's head (the canonical path alone cannot tell bare from full).
    const bareHead = node.literal === undefined && node.path !== undefined &&
      !/^\s*[A-Za-z_][A-Za-z0-9_]*\s*\./.test(original.slice(1));
    // Task 369: a CHECKED expression always rebuilds. The reference grammar
    // is strict in ways ours deliberately tolerates (Task 142/176 community
    // acceptance): `||` is the ONLY branch separator (single `|` →
    // invalid_expression there), no whitespace before `[`/between branches/
    // before `]`, and `||` before a third branch. Rebuilding emits the tight
    // docs form with re-escaped branch quotes — semantically identical,
    // byte-normalised for the strict parser. Check-less expressions stay on
    // the byte-identical passthrough when nothing maps.
    const needsRebuild = needsFieldRewrite || bareHead || node.check !== undefined;
    if (!needsRebuild) {
      out += original; // byte-identical passthrough
      continue;
    }
    const rebuilt = crossAddonExpression(node, (branch) => crossAddonTemplate(branch, depth + 1));
    out += rebuilt;
  }
  return out;
}

function crossAddonTemplate(template, depth = 0) {
  if (typeof template !== 'string' || !template) return template;
  if (depth > 10) return template; // pathological branch nesting — leave as-is
  return crossAddonWalk(parseTemplate(template), template, depth);
}

module.exports = {
  formatStream,
  renderTemplate,
  crossAddonTemplate,
  CROSS_ADDON_REAL_FIELDS,
  fieldsForStream,
  humanBytes: humanSize,
  cleanReleaseTitle,
  tidyRenderedText,
  // Task 370: the wire layer (StreamResolver) stamps the SAME derived server
  // identity this engine renders for {stream.server} into
  // behaviorHints.indexer, so AIOStreams' {stream.indexer} shows the server;
  // deriveReleaseSite backs the {stream.site} population (PTT parity).
  deriveServerIdentity,
  deriveReleaseSite,
  isJunkServerToken,
  // Task 302: shared bitrate formatters — formatBitrate (fixed 2-decimals
  // auto-unit ladder) + formatSmartBitrate (precision-adaptive: "20 Mbps",
  // "716 Kbps", "1.12 Mbps") — the default-template renderer consumes the
  // smart variant so the built-in card and custom templates speak the same
  // speed language without misleading one-decimal-Mbps-only figures.
  formatBitrate,
  formatSmartBitrate,
  FIELDS: FIELD_REGISTRY,
};
