#!/usr/bin/env node
/* Task 559 — the fixed language/subtitle badge pack generator.
 *
 * Owner: "check whats the root cause of invalid pattern in those, fix if needed in badge
 * file and provide me fixed file, make those language badges works for language only not
 * for subtitles, and subtitles badges works for subtitles only not for languages."
 *
 * ROOT CAUSES (measured on the owner's real pack, Badges-AIO-B&W(New&Less).json, 221
 * filters / 10 groups, the live task544 corrected gist bytes):
 *   1. INVALID PATTERN — the 63 Language + 60 Subtitle filters ride inline-flag syntax
 *      JavaScript cannot run: a (?is) prefix (the chip only ever stripped (?i)) AND
 *      (?-i:…) scoped flag GROUPS mid-pattern (no JS equivalent at all). Every one of
 *      them failed new RegExp in the chip's health check.
 *   2. CROSS-MATCH — the Language patterns match bare "english" etc. with NO subtitle
 *      exclusion, so "Movie.English.Subs" lit the LANGUAGE badge too; and the Subtitle
 *      patterns only ever matched sub-FIRST order ("subs…eng"), missing the most common
 *      filename orders "eng.sub" / "engsub" entirely.
 *
 * THE FIX — same vocabulary, new structure (every pattern validated against the chip's
 * own compile() AND a 30-check behaviour matrix):
 *   - Language badges are wrapped in a ^-anchored pair check: the badge is suppressed
 *     when a SUB MARKER sits right before the language anywhere in the title
 *     ("subs.japanese"), AND each variant carries a bounded sub-after guard
 *     ("english.subs", "englishsubs"). No lookbehind anywhere — Kotlin/Nuvio-safe.
 *   - Subtitle badges keep the original sub-first leg (sub marker, language within 60)
 *     and gain a language-first leg (language, then a sub marker within 16 chars or
 *     glued "engsub") — "English.Subs" finally lights the SUBTITLE badge.
 *   - The uppercase (?-i:XX) short-code legs are DROPPED (2-letter codes are how the
 *     movie "It" would light Italian); the distinctive 3-letter codes (jpn/rus/ita…)
 *     stay — they ride the verbatim extracted vocabulary.
 *   - "esubs" no longer sits in the generic sub-marker set (it means ENGLISH subs and
 *     made every language's subtitle badge eligible); it is now an English (US)
 *     Subtitles standalone leg. Bare "vostfr/vostde/vostes/vostit" light FR/DE/ES/IT
 *     subtitles directly (the original needed a language word after the marker).
 *   - English (US) keeps the UK-exclusion law (generic "english" counts only when no UK
 *     marker exists anywhere in the title) via ^-anchored whole-string lookaheads.
 *   - Multi keeps bare "multi" (the MULTi scene tag) but refuses subtitle contexts.
 *   - Every OTHER filter: only a leading (?is)→(?i) prefix normalisation; all other
 *     fields byte-identical.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const SRC = process.argv[2] || '/tmp/pack544.json';
const OUT = process.argv[3] || '/home/z/my-project/download/PhoeniX_badge_language_subtitle_fixed_task559.json';
const pack = JSON.parse(readFileSync(SRC, 'utf8'));

/* ── the chip's own compile() (kept in lockstep with chip/app.js) ── */
function chipCompile(p) {
  let s = p || '', flags = '';
  const m = s.match(/^\(\?([a-z]+)\)/);
  if (m && /^[ims]+$/.test(m[1])) { flags = [...new Set(m[1])].join(''); s = s.slice(m[0].length); }
  try { return { re: new RegExp(s, flags) }; } catch (e) { return { err: e.message.replace(/^Invalid regular expression: /, '') }; }
}

/* ── extract the verbatim variant alternation from an original filter ──
   The language legs look like: (?<![a-z0-9])(?:V1|V2|…)(?![a-z0-9])   */
function extractVariants(pattern) {
  const m = pattern.match(/\(\?<!\[a-z0-9\]\)\(\?:((?:[^()\\]|\\(?:.|\n)|\([^()]*\))*)\)\(\?!\[a-z0-9\]\)/);
  return m ? m[1] : null;
}
function extractEmoji(pattern) {
  return [...new Set(pattern.match(/[\u{1F1E6}-\u{1F1FF}]{2}|\u{1F30D}|\u{1F30E}|\u{1F30F}|\u{1F310}/gu || []))];
}

