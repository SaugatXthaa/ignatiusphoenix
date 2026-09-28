#!/usr/bin/env node
// Task 119 regression — "For hdhub and other make the streams show like the
// last streams format for titles and others" (user examples):
//   GOOD:  🎬 Sample Movie (2024)
//   BAD:   🎬 Sample Movie (2024).dv.hevc/hindi/english.mkv.hdhub4u
// "But don't hardcode it … for other kind of formatters also make all the
//  formats code show as per the codes. Titles means only movie titles not
//  other unwanted."
//  A. cleanReleaseTitle — year-paren preservation + junk-tail death (walk,
//     tail-trim, slash-composites) — no year loss on display titles.
//  B. Bare AIOStreams-style field aliases — {title} ≡ {stream.title}: imported
//     formats must render through the real codes, never ship literal braces.
//  C. End-to-end formatStream — 4khdhub/hdhub4u-shaped meta renders clean
//     titles for stream.* AND bare-field templates; fail-open intact.
'use strict';
const { formatStream, cleanReleaseTitle } = require('../src/utils/formatter.cjs');

let pass = 0, fail = 0;
const t = (name, got, want) => {
  const ok = got === want;
  if (ok) pass++; else { fail++; console.error(`FAIL ${name}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`); }
};

// ── A. cleanReleaseTitle — the user's contract ─────────────────────────────
// A1/A2: the user's EXACT example pair.
t('A1 good display title keeps year', cleanReleaseTitle('Sample Movie (2024)'), 'Sample Movie (2024)');
t('A2 user junk tail dies, year kept', cleanReleaseTitle('Sample Movie (2024).dv.hevc/hindi/english.mkv.hdhub4u'), 'Sample Movie (2024)');
// A3-A7: tail shapes must never survive.
t('A3 ext before site tag', cleanReleaseTitle('Sample Movie (2024).mkv.hdhub4u'), 'Sample Movie (2024)');
t('A4 bare site tag tail', cleanReleaseTitle('Sample Movie (2024).hdhub4u'), 'Sample Movie (2024)');
t('A5 slash language composite', cleanReleaseTitle('Sample Movie (2022) hindi/english.mkv'), 'Sample Movie (2022)');
t('A6 slash codec composite', cleanReleaseTitle('Sample Movie (2022).hevc/hindi/english.mkv'), 'Sample Movie (2022)');
t('A7 dotted release with paren year', cleanReleaseTitle('Movie.Name.(2023).1080p.WEB-DL.mkv'), 'Movie Name (2023)');
// A8-A10: space-separated junk tails (non-dotted) — conservative tail-trim.
t('A8 space tail strong junk', cleanReleaseTitle('Sample Movie (2023) 2160p WebDL HEVC esub'), 'Sample Movie (2023)');
t('A9 space tail dual audio', cleanReleaseTitle('Sample Movie (2023) Dual Audio 1080p'), 'Sample Movie (2023)');
t('A10 space tail site tag', cleanReleaseTitle('Sample Movie (2023) hdhub4u'), 'Sample Movie (2023)');
// A11-A16: real titles that must NEVER be damaged.
t('A11 title-is-a-year', cleanReleaseTitle('2012 (2009)'), '2012 (2009)');
t('A12 lang word inside title', cleanReleaseTitle('English Vinglish (2012)'), 'English Vinglish (2012)');
t('A13 slash inside title word', cleanReleaseTitle('Kiss/Kill (2024) 1080p'), 'Kiss/Kill (2024)');
t('A14 curated dots passthrough (NxSHA)', cleanReleaseTitle('Orbit · Hindi · 4K · 18.9GB'), 'Orbit · Hindi · 4K · 18.9GB');
t('A15 episode label SxxEyy untouched', cleanReleaseTitle('Sample Show S01E04'), 'Sample Show S01E04');
t('A16 paren subtitle untouched', cleanReleaseTitle('The Office (US)'), 'The Office (US)');
// A17-A20: dotted release conventions unchanged from Task 118.
t('A17 dotted movie + year', cleanReleaseTitle('Inception.2010.2160p.DV.HEVC.HYBRID.REMUX.FraMeSToR-GROUP.mkv'), 'Inception');
t('A18 year-in-title pair', cleanReleaseTitle('Blade.Runner.2049.2017.2160p.WEB-DL.DDP5.1.Atmos.HDR.HEVC-GROUP'), 'Blade Runner 2049');
t('A19 abbrev dots + tag groups', cleanReleaseTitle('Kaiju.No.8 (4KHDHub 2160p) [12.4GB]'), 'Kaiju No. 8');
t('A20 rich dash hdhub4u spec', cleanReleaseTitle('Inception (2010) — [HDHub4u 2160p BluRay HEVC Hindi + English]'), 'Inception (2010)');

