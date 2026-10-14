// src/utils/subtitleText.js — Task 266: cue-level subtitle primitives for the
// official-provider subtitle engine (subsource / SubDL / wyzie / Jimaku /
// OpenSubtitles REST v1).
//
// Replaces the retired scraper layers (siteSubtitles.cjs granite/natsuki/
// subtitlecat + SubtitleFetcher.js anonymous OpenSubtitles XML-RPC) with a
// normalized, cue-structured pipeline:
//
//   bytes → decodeText → parseCues → sanitizeCues → (merge | transform) →
//   toVtt → served through /subtitle-file with long-lived caching.
//
// Cue-structured (not text-level like subSanitize.cjs) because the dual-
// subtitle engine (subtitleMerge.js) needs structured timings, and because
// single tracks get the same sync hygiene: monotonic timings, empty/spam cue
// drops, BOM/encoding repair, and ASS override-tag stripping (Jimaku ships
// .ass files for anime).
//
// Everything here is pure text/bytes work — no I/O, no deps.

// ─── Encoding ────────────────────────────────────────────────────────────

// Subtitle files in the wild: UTF-8 (with/without BOM), UTF-16 LE/BE (BOM),
// and legacy single-byte (Windows-1252 / ISO-8859-1, common on old SRT
// uploads). Buffer → string with BOM detection; legacy bytes are decoded as
// latin1 (lossless byte→char mapping; mojibake beats a thrown error, and the
// providers' modern APIs are UTF-8 anyway).
export function decodeSubtitleText(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(String(buf ?? ''));
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.slice(3).toString('utf8');
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.slice(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    // UTF-16 BE: swap bytes, then decode LE.
    const swapped = Buffer.from(buf.slice(2));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  // Heuristic: valid UTF-8 decodes cleanly; invalid sequences signal legacy
  // single-byte encoding. Buffer.toString('utf8') never throws — it emits U+FFFD.
  const asUtf8 = buf.toString('utf8');
  if (!asUtf8.includes('\uFFFD')) return asUtf8;
  // If replacement chars are rare, prefer latin1 (Windows-1252 superset).
  return buf.toString('latin1');
}

// ─── Timestamps ──────────────────────────────────────────────────────────

// "00:00:05,240" | "0:00:05.240" | "MM:SS.mmm" | "H:MM:SS" → ms (int) | null
export function tsToMs(ts) {
  const m = /^\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?\s*$/.exec(String(ts ?? ''));
  if (!m) return null;
  const h = m[1] ? parseInt(m[1], 10) : 0;
  const mm = parseInt(m[2], 10);
  const ss = parseInt(m[3], 10);
  const ms = m[4] ? parseInt((m[4] + '000').slice(0, 3), 10) : 0;
  return ((h * 60 + mm) * 60 + ss) * 1000 + ms;
}

function pad(n, w) { return String(n).padStart(w, '0'); }

export function msToVttTime(ms) {
  ms = Math.max(0, Math.round(ms));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const milli = ms % 1000;
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}.${pad(milli, 3)}`;
}

// ─── Parsing (SRT / WebVTT / basic ASS+SSA) ─────────────────────────────

const TIMING_RE = /-->/;

// ASS override tags {...} and drawing mode codes.
const ASS_TAG_RE = /\{[^}]*\}/g;
// Common HTML-ish markup kept in SRT files (<i>, <b>, <font ...>) — VTT
// players render the first two natively; font tags are dropped to attributes.
function cleanInlineMarkup(line) {
  let s = String(line);
  // ASS override blocks first (they wrap everything in anime subs).
  s = s.replace(ASS_TAG_RE, '');
  // <font color=...> → drop tag, keep text. <i>/<b>/<u> keep (VTT renders).
  s = s.replace(/<\/?font[^>]*>/gi, '');
  s = s.replace(/\\N|\\n/g, '\n'); // ASS hard/soft line breaks
  return s.replace(/\r/g, '').trimEnd();
}

function textOfCue(lines) {
  const cleaned = lines.map(cleanInlineMarkup).filter((l) => l.trim().length > 0);
  return cleaned.join('\n').trim();
}

// Parse SRT/WebVTT into cue objects { startMs, endMs, text }.
// Format-tolerant: SRT sequence numbers optional, VTT header/cue-settings
// tolerated ("00:00:01.000 --> 00:00:04.000 position:50%" etc.).
export function parseCues(text) {
  const src = String(text ?? '').replace(/\r\n?/g, '\n');
  const cues = [];
  // ASS/SSA detection: [Script Info] / Dialogue: lines.
  if (/^\s*\[Script Info\]/m.test(src) || /^\s*Dialogue:/m.test(src)) {
    return parseAssCues(src);
  }
  const blocks = src.split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n').filter((l, i, arr) => !(l.trim() === '' && i === arr.length - 1));
    if (lines.length === 0) continue;
    let ti = lines.findIndex((l) => TIMING_RE.test(l));
    if (ti === -1) continue;
    const tm = lines[ti].match(/([0-9:.,]+)\s*-->\s*([0-9:.,]+)/);
    if (!tm) continue;
    const startMs = tsToMs(tm[1]);
    const endMs = tsToMs(tm[2]);
    if (startMs == null || endMs == null || endMs <= startMs) continue;
    const text = textOfCue(lines.slice(ti + 1));
    if (!text) continue;
    cues.push({ startMs, endMs, text });
  }
  return cues;
}

// Minimal ASS/SSA dialogue parser — Jimaku (anime) ships .ass frequently.
// "Dialogue: 0,0:00:05.24,0:00:09.10,Style,Name,0,0,0,,Text with {\tags} and \N breaks"
function parseAssCues(src) {
  const cues = [];
  for (const line of src.split('\n')) {
    if (!/^Dialogue:/i.test(line)) continue;
    const body = line.slice(line.indexOf(':') + 1).trim();
    const fields = body.split(',');
    if (fields.length < 10) continue;
    const startMs = tsToMs((fields[1] || '').replace('.', '.'));
    const endMs = tsToMs(fields[2] || '');
    if (startMs == null || endMs == null || endMs <= startMs) continue;
    // Text = everything after the 9th comma (text itself may contain commas).
    const text = textOfCue([fields.slice(9).join(',')]);
    if (!text) continue;
    cues.push({ startMs, endMs, text });
  }
  return cues;
}

// ─── Sanitizing / normalizing ────────────────────────────────────────────

// Ad/spam signatures — verbatim port of subSanitize.cjs (Task 143/201b, the
// measured granite/OpenSubtitles spam classes). Legit dialogue never matches.
const SPAM_LINE_RE = new RegExp([
  'hoofoot',
  'sports\\s*livestream',
  'livestream\\s+and\\s+highlights',
  'watch\\s+all\\s+sports',
  'to\\s+watch\\s+(all\\s+)?(sports|hd|free)',
  'stream\\s+(movies|sports|anime)\\s+(for\\s+)?free',
  'become\\s+open\\s?subtitles',
  'open\\s?subtitles(\\.org)?\\s+vip',
  '\\bvis(it|ta)\\s+\\S+\\s+(to|for)\\s+',
  '\\bvis(it|ta)\\s+\\S*\\.(com|net|org|ru|xyz|me|tv|cc|site|online|store|top|website|buzz|cfd|sbs|cyou|info|io)\\b',
  '\\b(free|full)\\s+(movies?|streams?|series|anime|hd)\\b[^.!?]{0,40}\\b(vis(it|ta)|click|watch|download|stream)\\b',
  '\\b(subscribe|follow\\s+us|join\\s+us)\\b.{0,30}\\b(for\\s+more|channel|telegram|site)\\b',
  // Task 266: subtitle-site watermarks observed on provider samples
  '\\bsubs?\\s+by\\b.{0,40}\\b(team|org|group|site)\\b.{0,20}$',
].join('|'), 'i');
const URL_ONLY_LINE_RE = /^\s*(?:[-–—•>]+\s*)?(?:https?:\/\/|www\.)\S{4,}\s*$/i;

export function isSpamCue(text) {
  if (!text) return false;
  return SPAM_LINE_RE.test(text) || URL_ONLY_LINE_RE.test(text);
}

// Hygiene pass: drop spam/empty cues, clamp overlaps from sloppy encodes,
// enforce monotonic start times, cap runaway durations. Returns new array.
export function sanitizeCues(cues, { maxCues = 6000, maxDurationMs = 12_000 } = {}) {
  if (!Array.isArray(cues) || cues.length === 0) return [];
  const sorted = cues
    .filter((c) => c && Number.isFinite(c.startMs) && Number.isFinite(c.endMs)
      && c.endMs > c.startMs && typeof c.text === 'string' && c.text.trim())
    .filter((c) => !isSpamCue(c.text))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
    .slice(0, maxCues);
  const out = [];
  for (const c of sorted) {
    const prev = out[out.length - 1];
    let start = c.startMs;
    let end = c.endMs;
    if (end - start > maxDurationMs) end = start + maxDurationMs;
    if (prev) {
      if (start < prev.startMs) continue;                 // non-monotonic
      if (start < prev.endMs && end <= prev.endMs) continue; // fully contained dup
      if (start < prev.endMs) start = prev.endMs;          // partial overlap clamp
      if (end <= start) continue;
    }
    out.push({ startMs: start, endMs: end, text: c.text });
  }
  return out;
}

// ─── Transforms (sync) ───────────────────────────────────────────────────

// Constant offset shift (ms). Positive = later (subtitles appear after video).
export function offsetCues(cues, offsetMs) {
  if (!offsetMs || !Number.isFinite(offsetMs)) return cues;
  return cues.map((c) => ({ ...c, startMs: Math.max(0, c.startMs + offsetMs), endMs: Math.max(1, c.endMs + offsetMs) }));
}

// FPS-ratio rescale (PAL↔NTC drift): t' = t * (inFps / outFps). A 25fps sub
// played on 23.976 video drifts ~4.3% — this is the classic correction.
export function rescaleCues(cues, inFps, outFps) {
  const a = Number(inFps), b = Number(outFps);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0 || Math.abs(a - b) < 0.001) return cues;
  const ratio = a / b;
  return cues.map((c) => ({ ...c, startMs: Math.round(c.startMs * ratio), endMs: Math.round(c.endMs * ratio) }));
}

// ─── Serialization (WebVTT) ──────────────────────────────────────────────

export function cuesToVtt(cues, { header = '' } = {}) {
  const out = ['WEBVTT'];
  if (header) out.push(header);
  out.push('');
  cues.forEach((c, i) => {
    out.push(String(i + 1));
    out.push(`${msToVttTime(c.startMs)} --> ${msToVttTime(c.endMs)}`);
    out.push(c.text);
    out.push('');
  });
  return out.join('\n');
}

// Full normalize pass for a single track: decode → parse → sanitize → VTT.
// Returns { vtt, cueCount } or null when nothing parseable remains.
export function normalizeToVtt(bufOrText) {
  let text;
  try { text = decodeSubtitleText(bufOrText); } catch { return null; }
  if (/^\uFEFF?WEBVTT/.test(String(text).trimStart()) && !parseCues(text).length) {
    // Header-only or exotic VTT — pass through timestamp-normalized.
    const cues = sanitizeCues(parseCues(text));
    if (cues.length) return { vtt: cuesToVtt(cues), cueCount: cues.length };
    return null;
  }
  const cues = sanitizeCues(parseCues(text));
  if (!cues.length) return null;
  return { vtt: cuesToVtt(cues), cueCount: cues.length };
}

// ─── ZIP extraction (fflate) ─────────────────────────────────────────────

// Providers ship subtitle files inside ZIPs (SubSource download, SubDL dl.*,
// Jimaku multi-file entries, OpenSubtitles legacy packs). Extract the best
// candidate: prefer .srt > .vtt > .ass/.ssa, largest text payload wins inside
// a format class. Returns Buffer | null.
export async function extractSubtitleFromZip(zipBuf) {
  const { unzipSync } = await import('fflate');
  let entries;
  try { entries = unzipSync(new Uint8Array(zipBuf)); } catch { return null; }
  const files = Object.entries(entries)
    .filter(([name, data]) => !name.endsWith('/') && data && data.length > 0)
    .map(([name, data]) => ({ name, data, lower: name.toLowerCase() }));
  const pick = (re) => files
    .filter((f) => re.test(f.lower))
    .sort((a, b) => b.data.length - a.data.length)[0] || null;
  return pick(/\.srt$/) || pick(/\.vtt$/) || pick(/\.(ass|ssa)$/) || pick(/\.(txt|sub)$/) || (files[0]?.data ?? null) || null;
}