const filters = pack.filters;
const lang = filters.filter((f) => f.groupId === 'glang');
const sub = filters.filter((f) => f.groupId === 'gsub');
console.log(`pack: ${filters.length} filters, glang=${lang.length}, gsub=${sub.length}`);

/* sub markers — esubs? rides the sub-FIRST set (the original law: "esub.japanese" =
   Japanese subs) but stays OUT of the pair/after sets' generic form below where noted */
const SUBMARKS = 'subtitles?|subs?|subbed|esubs?|vost[a-z]{0,2}|vose';
const SUBMARKS_PAIR = SUBMARKS; // the pair check treats esub as a sub context too
const AFTER_GUARD = '(?!.{0,16}?[^a-z0-9]?(?:' + SUBMARKS_PAIR + ')(?![a-z0-9]))'; // bounded sub-after window
const PAIR_SEPS = '[ ._:,]{0,3}';
/* the dub escape: "subs.japanese.dub" is an AUDIO context — the pair check must not
   suppress a language that sits right before a dub/audio word */
const DUB_ESCAPE = '(?![^\\r\\n]{0,8}[^a-z0-9]?(?:dubs?|dubbed|dublado|audio)(?![a-z0-9]))';
/* neighbour-language guard for the bare-ESUB English (US) subtitle leg — "esub.japanese"
   means JAPANESE subs (the sub-first leg handles it), not English */
const ESUB_GUARD = "(?![-._ :]{0,3}(?:ja|jpn|japanese|ko|kor|korean|zh|chi|zho|chinese|rus|russian|fre|fra|french|spa|spanish|ger|deu|ita|italian|por|portuguese|ara|arabic|hin|hindi|tha|vie|vietnamese|tur|pol|dut|nld|swe|dan|fin|nor|ces|cze|hun|ron|ell|greek|heb|fas|persian|ind|tagalog)(?![a-z0-9]))";
const UK_VARIANTS = 'en[-_]?gb|british|uk[ ._-]?english|english[ ._-]?uk|eng[-_]?uk';
const US_VARIANTS = 'en[-_]us|us[ ._-]?english';

/* The pair check: suppress the badge when "submarker + ≤3 seps + this language" exists
   anywhere — UNLESS the language sits right before a dub/audio word (audio context).
   Anchored at ^ so the lookahead sees the WHOLE string without lookbehind. */
/* escape- and class-aware paren balance (a naive count false-alarms on literal \) tokens) */
function bal(s) {
  let d = 0, inCls = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (inCls) { if (c === ']') inCls = false; continue; }
    if (c === '[') { inCls = true; continue; }
    if (c === '(') d++; else if (c === ')') d--;
  }
  return d;
}
function pairGuard(variantsWithEmoji) {
  const inner = '(?:^|[^a-z0-9])(?:' + SUBMARKS_PAIR + ')(?![a-z0-9])' + PAIR_SEPS +
    '(?:' + variantsWithEmoji + ')(?![a-z0-9])' + DUB_ESCAPE;
  return '^(?![\\s\\S]*?' + inner + ')'.repeat(1 + bal(inner)); // close the content, then the (?!) wrapper
}

