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
  // Task 317: STRUCTURAL UTF-8 arbitration. The old rule (ANY U+FFFD →
  // latin1) flipped WHOLE FILES into mojibake over upstream damage: granite's
  // Shawshank English file carries 575 upstream-corrupted bytes (measured
  // byte-level on cache.vdrk.site) and served "theyï¿½d" for "they'd" plus
  // Ã©-class garbage for every accented char. The comment above it claimed a
  // "rare" threshold that was never implemented. Classify the byte stream
  // instead: well-formed multi-byte UTF-8 sequences vs stray high bytes. A
  // file with real UTF-8 runs IS UTF-8 (with damage) — keep utf8 and repair
  // the damage; a file whose high bytes are all stray leaders is genuinely
  // legacy single-byte — latin1 stays.
  const asUtf8 = buf.toString('utf8');
  if (!asUtf8.includes('\uFFFD')) return asUtf8;
  let validSeq = 0, strayHigh = 0;
  const scanLen = Math.min(buf.length, 65536);
  for (let i = 0; i < scanLen; i++) {
    const b = buf[i];
    if (b < 0x80) continue;
    let len = 0;
    if (b >= 0xc2 && b <= 0xdf) len = 1;
    else if (b >= 0xe0 && b <= 0xef) len = 2;
    else if (b >= 0xf0 && b <= 0xf4) len = 3;
    if (len && i + len < buf.length) {
      let ok = true;
      for (let k = 1; k <= len; k++) if ((buf[i + k] & 0xc0) !== 0x80) { ok = false; break; }
      if (ok) { validSeq++; i += len; continue; }
    }
    strayHigh++;
  }
  if (validSeq > 0 && validSeq >= strayHigh) {
    // UTF-8 with isolated damage — repair: the lost apostrophe between word
    // chars is by far the most common single-char corruption in dialogue
    // subs ("they\uFFFDd"); every other unidentifiable loss is dropped so
    // the mojibake can never render. (Rule: valid multi-byte runs outnumber
    // stray high bytes → the file IS UTF-8. A genuine CP1252/latin1 file
    // scores the inverse — every accented byte is an invalid utf8 leader.)
    return asUtf8.replace(/([A-Za-z])\uFFFD([A-Za-z])/g, "$1'$2").replace(/\uFFFD/g, '');
  }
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

// ─── Parsing (SRT / WebVTT / ASS+SSA / SBV / TTML-DFXP / SCC) ───────────────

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

