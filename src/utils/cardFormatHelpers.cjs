// src/utils/cardFormatHelpers.cjs
// Task 382: the NON-engine card helpers the old utils/formatter.cjs carried —
// extracted MECHANICALLY (byte-identical line ranges) because the native card
// builders, the wire layer and the aioformatter adapter still need them. The
// template ENGINE itself lives in src/utils/aioformatter/ (the real AIOStreams
// port); nothing here parses templates.

// Task 118 companion: invisible-junk stripper the cleanReleaseTitle chain uses
const INVISIBLE_CHARS = /[\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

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

function humanSize(n) {
  if (!Number.isFinite(n) || n <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}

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
// Task 542: the U+2022 BULLET (•) joins the separator class — Aether's card
// titles bake "Title (2026) • 4K" (hLabel) and the bullet survived every
// tail-trim (the class held only '·' U+00B7), leaving the year unreachable
// at the string tail and the Task-460 agreeing-year strip dead ("Resident
// Evil (2026) • (2026)" — owner screenshot 2026-11-13).
const CLEAN_TITLE_SEPARATORS = /^[·•|,\-–—]\s+|\s+[·•|,\-–—]$/;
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
        // Task 542: a SEPARATOR-ONLY token ("Resident Evil (2026) • 4K" once
        // the "4K" pop lands) is a remnant, not content — pop it and KEEP
        // walking so the junk beneath stays reachable. The Task-460
        // agreeing-year strip in the adapter needs the year at the string
        // tail to fire; a trailing "•" defeated it and the owner's card
        // rendered "Resident Evil (2026) • (2026)" (year token + baked year).
        if (!last) { parts.pop(); continue; }
        if (CLEAN_TITLE_TAIL_JUNK.test(last)) { parts.pop(); continue; }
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


// Task 382: the OLD engine's Default pass-through pair. Under the REAL
// AIOStreams engine (src/utils/aioformatter — the only formatter shipped)
// those tokens are not in the reference registry, so the engine renders
// {invalid_expression(...)} markers for them (the same-to-same error law).
// The Default state is therefore the EMPTY pair (native card builders), and
// this legacy pair migrates to it wherever a stored config can still carry
// it — shared by the resolver, the preview endpoint and the browser bundle
// so every path folds it identically.
const LEGACY_DEFAULT_FORMATTER_PAIR = Object.freeze({
  name: '{stream.provider}',
  description: '{stream.fullTitle}',
});
function isLegacyDefaultFormatterPair(name, description) {
  return String(name || '') === LEGACY_DEFAULT_FORMATTER_PAIR.name
    && String(description || '') === LEGACY_DEFAULT_FORMATTER_PAIR.description;
}


module.exports = {
  LANGUAGE_MAP, normaliseLangCode, languageName, languageCode, languageEmoji,
  formatBytes, formatSmartBytes, formatBitrate, formatSmartBitrate,
  formatDuration, normaliseDuration, formatDurationPattern, formatDatePattern,
  makeSmall, deriveFileMeta, humanSize, cleanReleaseTitle,
  isJunkServerToken, deriveServerIdentity, deriveReleaseSite,
  LEGACY_DEFAULT_FORMATTER_PAIR, isLegacyDefaultFormatterPair,
};