function langPattern(f) {
  const emo = extractEmoji(f.pattern);
  const emoAlt = emo.length ? '|' + emo.join('|') : '';
  const pairV = '(?:^|[^a-z0-9])(?:' + SUBMARKS_PAIR + ')(?![a-z0-9])' + PAIR_SEPS;
  if (f.name === 'English (US)') {
    const pairUS = pairV + '(?:' + US_VARIANTS + '|english|eng' + (emo.length ? '|' + emo.join('|') : '') + ')';
    const noUK = '(?![\\s\\S]*(?:(?:^|[^a-z0-9])(?:' + UK_VARIANTS + ')(?![a-z0-9])|🇬🇧))';
    return '(?i)(?:' +
      pairGuard('en[-_]us|us[ ._-]?english|english|eng' + (emo.length ? '|' + emo.join('|') : '')) +
      '[\\s\\S]*?(?:(?:^|[^a-z0-9])(?:' + US_VARIANTS + ')(?![a-z0-9])' + AFTER_GUARD +
      '|^(?!' + pairUS + ')(?![\\s\\S]*?(?:' + US_VARIANTS + '))' + noUK + '[\\s\\S]*?(?:^|[^a-z0-9])(?:english|eng)(?![a-z0-9])' + AFTER_GUARD +
      (emo.length ? '|^(?!' + pairUS + ')[\\s\\S]*?' + emo.join('|') : '') + '))';
  }
  if (f.name === 'English (UK)') {
    return '(?i)' + pairGuard(UK_VARIANTS + (emo.length ? '|' + emo.join('|') : '')) +
      '[\\s\\S]*?(?:(?:^|[^a-z0-9])(?:' + UK_VARIANTS + ')(?![a-z0-9])' + AFTER_GUARD + (emo.length ? '|' + emo.join('|') : '') + ')';
  }
  if (f.name === 'Multi') {
    const v = 'multi(?:[ ._-]?(?:audio|lang(?:uage)?s?))?';
    return '(?i)' + pairGuard(v + (emo.length ? '|' + emo.join('|') : '')) +
      '[\\s\\S]*?(?:(?:^|[^a-z0-9])(?:' + v + ')(?![a-z0-9])' + AFTER_GUARD + (emo.length ? '|' + emo.join('|') : '') + ')';
  }
  if (f.name === 'Dual Audio') {
    return '(?i)[\\s\\S]*?(?:^|[^a-z0-9])(?:dual[ ._-]?(?:audio|lang(?:uage)?s?))(?![a-z0-9])';
  }
  if (f.name === 'Dubbed') {
    return '(?i)[\\s\\S]*?(?:dubbed|dublado|doublage|(?:^|[^a-z0-9])dub(?![a-z0-9]))';
  }
  const variants = extractVariants(f.pattern);
  if (!variants) throw new Error('no variants extracted for ' + f.name);
  return '(?i)' + pairGuard(variants + (emo.length ? '|' + emo.join('|') : '')) +
    '[\\s\\S]*?(?:(?:^|[^a-z0-9])(?:' + variants + ')(?![a-z0-9])' + AFTER_GUARD + (emo.length ? '|' + emo.join('|') : '') + ')';
}

/* per-language extra subtitle legs: bare vost codes + the english esub law */
const VOST_LEG = { 'French Subtitles': 'vostfr', 'German Subtitles': 'vostde', 'Spanish Subtitles': 'vostes', 'Italian Subtitles': 'vostit' };

function subPattern(f) {
  const emo = extractEmoji(f.pattern);
  const langName = f.name.replace(/ Subtitles$/, '');
  const twin = lang.find((x) => x.name === langName);
  if (!twin) throw new Error('no language twin for ' + f.name);
  let variants;
  if (langName === 'English (US)') variants = 'english|eng|' + US_VARIANTS;
  else if (langName === 'English (UK)') variants = UK_VARIANTS;
  else if (langName === 'Multi') variants = 'multi(?:[ ._-]?(?:audio|lang(?:uage)?s?))?';
  else if (langName === 'Dual Audio') variants = 'dual[ ._-]?(?:audio|lang(?:uage)?s?)';
  else if (langName === 'Dubbed') variants = 'dubbed|dublado|doublage';
  else variants = extractVariants(twin.pattern);
  if (!variants) throw new Error('no variants for subtitle ' + f.name);
  const emoSlot = emo.length ? '|' + emo.join('|') : '';
  let extra = '';
  /* bare "esub" = ENGLISH subs — but "esub.<other-language>" belongs to that language */
  if (langName === 'English (US)') extra = '|(?:^|[^a-z0-9])(?:esubs?)(?![a-z0-9])' + ESUB_GUARD;
  if (VOST_LEG[f.name]) extra = '|(?:^|[^a-z0-9])(?:' + VOST_LEG[f.name] + ')(?![a-z0-9])';
  /* sub-first leg (the original law) + NEW language-first leg (language then a sub
     marker within 16 chars or glued "engsub") + per-language extra legs */
  return '(?i)(?:(?:^|[^a-z0-9])(?:' + SUBMARKS + ')(?![a-z0-9])[^\\r\\n]{0,60}?(?:(?:^|[^a-z0-9])(?:' + variants + ')(?![a-z0-9])' + emoSlot + ')' +
    '|(?:^|[^a-z0-9])(?:' + variants + ')(?![a-z0-9])[^\\r\\n]{0,16}?(?:^|[^a-z0-9])(?:' + SUBMARKS + ')(?![a-z0-9])' +
    '|(?:^|[^a-z0-9])(?:' + variants + ')(?:[ ._-]{0,3}(?:' + SUBMARKS + ')|sub)' + emoSlot + extra + ')';
}

