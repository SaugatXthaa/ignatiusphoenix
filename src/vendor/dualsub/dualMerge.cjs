// src/vendor/dualsub/dualMerge.cjs — vendored from github.com/ummugulsunn/
// stremio-dual-subtitles (MIT, LICENSE in this directory). Task 285 user
// order: integrate the repo's dual-subtitle engine "same to same" — the
// merge/alignment/formatting below is the repo's OWN code copied verbatim:
//   - syncEngine.cjs = lib/syncEngine.js verbatim (cross-correlation global
//     offset + affine drift + bipartite assignment)
//   - languages.cjs  = languages.js verbatim (77-language map)
//   - THIS file = the merge functions from addon.js verbatim
//     (parseSrtSimple/formatSrtSimple/parseTimeToMs/msToSrtTime/
//     joinSubtitleLines/htmlEncodeSrt/mergeSubtitles/formatSrt + the
//     QUALITY_GATE_THRESHOLD 0.85 / MAX_PAIR_ATTEMPTS 3 policy), plus
//     isCjkLanguage + CJK_LANGUAGE_CODES verbatim from encoding.js.
//
// The only non-verbatim pieces are the two INTEGRATION BOUNDARIES, clearly
// marked: (1) sanitizeShim replaces the `sanitize-html` dependency for the
// repo's single call pattern sanitize(text, {allowedTags: [], allowedAttributes:
// {}}) — tag strip + one entity decode, which is exactly what sanitize-html
// does there (the repo's own htmlEncodeSrt comment documents that entities
// are decoded once by sanitize-html and re-encoded by htmlEncodeSrt; adding
// the real dependency would touch the deploy lineages' fragile lockfiles for
// zero behavior change). (2) mergePhoenixCues converts this addon's
// millisecond cue arrays to the repo's SRT-string cue arrays and back, so
// the repo engine runs UNMODIFIED in the middle.

'use strict';

const { alignAndMatch } = require('./syncEngine.cjs');

// ── encoding.js verbatim (just the CJK piece addon.js' merge path uses) ──
const CJK_LANGUAGE_CODES = new Set([
  'zh', 'zh-tw', 'ja', 'ko',
  'chi', 'zho', 'zht', 'zhc', 'jpn', 'kor',
]);

function isCjkLanguage(langCode) {
  if (!langCode) return false;
  return CJK_LANGUAGE_CODES.has(langCode.toLowerCase());
}

// ── INTEGRATION BOUNDARY (1): sanitize-html shim ─────────────────────────
// Replicates sanitize(text, { allowedTags: [], allowedAttributes: {} }) for
// subtitle cue text: remove every <tag> block, decode HTML entities ONCE
// (named + numeric). No allowlist exits, so nothing else can survive.
const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–',
  lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201C', rdquo: '\u201D',
  laquo: '«', raquo: '»', deg: '°', middot: '·', bull: '•', dagger: '†',
  eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', uuml: 'ü', ouml: 'ö',
  auml: 'ä', szlig: 'ß', ntilde: 'ñ', aacute: 'á', iacute: 'í', oacute: 'ó',
  uacute: 'ú', yacute: 'ý', uml: '¨', acute: '´', curren: '¤', pound: '£',
  euro: '€', yen: '¥', cent: '¢', sect: '§', para: '¶',
};
function decodeEntitiesOnce(text) {
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; }
    })
    .replace(/&#(\d+);/g, (_, d) => {
      try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ''; }
    })
    .replace(/&([a-zA-Z][a-zA-Z0-9]*);/g, (m, n) => {
      const e = NAMED_ENTITIES[n.toLowerCase()];
      return e != null ? e : m;
    });
}
function sanitizeShim(text) {
  if (text == null) return '';
  return decodeEntitiesOnce(String(text).replace(/<[^>]*>/g, ''));
}

// ── addon.js verbatim from here ──────────────────────────────────────────

/**
 * Simple SRT parser (more reliable than external libraries)
 */
function parseTimestampLine(line) {
  if (!line || typeof line !== 'string') return null;
  if (!line.includes('-->')) return null;

  const timePattern = '(\\d{1,2}:\\d{2}:\\d{2}[,.]\\d{1,3})';
  const match = line.match(new RegExp(`^\\s*${timePattern}\\s*-->\\s*${timePattern}`));
  if (!match) return null;

  const startMs = parseTimeToMs(match[1]);
  const endMs = parseTimeToMs(match[2]);

  return {
    startTime: msToSrtTime(startMs),
    endTime: msToSrtTime(endMs)
  };
}