// Parse any supported subtitle format into cue objects { startMs, endMs, text }.
// Format-tolerant: SRT sequence numbers optional, VTT header/cue-settings
// tolerated ("00:00:01.000 --> 00:00:04.000 position:50%" etc.). Detection
// order: SCC → TTML/DFXP → ASS/SSA → SRT/VTT blocks → SBV (no '→' arrow, so
// it can never collide with the generic parser).
export function parseCues(text) {
  const src = String(text ?? '').replace(/\r\n?/g, '\n');
  // Scenarist CEA-608 closed captions (broadcast .scc).
  if (/^\s*Scenarist_SCC/i.test(src)) return parseSccCues(src);
  // TTML/DFXP (XML timed text — <tt ...><body><div><p begin=...>…)
  if (/<\s*(?:tt\b|tt:tt\b)/i.test(src) && /<\s*p\b[^>]*\bbegin\s*=/i.test(src)) {
    return parseTtmlCues(src);
  }
  // Task 636: SAMI (Microsoft .smi — <SAMI><Body><Sync Start=ms><p>text).
  // Prod-measured 2026-11-28: natsuki.hls.lol serves SAMI content on .srt
  // URLs (180,986 bytes starting "<SAM" = 3c53414d) — the SRT block loop
  // found zero "-->" cues, materialization answered "payload converted to
  // zero VTT" and every such row 404'd, taking the xlat (AI-translation)
  // lane with it (its source ref materializes through the same path). The
  // files ARE real subtitles — parse them.
  if (/<\s*sami[>\s]/i.test(src) || (/<\s*sync\b[^>]*\bstart\s*=\s*["']?\d+/i.test(src) && /<\s*p[\s>]/i.test(src) && !TIMING_RE.test(src))) {
    return parseSamiCues(src);
  }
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
  // SBV fallback: same blank-line blocks but "H:MM:SS.mmm,H:MM:SS.mmm"
  // first rows (no '-->' arrow), so it only fires when SRT/VTT matched nothing.
  if (!cues.length) return parseSbvCues(src);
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

// ─── SAMI (Microsoft Synchronized Accessible Media Interchange, .smi) ────
// Task 636: prod-measured natsuki.hls.lol serves SAMI on .srt URLs. Shape:
//   <SAMI>...<Body>... <Sync Start=1004><p>text<br>&nbsp;</p> ... </Body></SAMI>
// A Sync whose payload is empty/&nbsp; CLOSES the previous cue (the format's
// explicit end marker); otherwise the cue runs to the next Sync's start.
// looksLikeSami guards the HTML-error-page sniffs (verify census +
// materializer + worker): a SAMI file legitimately contains <HEAD>/<BODY>
// markup and must never be rejected as an HTML error page. A real 404/502
// page never carries <SAMI> or <Sync Start=…>.
export function looksLikeSami(s) {
  const t = String(s || '');
  return /<\s*sami[>\s]/i.test(t) || /<\s*sync\b[^>]*\bstart\s*=\s*["']?\d+/i.test(t);
}
function parseSamiCues(src) {
  const cues = [];
  // One pass over <Sync Start=ms> blocks; payload = everything up to the next
  // <Sync> / </Body> / end. Bounded: the same 8MB text cap the worker applies.
  const re = /<\s*sync\b[^>]*\bstart\s*=\s*["']?(\d+)["']?[^>]*>([\s\S]*?)(?=<\s*sync\b|<\s*\/\s*body|<\/\s*SAMI|$)/gi;
  let m;
  let prev = null; // { startMs, text } awaiting its end
  const decode = (t) => t
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
  while ((m = re.exec(src)) !== null) {
    const startMs = parseInt(m[1], 10);
    if (!Number.isFinite(startMs) || startMs < 0) continue;
    const text = decode(m[2] || '');
    if (prev) {
      // The previous cue ends at THIS sync's start (the format's own law —
      // a cue displays until the next sync, whether that sync opens new text
      // or carries the empty close marker).
      if (text) cues.push({ startMs: prev.startMs, endMs: startMs, text: prev.text });
      else cues.push({ startMs: prev.startMs, endMs: Math.max(prev.startMs + 500, startMs), text: prev.text });
      prev = null;
    }
    if (text) prev = { startMs, text };
    if (cues.length >= 30000) break; // paranoia bound, SRT-scale safety
  }
  // Tail cue: no closing sync — standard ~4s display window.
  if (prev) cues.push({ startMs: prev.startMs, endMs: prev.startMs + 4000, text: prev.text });
  return cues.filter((c) => c.endMs > c.startMs);
}

// ─── SBV (YouTube SubViewer) ─────────────────────────────────────────────
// "0:00:01.000,0:00:03.500" newline text lines until a blank line.
function parseSbvCues(src) {
  const cues = [];
  for (const block of src.split(/\n{2,}/)) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) continue;
    const tm = /^(\d{1,3}:\d{2}:\d{2}\.\d{1,3})\s*,\s*(\d{1,3}:\d{2}:\d{2}\.\d{1,3})$/.exec(lines[0]);
    if (!tm) continue;
    const startMs = tsToMs(tm[1]);
    const endMs = tsToMs(tm[2]);
    if (startMs == null || endMs == null || endMs <= startMs) continue;
    const text = textOfCue(lines.slice(1));
    if (!text) continue;
    cues.push({ startMs, endMs, text });
  }
  return cues;
}

// ─── TTML / DFXP (XML timed text) ────────────────────────────────────────
function ttmlTimeToMs(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  // Metric forms: "1.5s" / "1500ms" / "1500mt"
  const metric = /^([\d.]+)(ms|mt|s|h|m)?$/.exec(s);
  if (metric) {
    const v = parseFloat(metric[1]);
    if (!Number.isFinite(v)) return null;
    if (metric[2] === 'ms' || metric[2] === 'mt') return Math.round(v);
    if (metric[2] === 'h') return Math.round(v * 3600000);
    if (metric[2] === 'm') return Math.round(v * 60000);
    return Math.round(v * 1000); // bare seconds + "s"
  }
  // Clock forms: [H:]M:S(.f|,f)? — frames "S:FF" treated as fraction fields.
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?$/.exec(s);
  if (m) {
    const h = m[1] ? parseInt(m[1], 10) : 0;
    const ms = m[4] ? parseInt((m[4] + '000').slice(0, 3), 10) : 0;
    return ((h * 60 + parseInt(m[2], 10)) * 60 + parseInt(m[3], 10)) * 1000 + ms;
  }
  return null;
}
const TTML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function ttmlDecode(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ''; } })
    .replace(/&([a-z]+);/gi, (m, n) => TTML_ENTITIES[n.toLowerCase()] ?? m);
}
function parseTtmlCues(src) {
  const cues = [];
  const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p\s*>/gi;
  let m;
  while ((m = pRe.exec(src))) {
    const attrs = m[1] || '';
    const inner = m[2] || '';
    const attr = (name) => {
      const a = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(attrs);
      return a ? a[1] : null;
    };
    let startMs = ttmlTimeToMs(attr('begin'));
    let endMs = ttmlTimeToMs(attr('end'));
    const durMs = ttmlTimeToMs(attr('dur'));
    if (startMs == null) continue;
    if (endMs == null && durMs != null) endMs = startMs + durMs;
    if (endMs == null || endMs <= startMs) continue;
    const text = ttmlDecode(
      String(inner)
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
    ).replace(/\r/g, '').trim();
    if (!text) continue;
    cues.push({ startMs, endMs, text });
  }
  return cues;
}