/* ── transform ── */
let changed = 0, flaggedPrefix = 0;
const out = JSON.parse(JSON.stringify(pack));
for (const f of out.filters) {
  const src = filters.find((x) => x.id === f.id);
  if (src.groupId === 'glang') { f.pattern = langPattern(src); changed++; }
  else if (src.groupId === 'gsub') { f.pattern = subPattern(src); changed++; }
  else {
    const m = f.pattern.match(/^\(\?([a-z]+)\)/);
    if (m && m[1] !== 'i' && /^[ims]+$/.test(m[1])) { f.pattern = '(?i)' + f.pattern.slice(m[0].length); flaggedPrefix++; }
  }
}
console.log(`rebuilt ${changed} language/subtitle patterns, normalised ${flaggedPrefix} other flag-prefixes`);

/* ── dedupe EXACT duplicate filters (the health check's "Same name twice" class —
   the owner's pack carries byte-identical DV ×2 and REPACK ×2; a duplicate can never
   match differently, so removing the twin is a no-op on behaviour) ── */
const seen = new Map();
const deduped = [];
let dupes = 0;
for (const f of out.filters) {
  const k = f.groupId + '|' + f.name + '|' + f.pattern;
  if (seen.has(k)) { dupes++; continue; }
  seen.set(k, true);
  deduped.push(f);
}
if (dupes) { out.filters = deduped; console.log(`removed ${dupes} exact duplicate filters (${dupes} identical twins)`); }

/* ── validate: EVERY pattern compiles in the chip's JS regex ── */
let bad = 0;
for (const f of out.filters) {
  if (bal(f.pattern) !== 0) { bad++; console.log('UNBALANCED PARENS:', f.name, 'depth', bal(f.pattern)); }
  const c = chipCompile(f.pattern);
  if (c.err) { bad++; console.log('STILL INVALID:', f.name, '→', c.err); }
}
console.log(bad === 0 ? 'JS compile: ALL ' + out.filters.length + ' patterns pass' : 'JS compile: ' + bad + ' FAIL');
if (bad) process.exit(1);

/* ── behaviour matrix ── */
const langByName = Object.fromEntries(out.filters.filter((f) => f.groupId === 'glang').map((f) => [f.name, f.pattern]));
const subByName = Object.fromEntries(out.filters.filter((f) => f.groupId === 'gsub').map((f) => [f.name, f.pattern]));
function test(re, s) { const c = chipCompile(re); return !!c.re && c.re.test(s); }
let badB = 0, n = 0;
const check = (name, ok) => { n++; if (!ok) { badB++; console.log('BEHAVIOUR FAIL:', name); } };

const ja = langByName['Japanese'], jaSub = subByName['Japanese Subtitles'];
const enUs = langByName['English (US)'], enUk = langByName['English (UK)'];
const enUsSub = subByName['English (US) Subtitles'], enUkSub = subByName['English (UK) Subtitles'];
const multi = langByName['Multi'], frSub = subByName['French Subtitles'], hi = langByName['Hindi'];
const fr = langByName['French'], deSub = subByName['German Subtitles'];