// ── B. bare AIOStreams-style field aliases ─────────────────────────────────
const meta = {
  title: 'Inception (2010) (4KHDHub 2160p) [12.4GB]',
  bytes: 12400000000, height: 2160, hdr: 'DV,HDR', codec: 'HEVC',
  audioCodec: 'DD+', sourceType: 'BluRay', countryCodes: ['hi', 'en'],
};
const stream = { name: 'NATIVE NAME', title: 'NATIVE TITLE' };
const extras = { config: {} };

const bare = formatStream({
  nameTemplate: '{title}', descriptionTemplate: '🎬 {title}',
  meta, stream, addonName: 'PhoeniX', ...extras,
});
t('B1 bare {title} name renders (not literal)', bare.name === '{title}', false);
t('B2 bare {title} = clean content title', bare.name, 'Inception (2010)');
t('B3 bare {title} in description w/ emoji', bare.description, '🎬 Inception (2010)');

const bare2 = formatStream({
  nameTemplate: '{quality} {encode}',
  descriptionTemplate: '💾 {size} • 🎞️ {encode} • 🔅 {visualTags}',
  meta, stream, addonName: 'PhoeniX', ...extras,
});
t('B4 bare {quality} renders sourceType', bare2.name, 'BluRay HEVC');
t('B5 bare {size} renders raw bytes digits', /\d{9,}/.test(bare2.description), true);
t('B6 bare {encode}/{visualTags} in description', bare2.description.includes('HEVC'), true);

const unknown = formatStream({
  nameTemplate: 'X {bogusfield} Y', descriptionTemplate: 'ok',
  meta, stream, addonName: 'PhoeniX', ...extras,
});
t('B7 unknown bare name stays literal (documented)', unknown.name, 'X {bogusfield} Y');

const dot = formatStream({
  nameTemplate: '{stream.title}', descriptionTemplate: '{stream.releaseName}',
  meta, stream, addonName: 'PhoeniX', ...extras,
});
t('B8 stream.title identical to bare {title}', dot.name, 'Inception (2010)');
t('B9 releaseName keeps the raw string', dot.description, 'Inception (2010) (4KHDHub 2160p) [12.4GB]');

// modifiers work through the bare alias (AIOStreams templates use ::modifiers)
const mod = formatStream({
  nameTemplate: '{size::bytes2}',
  descriptionTemplate: "{languages::join(' / ')}",
  meta, stream, addonName: 'PhoeniX', ...extras,
});
t('B10 bare field + ::bytes2 modifier (canonical GiB)', mod.name, '11.55 GiB');
t('B11 bare field + ::join modifier', mod.description, 'Hindi / English');

// ── C. end-to-end card shapes ───────────────────────────────────────────────
const card = formatStream({
  nameTemplate: '🔥 4K UHD • {stream.resolution}',
  descriptionTemplate: '🎬 {title}{tools.newLine}📽️ {quality} 🎞️ {encode} 🔅 {visualTags}{tools.newLine}🎼 {audioTags} 🎶 {audioChannels}{tools.newLine}📦 {size::bytes2}',
  meta, stream, addonName: 'PhoeniX', ...extras,
});
t('C1 name template renders resolution', card.name, '🔥 4K UHD • 2160p');
t('C2 title line = clean title only', card.description.split('\n')[0], '🎬 Inception (2010)');
t('C3 no junk on any line', /\.dv\.hevc|hdhub4u\.|\.mkv|\[12\.4GB\]/.test(card.description), false);
t('C4 quality line present', /BluRay/.test(card.description), true);
t('C5 size line present', /11\.55 GiB/.test(card.description), true);

// dotted release-name meta (hdhub4u filename class) through {stream.title}
const dotted = formatStream({
  nameTemplate: '{stream.resolution}',
  descriptionTemplate: '🎬 {stream.title}',
  meta: { ...meta, title: 'Inception.2010.1080p.BluRay.Hindi.5.1-English.5.1.ESub.x264-HDHub4u.Tv.mkv' },
  stream, addonName: 'PhoeniX', ...extras,
});
t('C6 dotted filename title cleaned', dotted.description, '🎬 Inception');

// fail-open intact: a broken section-prefixed token ships the native text
const failOpen = formatStream({
  nameTemplate: '{stream.', descriptionTemplate: '🎬 {stream.broken[}', 
  meta, stream, addonName: 'PhoeniX', ...extras,
});
t('C7 fail-open ships native name', failOpen.name, 'NATIVE NAME');
t('C8 fail-open ships native title', failOpen.description, 'NATIVE TITLE');

// blank-line hygiene on a template with empty optional groups (the gap class)
const gaps = formatStream({
  nameTemplate: 'N',
  descriptionTemplate: '{?{stream.message}?}\n{?{stream.folderName}?}\n🎬 {title}\n\n\n📦 {size::bytes2}',
  meta, stream, addonName: 'PhoeniX', ...extras,
});
t('C9 no blank-line gaps between fields', gaps.description, '🎬 Inception (2010)\n📦 11.55 GiB');

console.log(`task119_title_year_aliases: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