// ─── SCC (Scenarist CEA-608 closed captions) ─────────────────────────────
// Pop-on is the dominant broadcast style: caption bytes accumulate in
// non-displayed memory and EOC (End Of Caption) swaps them on-screen. We
// flush a cue at every display/roll event; the sanitizer then clamps the
// overlaps. CEA-608 parity bits are masked; mid-row/PAC/TO control words
// carry positioning/color only (no text) and are skipped; field-2 (CC3/CC4)
// words are ignored so CC1 text never doubles.
const CCA_SPECIAL = { 0x30: '®', 0x31: '°', 0x32: '½', 0x33: '¿', 0x34: '™', 0x35: '¢', 0x37: '♪', 0x38: 'à', 0x3A: 'è', 0x3B: 'â', 0x3C: 'ê', 0x3D: 'î', 0x3E: 'ô', 0x3F: 'û' };
const CCA_ES = { 0x20: 'Á', 0x21: 'É', 0x22: 'Ó', 0x23: 'Ú', 0x24: 'Ü', 0x25: 'ü', 0x26: '‘', 0x27: '¡', 0x28: '*', 0x29: "'", 0x2A: '—', 0x2B: '©', 0x2D: '·', 0x2E: '“', 0x2F: '”', 0x30: 'À', 0x31: 'Â', 0x32: 'Ä', 0x33: 'Ç', 0x34: 'È', 0x35: 'É', 0x36: 'Ê', 0x37: 'Ë', 0x38: 'ë', 0x39: 'Í', 0x3A: 'Î', 0x3B: 'Ï', 0x3D: 'Ò', 0x3E: 'Ô', 0x3F: 'ù' };
const CCA_PT = { 0x20: 'À', 0x21: 'ä', 0x22: 'È', 0x24: 'ì', 0x25: 'ò', 0x26: 'ù', 0x27: 'À', 0x28: 'Ö', 0x29: 'Ü', 0x2A: '“', 0x2B: '„', 0x2C: 'ñ', 0x2D: 'Ñ', 0x2E: 'º', 0x2F: 'ã', 0x30: 'À', 0x31: 'â', 0x32: 'è', 0x34: 'í', 0x35: 'ó', 0x36: 'ú', 0x38: 'ö', 0x39: 'ü' };
function ccaChar(b1, b2) {
  const c1 = b1 & 0x7f, c2 = b2 & 0x7f;
  // G0 text pair: BOTH bytes of the word are characters (CEA-608 packs two
  // 7-bit chars per 16-bit word — dropping the first byte halves the text).
  if (c1 >= 0x20 && c1 <= 0x7f) {
    let out = c1 === 0x7f ? '♪' : String.fromCharCode(c1);
    if (c2 >= 0x20 && c2 <= 0x7f) out += c2 === 0x7f ? '♪' : String.fromCharCode(c2);
    return out;
  }
  // Extended two-byte selectors (0x11 special / 0x12 Spanish-French /
  // 0x13 Portuguese-German) — the second byte indexes the accented char.
  if (c1 === 0x11) return CCA_SPECIAL[c2] ?? '';
  if (c1 === 0x12) return CCA_ES[c2] ?? '';
  if (c1 === 0x13) return CCA_PT[c2] ?? '';
  return '';
}
function sccTimeToMs(raw) {
  const m = /^\s*(\d{1,2}):(\d{2}):(\d{2})[:;](\d{2})\s*$/.exec(String(raw || ''));
  if (!m) return null;
  // SCC timecodes run at 29.97 (drop-frame ';' — the frame DURATION is the
  // same 1001/30 ms either way at this precision).
  const frameMs = 1001 / 30;
  return ((parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) * 60 + parseInt(m[3], 10)) * 1000 + Math.round(parseInt(m[4], 10) * frameMs);
}
function parseSccCues(src) {
  const cues = [];
  let buffer = [];          // non-displayed caption text lines
  let pendingStart = null;  // load time of the current caption
  let lastEnd = 0;
  const flush = (atMs, untilMs) => {
    const text = buffer.map((l) => l.trim()).filter(Boolean).join('\n');
    buffer = [];
    if (!text) { pendingStart = null; return; }
    const start = Math.max(0, pendingStart != null ? pendingStart : Math.max(0, atMs - 2000));
    let end = untilMs != null ? untilMs : atMs + 3000;
    if (end <= start) end = start + 1500;
    if (start < lastEnd) start = lastEnd;
    if (end <= start) { pendingStart = null; return; }
    cues.push({ startMs: start, endMs: end, text });
    lastEnd = end;
    pendingStart = null;
  };
  for (const line of String(src ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*Scenarist_SCC/i.test(line)) continue;
    if (!line.trim()) continue;
    const tm = /^(\d{1,2}:\d{2}:\d{2}[:;]\d{2})/.exec(line);
    if (!tm) continue;
    const tMs = sccTimeToMs(tm[1]) ?? 0;
    const words = line.slice(tm[1].length).trim().split(/\s+/).filter((w) => /^[0-9a-fA-F]{4}$/.test(w));
    for (const w of words) {
      const b1 = parseInt(w.slice(0, 2), 16) & 0x7f;
      const b2 = parseInt(w.slice(2, 4), 16) & 0x7f;
      const raw1 = parseInt(w.slice(0, 2), 16);
      // Field 2 words (CC3/CC4) — ignore to avoid doubled text.
      if (raw1 === 0x1c || raw1 === 0x1d) continue;
      if (b1 === 0x14 || b1 === 0x15) {
        if (b2 === 0x20) { buffer = []; pendingStart = tMs; continue; }        // RCL
        if (b2 === 0x21) { if (buffer.length && buffer[buffer.length - 1].length) buffer[buffer.length - 1] = buffer[buffer.length - 1].slice(0, -1); continue; } // BS
        if (b2 === 0x2b) { continue; }                                          // AOF
        if (b2 === 0x2c) { flush(tMs, tMs); continue; }                         // EDM (clear screen)
        if (b2 === 0x2e) { continue; }                                          // ENM (clear non-displayed)
        if (b2 === 0x2f) { flush(tMs, null); continue; }                        // EOC (display = pop-on cue)
        if (b2 >= 0x25 && b2 <= 0x29 && b2 !== 0x27) { flush(tMs, null); continue; } // RU1-RU4/CR roll-up flushes
        continue; // remaining control words ( alarms, TR, etc.) carry no text
      }
      if (b1 >= 0x10 && b1 <= 0x1f) { // extended char pair or positioning PAC/mid-row
        const ch = ccaChar(b1, b2);
        if (ch) {
          if (!buffer.length) buffer.push('');
          buffer[buffer.length - 1] += ch;
        }
        continue;
      }
      // Plain G0 text pair
      const ch = ccaChar(b1, b2);
      if (!ch) continue;
      if (!buffer.length) buffer.push('');
      buffer[buffer.length - 1] += ch;
    }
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
  // r19 audit fix: the middle token must be DOMAIN-shaped — the old
  // catch-all dropped legit dialogue ("went to visit relatives for…").
  '\\bvis(it|ta)\\s+[a-z0-9.-]+\\.(com|net|org|ru|su|xyz|to|me|cc|tv|info|site|online|club|link|vip|pro|icu|top|biz|store|website|space|fun|live|click|buzz|cfd|sbs|cyou|io|co)\\S*\\s+(to|for)\\s+',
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
  // Task 285 r17 (granite measured): "&nbsp;"-only (entity-whitespace) cues
  // are blank lines in the player — every provider can carry them (granite
  // Inception Korean measured), so the entity-whitespace collapse belongs in
  // the SHARED hygiene pass, not just the granite branch.
  const ENTITY_WS_RE = /^(?:&(?:nbsp|#160|#xa0);|\s)*$/i;
  const sorted = cues
    .filter((c) => c && Number.isFinite(c.startMs) && Number.isFinite(c.endMs)
      && c.endMs > c.startMs && typeof c.text === 'string' && c.text.trim()
      && !ENTITY_WS_RE.test(c.text))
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
// candidate: prefer .srt > .vtt > .ass/.ssa > .sbv/.ttml/.dfxp/.scc > .txt/.sub,
// largest text payload wins inside a format class. Returns Buffer | null.
export async function extractSubtitleFromZip(zipBuf) {
  const { unzipSync } = await import('fflate');
  let entries;
  try {
    // r19 audit fix: bounded decompression — a zip bomb must yield null (→
    // honest empty), not OOM the 512MB tier. fflate's filter receives the
    // UNCOMPRESSED size per entry; anything over 8MB is skipped outright.
    // r22 security-audit run-1 (needs_validation → fixed regardless:
    // subtitle-file-zip-aggregate-unzip): the PER-ENTRY cap alone let N×8MB
    // entries inflate together (verifier measured 162KB zip → 160MB resident
    // synchronously). Aggregate budget: once 16MB of declared output is
    // admitted, later entries are skipped (the pickers need ONE good text
    // file — 16MB is ~15× the largest legit subtitle).
    let admittedBytes = 0;
    entries = unzipSync(new Uint8Array(zipBuf), {
      filter: (f) => {
        const size = f.originalSize == null ? 0 : f.originalSize;
        if (size > 8 * 1024 * 1024) return false;
        if (admittedBytes + size > 16 * 1024 * 1024) return false;
        admittedBytes += size;
        return true;
      },
    });
  } catch { return null; }
  const files = Object.entries(entries)
    .filter(([name, data]) => !name.endsWith('/') && data && data.length > 0)
    .map(([name, data]) => ({ name, data, lower: name.toLowerCase() }));
  const pick = (re) => files
    .filter((f) => re.test(f.lower))
    .sort((a, b) => b.data.length - a.data.length)[0]?.data || null;
  return pick(/\.srt$/) || pick(/\.vtt$/) || pick(/\.(ass|ssa)$/) || pick(/\.(sbv|ttml|dfxp|scc)$/) || pick(/\.(xml|sub|txt)$/) || (files[0]?.data ?? null) || null;
}