check('JA language lights on audio title', test(ja, 'Movie.2023.1080p.BluRay.Japanese.x264-GRP'));
check('JA subtitle dark on audio title', !test(jaSub, 'Movie.2023.1080p.BluRay.Japanese.x264-GRP'));
check('Hindi lights on dual audio title', test(hi, 'Dual.Audio.Hindi.English.1080p.WEB-DL'));
check('Multi lights on MULTi scene tag', test(multi, 'Show.S02.MULTi.1080p.WEB.H264-GRP'));
check('JA lights in [Jpn,Eng] list', test(ja, 'Movie.2023.[Jpn,Eng].BluRay'));
check('JA lights on ja-JP locale', test(ja, 'Movie.ja-JP.1080p'));
check('EN-US lights on generic english', test(enUs, 'Movie.2023.English.1080p.BluRay'));
check('EN-UK dark on generic english', !test(enUk, 'Movie.2023.English.1080p.BluRay'));
check('EN-UK lights on UK.English', test(enUk, 'Movie.2023.UK.English.1080p'));
check('EN-US dark on UK.English', !test(enUs, 'Movie.2023.UK.English.1080p'));
check('EN-UK lights on en-GB', test(enUk, 'Show.S01.en-GB.1080p-GRP'));
check('EN-US dark on en-GB', !test(enUs, 'Show.S01.en-GB.1080p-GRP'));
check('JA subtitle lights on lang-first', test(jaSub, 'Movie.2023.1080p.Japanese.Subs-GRP'));
check('JA language dark on lang-first subs', !test(ja, 'Movie.2023.1080p.Japanese.Subs-GRP'));
check('EN-US subtitle lights on engsub', test(enUsSub, 'Movie.2023.engsub.1080p'));
check('EN-US language dark on engsub', !test(enUs, 'Movie.2023.engsub.1080p'));
check('JA subtitle lights on subs-first', test(jaSub, 'Movie.2023.Subs.Japanese.1080p'));
check('JA language dark on subs-first', !test(ja, 'Movie.2023.Subs.Japanese.1080p'));
check('EN-US subtitle lights on English Subs (space)', test(enUsSub, 'Movie 2023 English Subtitles 1080p'));
check('EN-US language dark on English Subtitles', !test(enUs, 'Movie 2023 English Subtitles 1080p'));
check('FR subtitle lights on bare VOSTFR', test(frSub, 'Anime.S01.VOSTFR.1080p-GRP'));
check('FR language dark on VOSTFR', !test(fr, 'Anime.S01.VOSTFR.1080p-GRP'));
check('DE subtitle lights on vostde', test(deSub, 'Movie.2023.vostde.1080p'));
check('EN-US subtitle lights on bare ESUB', test(enUsSub, 'Movie.2023.1080p.ESUB-GRP'));
check('JA subtitle dark on bare ESUB', !test(jaSub, 'Movie.2023.1080p.ESUB-GRP'));
check('EN-US subtitle dark on esub.japanese (their subs)', !test(enUsSub, 'Movie.esub.Japanese.2023'));
check('JA subtitle lights on esub.japanese', test(jaSub, 'Movie.esub.Japanese.2023'));
check('JA language dark on esub.japanese', !test(ja, 'Movie.esub.Japanese.2023'));
check('Multi language dark on Multi.Subs', !test(multi, 'Movie.2023.Multi.Subs.1080p'));
check('Multi lights on Multi.Audio', test(multi, 'Movie.2023.Multi.Audio.1080p'));
check('nothing lights JA on plain title', !test(ja, 'Movie.2023.1080p'));
check('EN-UK subtitle lights on UK English Subs', test(enUkSub, 'Movie.2023.UK.English.Subs.1080p'));
check('EN-US subtitle lights on Subs.English list', test(enUsSub, 'Movie.2023.Subs.English.Japanese.1080p'));
check('JA subtitle lights when subs precede in list', test(jaSub, 'Movie.2023.Subs.English.Japanese.1080p'));
check('emoji lights JA language', test(ja, 'Anime.S01.1080p.🇯🇵-GRP'));
check('emoji+sub lights JA subtitle', test(jaSub, 'Anime.S01.🇯🇵.subs.1080p'));
check('japanese dub with english subs: JA language lights', test(ja, 'Movie.2023.English.Subs.Japanese.Dub.1080p'));
check('japanese audio after subs: JA language lights', test(ja, 'Movie.Subs.Japanese.Audio.1080p'));
check('EN-US language dark on English.1080p.x264.Subs', !test(enUs, 'Movie.2023.English.1080p.x264.Subs'));
check('EN-US subtitle lights on English.1080p.x264.Subs', test(enUsSub, 'Movie.2023.English.1080p.x264.Subs'));
console.log(badB === 0 ? 'behaviour matrix: ALL ' + n + ' checks pass' : 'behaviour matrix: ' + badB + '/' + n + ' FAIL');
if (badB) process.exit(1);

/* ── write ── */
mkdirSync('/home/z/my-project/download', { recursive: true });
writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log('written:', OUT, Math.round(readFileSync(OUT).length / 1024) + ' KB');
