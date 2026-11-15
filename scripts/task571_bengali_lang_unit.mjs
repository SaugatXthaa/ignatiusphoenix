// Task 571 — the SUBTITLE-CONTEXT NEUTRALIZATION + \bben\b removal law for the
// §10 shared language table (owner: 2Peckle cards stamped "Audio: Bengali" on
// titles with no Bengali audio; "Don't hardcode anything for formats for all
// 79 sources — make sure to get and show real enriched metadata").
//
// MEASURED FIRST with the pre-fix production code (2026-11-16):
//   "…Hindi.5.1.ESub.Bengali.Sub.x264…"  → [multi, hi, bn]   (subs tag → audio lie)
//   "…Hindi.Bangla.ESub…"                → [multi, hi, bn]   (same class)
//   "Ben.10.2007.1080p.BluRay.x264"      → [multi, bn]       (personal name)
//   "…x264-BEN.mkv"                      → [multi, bn]       (release-group tag)
//   "…Bengali.Dubbed…" / "…Bangla.1080p…"→ [multi, bn]       (TRUE positives)
// Fix (StreamResolver.addTitleLangCodes, shared by BOTH §10 branches — no
// per-source patch): ① language tokens directly bound to sub/subs/subbed/
// subtitles markers are neutralized from the audio scan (ESub compounds and
// dub/audio composites untouched — "Hindi.ESub" stays Hindi audio);
// ② Bengali rides only its real release tokens bengali/bangla.

import { enrichMeta } from '../src/utils/StreamResolver.js';

const mk = (title, releaseName, extra = {}) => ({
  url: new URL('https://hls.shegu.net/123.m3u8?sign=x'),
  format: 'hls',
  meta: { title, releaseName, countryCodes: ['multi'], sourceId: 'peckle', sourceLabel: '2Peckle', ...extra },
});

const CASES = [
  // ── the measured false classes (must NOT claim Bengali/any audio) ──
  ['subs-context-bengali', mk('Test Movie (2024) (2Peckle 1080p)', 'Test.Movie.2024.1080p.WEB-DL.Hindi.5.1.ESub.Bengali.Sub.x264.mkv'), ['multi', 'hi']],
  ['subs-plain-bengali', mk('Test Movie (2024) (2Peckle 1080p)', 'Test.Movie.2024.1080p.WEB-DL.Bengali.Subs.HEVC.mkv'), ['multi']],
  ['ben-10-title', mk('Ben 10 (2007) (2Peckle 1080p)', 'Ben.10.2007.1080p.BluRay.x264.mkv'), ['multi']],
  ['ben-group-tag', mk('Test Movie (2024) (2Peckle 1080p)', 'Test.Movie.2024.1080p.WEB-DL.x264-BEN.mkv'), ['multi']],
  ['tamil-subbed', mk('Test Movie (2024) (2Peckle 1080p)', 'Test.Movie.2024.Tamil.Subbed.1080p.mkv'), ['multi']],
  ['english-subtitles', mk('Test Movie (2024) (2Peckle 1080p)', 'Test.Movie.2024.1080p.English.Subtitles.x264.mkv'), ['multi']],
  // ── the true positives (must KEEP claiming Bengali audio) ──
  ['bengali-dubbed', mk('Test Movie (2024) (2Peckle 1080p)', 'Test.Movie.2024.Bengali.Dubbed.1080p.WEB-DL.mkv'), ['multi', 'bn']],
  ['bangla-audio', mk('Test Movie (2024) (2Peckle 1080p)', 'Test.Movie.2024.Bangla.1080p.WEB-DL.AAC.mkv'), ['multi', 'bn']],
  // ── the scene conventions that must stay untouched ──
  ['hindi-esub-audio', mk('Test Movie (2024) (2Peckle 1080p)', 'Kgf.Chapter.2.2022.Hindi.1080p.WEB-DL.H264.ESub.mkv'), ['multi', 'hi']],
  ['bangla-esub-consistent', mk('Test Movie (2024) (2Peckle 1080p)', 'Test.Movie.2024.1080p.WEB-DL.Hindi.Bangla.ESub.x264.mkv'), ['multi', 'hi', 'bn']],
  ['dual-audio-untouched', mk('Test Movie (2024) (2Peckle 1080p)', 'Test.Movie.2024.1080p.Dual.Audio.Hindi.English.mkv'), ['multi', 'hi', 'en']],
  // ── real production filenames (pre-fix behavior unchanged) ──
  ['frieren-real', mk('Frieren: Beyond Journey\'s End S02E01 (2Peckle Original)', 'Ss.no.Furren.s02e01.1080p.dual.mkv'), ['multi']],
  ['arcane-real', mk('Arcane S01E01 (2Peckle Original)', 'Arcane.S01E01.4K.HDR.DV.2160p.BDRemux Ita Eng x265-NAHOM.mkv'), ['multi', 'en', 'it']],
  // ── Task-498 static-face law byte-preserved: no tokens detected → profile stands ──
  ['static-498-law', { ...mk('T', 'T.2024.1080p.ESub.Bengali.Sub.x264.mkv'), meta: { title: 'T (2024) (2Peckle 1080p)', releaseName: 'T.2024.1080p.ESub.Bengali.Sub.x264.mkv', countryCodes: ['multi', 'hi', 'en'], staticAudioFace: true, sourceId: 'x' } }, ['multi', 'hi', 'en']],
  // ── REPLACE branch still replaces when REAL tokens exist ──
  ['static-replace-live', { ...mk('T', 'T.2024.Bengali.Dubbed.1080p.mkv'), meta: { title: 'T (2024) (2Peckle 1080p)', releaseName: 'T.2024.Bengali.Dubbed.1080p.mkv', countryCodes: ['multi', 'hi', 'en'], staticAudioFace: true, sourceId: 'x' } }, ['multi', 'bn']],
];

let fail = 0;
for (const [name, card, expected] of CASES) {
  const out = enrichMeta(card);
  const got = JSON.stringify(out.meta.countryCodes);
  const ok = got === JSON.stringify(expected);
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name.padEnd(24)} -> ${got}${ok ? '' : ` expected ${JSON.stringify(expected)}`}`);
}
console.log(fail ? `${fail} FAILURES` : `${CASES.length}/${CASES.length} green`);
process.exit(fail ? 1 : 0);