function parseSrtSimple(srtText) {
  const lines = srtText.trim().split('\n');
  const subtitles = [];
  let current = null;
  let pendingId = null;

  function pushCurrent() {
    if (
      current &&
      current.startTime &&
      current.endTime &&
      typeof current.text === 'string' &&
      current.text.trim()
    ) {
      subtitles.push(current);
    }
    current = null;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    // Empty line => cue boundary
    if (!line) {
      pushCurrent();
      pendingId = null;
      continue;
    }

    const timing = parseTimestampLine(line);
    if (timing) {
      pushCurrent();
      current = {
        id: pendingId != null ? pendingId : subtitles.length + 1,
        startTime: timing.startTime,
        endTime: timing.endTime,
        text: ''
      };
      continue;
    }

    // Numeric standalone line => cue id for the NEXT timing line
    if (/^\d+$/.test(line)) {
      pendingId = parseInt(line, 10);
      continue;
    }

    if (current) {
      current.text += (current.text ? '\n' : '') + line;
    }
  }
  pushCurrent();

  return subtitles;
}

function formatSrtSimple(subtitles) {
  if (!Array.isArray(subtitles)) return '';
  return subtitles
    .map((sub, index) => {
      return `${index + 1}\n${sub.startTime} --> ${sub.endTime}\n${sub.text}`;
    })
    .join('\n\n') + '\n';
}

/**
 * Parse SRT/VTT time format to milliseconds.
 * Accepts both comma (SRT: 00:01:23,456) and period (VTT: 00:01:23.456) separators.
 */
function parseTimeToMs(timeString) {
  if (!timeString) return 0;

  const match = timeString.match(/(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/);
  if (!match) return 0;

  const hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const seconds = parseInt(match[3], 10);
  const ms = match[4].padEnd(3, '0');
  const milliseconds = parseInt(ms, 10);
  return (hours * 3600 + minutes * 60 + seconds) * 1000 + milliseconds;
}

/**
 * Convert milliseconds to SRT time format.
 */
function msToSrtTime(ms) {
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const milliseconds = ms % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')},${String(milliseconds).padStart(3, '0')}`;
}

/**
 * Join multi-line subtitle text into a single line.
 * For CJK languages, joins without spaces to avoid breaking character flow.
 */
function joinSubtitleLines(text, langCode) {
  if (!text) return '';
  const cjk = isCjkLanguage(langCode);
  return text.replace(/\r?\n|\r/g, cjk ? '' : ' ').trim();
}

/** Escape text embedded in SRT HTML tags (avoid breaking markup / injection).
 *  Only the characters that are structurally significant inside cue text are
 *  escaped: `&`, `<`, `>`. Quote characters are left verbatim because:
 *    - SRT cue text is not an HTML attribute value, so `"` and `'` don't need
 *      to be escaped there.
 *    - Encoding `"` to `&quot;` caused a double-encoding artifact when the
 *      source subtitle already contained literal entities (e.g. `&quot;`): the
 *      entity was decoded once by sanitize-html, re-encoded here, and then
 *      rendered as literal `&quot;` on clients that don't decode entities
 *      (most Stremio TV / web / mobile clients). The `<font color='…'>`
 *      attribute uses single quotes so that user text containing `"` cannot
 *      break the attribute.
 */
function htmlEncodeSrt(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Muted color for secondary line; players that ignore <font> still have <b> + › marker. */
const DUAL_SUB_TRANS_COLOR = '#94a3b8';

/**
 * Merge two subtitle arrays into one, aligning the secondary track to the
 * primary track's timebase before matching.
 *
 * The actual alignment work (global offset detection via cross-correlation,
 * affine drift correction, and overlap-based bipartite assignment) is in
 * lib/syncEngine.js. This function is a thin wrapper that converts SRT
 * timestamp strings to milliseconds, runs the engine, and renders the
 * dual-line SRT text.
 */
function mergeSubtitles(mainSubs, transSubs, options = {}) {
  const opts = typeof options === 'number'
    ? { matchThresholdMs: Math.max(options, 1500) }
    : options;

  const {
    mainLang = null,
    transLang = null,
    matchThresholdMs = 1500,
    allowMultiTrans = true,
    enableOffset = true,
    enableDrift = true
  } = opts;

  const mainTimed = [];
  for (const s of mainSubs || []) {
    if (!s || !s.startTime || !s.endTime) continue;
    const startMs = parseTimeToMs(s.startTime);
    const endMs = parseTimeToMs(s.endTime);
    if (endMs <= startMs) continue;
    mainTimed.push({ ...s, startMs, endMs });
  }

  const transTimed = [];
  for (const s of transSubs || []) {
    if (!s || !s.startTime || !s.endTime) continue;
    const startMs = parseTimeToMs(s.startTime);
    const endMs = parseTimeToMs(s.endTime);
    if (endMs <= startMs) continue;
    transTimed.push({ ...s, startMs, endMs });
  }

  const alignment = alignAndMatch(mainTimed, transTimed, {
    enableOffset,
    enableDrift,
    matchThreshold: matchThresholdMs,
    allowMultiTrans,
    log: () => {}
  });
  const { matches } = alignment;

  const transJoiner = isCjkLanguage(transLang) ? '' : ' ';
  const mergedSubs = [];

  for (let mi = 0; mi < mainTimed.length; mi++) {
    const mainSub = mainTimed[mi];

    const cleanMainText = joinSubtitleLines(
      sanitizeShim(mainSub.text),
      mainLang
    );
    if (!cleanMainText) continue;

    let mergedText;
    const transIdxs = matches.get(mi);
    if (transIdxs && transIdxs.length > 0) {
      const transParts = [];
      for (const ti of transIdxs) {
        const t = transTimed[ti];
        if (!t) continue;
        const piece = joinSubtitleLines(
          sanitizeShim(t.text),
          transLang
        );
        if (piece) transParts.push(piece);
      }
      if (transParts.length > 0) {
        const cleanTransText = transParts.join(transJoiner);
        const encMain = htmlEncodeSrt(cleanMainText);
        const encTrans = htmlEncodeSrt(cleanTransText);
        mergedText =
          `<b>${encMain}</b>\n\u203a <i><font color='${DUAL_SUB_TRANS_COLOR}'>${encTrans}</font></i>`;
      }
    }

    if (mergedText === undefined) {
      mergedText = `<b>${htmlEncodeSrt(cleanMainText)}</b>`;
    }

    if (!mergedText) continue;

    mergedSubs.push({
      id: mainSub.id,
      startTime: mainSub.startTime,
      endTime: mainSub.endTime,
      text: mergedText
    });
  }

  // Backwards compatible: callers that used `mergeSubtitles` as a plain
  // array still iterate / .length / spread it as before. Quality-gate
  // callers can read alignment metrics from non-enumerable properties.
  Object.defineProperty(mergedSubs, 'matchRate', {
    value: alignment.matchRate || 0,
    enumerable: false
  });
  Object.defineProperty(mergedSubs, 'alignment', {
    value: {
      offsetMs: alignment.offsetMs,
      drift: alignment.drift,
      localAnchors: alignment.localAnchors,
      matchedCount: matches.size,
      mainCount: mainTimed.length
    },
    enumerable: false
  });
  return mergedSubs;
}

/**
 * Format subtitle array back to SRT string.
 */
function formatSrt(subtitleArray) {
  if (!Array.isArray(subtitleArray)) return null;

  try {
    return formatSrtSimple(subtitleArray);
  } catch (error) {
    return null;
  }
}

// The repo's pair-selection policy (addon.js verbatim constants + comment):
//   90-99%, decent ones 80-90%, mismatched ones 45-70%. We pick 0.85 so
//   the gate trusts a clearly-high pair (1 attempt) but still spends a
//   second fetch to triangulate when the first is only "okay".
const QUALITY_GATE_THRESHOLD = 0.85;
// Hard cap on how many pairs we'll fetch+merge before giving up. Three
// is enough to cover (best same-group, zipped-popularity, runner-up)
// while keeping the serverless cold path bounded.
const MAX_PAIR_ATTEMPTS = 3;

// ── INTEGRATION BOUNDARY (2): this addon's ms-cue interop ────────────────
// Phoenix cue shape: { startMs, endMs, text } (subtitleText.js sanitizeCues).
// Repo cue shape:    { id, startTime, endTime, text } (SRT time strings).
// Convert → run the repo's mergeSubtitles UNMODIFIED → convert back.

function phoenixCuesToRepo(cues) {
  return (cues || []).map((c, i) => ({
    id: i + 1,
    startTime: msToSrtTime(Math.max(0, c.startMs)),
    endTime: msToSrtTime(Math.max(1, c.endMs)),
    text: c.text,
  }));
}

function repoCuesToPhoenix(cues) {
  const out = [];
  for (const c of cues || []) {
    const startMs = parseTimeToMs(c.startTime);
    const endMs = parseTimeToMs(c.endTime);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    out.push({ startMs, endMs, text: c.text });
  }
  return out;
}

// Full dual merge on this addon's cue arrays using the repo engine verbatim.
// Returns { cues, matchRate } — cues feed subtitleText.cuesToVtt unchanged;
// matchRate feeds the repo's QUALITY_GATE_THRESHOLD pair policy.
function mergePhoenixCues(mainCues, transCues, { mainLang = null, transLang = null } = {}) {
  if (!Array.isArray(mainCues) || !mainCues.length) return { cues: [], matchRate: 0 };
  const merged = mergeSubtitles(
    phoenixCuesToRepo(mainCues),
    phoenixCuesToRepo(transCues),
    { mainLang, transLang },
  );
  const matchRate = merged && merged.matchRate != null ? merged.matchRate : 0;
  return { cues: repoCuesToPhoenix(merged), matchRate };
}

module.exports = {
  mergeSubtitles,
  formatSrt,
  parseSrtSimple,
  formatSrtSimple,
  parseTimeToMs,
  msToSrtTime,
  joinSubtitleLines,
  htmlEncodeSrt,
  isCjkLanguage,
  DUAL_SUB_TRANS_COLOR,
  QUALITY_GATE_THRESHOLD,
  MAX_PAIR_ATTEMPTS,
  mergePhoenixCues,
};
