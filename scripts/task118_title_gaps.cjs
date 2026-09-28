#!/usr/bin/env node
// Task 118 regression: clean titles + no black gaps on cards.
//  A. cleanReleaseTitle — {stream.title} renders the CONTENT title, never the
//     raw release string (user: "full titles with dv hevc for 4khdhub").
//  B. tidyRenderedText + formatStream — optional-group collapse must NOT leave
//     blank lines between title and size (user: "black gaps in the middle").
//  C. {stream.releaseName} keeps the raw string reachable.
'use strict';
const { formatStream, fieldsForStream, cleanReleaseTitle, tidyRenderedText } = require('../src/utils/formatter.cjs');

let pass = 0, fail = 0;
const t = (name, got, want) => {
  const ok = got === want;
  if (ok) pass++; else { fail++; console.error(`FAIL ${name}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`); }
};

// ── A. cleanReleaseTitle ────────────────────────────────────────────────────
t('A1 hubcloud page filename (series)', cleanReleaseTitle('Kaiju.No.8.S02E01.2160p.DV.HEVC.HDR10.HYBRID.REMUX.FraMeSToR-GROUP.mkv'), 'Kaiju No. 8');
t('A2 dotted movie + year', cleanReleaseTitle('Inception.2010.2160p.DV.HEVC.HYBRID.REMUX.FraMeSToR-GROUP.mkv'), 'Inception');
t('A3 curated 4KHDHub displayTitle', cleanReleaseTitle('Kaiju No. 8 (4KHDHub 2160p) [12.4GB]'), 'Kaiju No. 8');
t('A4 curated 4KHDHub.one displayTitle', cleanReleaseTitle('Dune (4KHDHub.one 2160p Orbit) [33.8GB]'), 'Dune');
t('A5 moviesdrive rich title', cleanReleaseTitle('[MoviesDrive 2160p WebDL HEVC]Movie.Name.2023.2160p.WEB-DL.DDP5.1.H.264-HDR-GROUP — Movie.Name.2023.2160p.WEB-DL.mkv'), 'Movie Name');
t('A6 clean title passthrough', cleanReleaseTitle('Kaiju No. 8'), 'Kaiju No. 8');
t('A7 clean title with paren subtitle', cleanReleaseTitle('The Office (US)'), 'The Office (US)');
// Task 119 (user contract): a bare year paren is part of the DISPLAY title —
// "Sample Movie (2024)" must survive; the user's good example keeps the year.
t('A8 clean title with year paren', cleanReleaseTitle('Up (2009)'), 'Up (2009)');
t('A9 year-title 1917', cleanReleaseTitle('1917.2019.2160p.BluRay.REMUX.HEVC.GROUP'), '1917');
t('A10 year-title 2012', cleanReleaseTitle('2012.2009.1080p.BluRay.x264-GROUP'), '2012');
t('A11 title-year inside name', cleanReleaseTitle('Blade.Runner.2049.2017.2160p.WEB-DL.DDP5.1.Atmos.HDR.HEVC-GROUP'), 'Blade Runner 2049');
t('A12 nxsha-style curated passthrough', cleanReleaseTitle('Orbit · Hindi · 4K · 18.9GB'), 'Orbit · Hindi · 4K · 18.9GB');
t('A13 empty → null', cleanReleaseTitle(''), null);
t('A14 null → null', cleanReleaseTitle(null), null);
t('A15 invisible junk stripped', cleanReleaseTitle('Kaiju\u00a0No.\u200b8'), 'Kaiju No.8');
t('A16 dotted title no stop tokens', cleanReleaseTitle('U.S.Marshals.1992.1080p.BluRay.x264-GROUP'), 'U S Marshals');
// Task 119: trailing STRONG junk on a non-dotted string is now tail-trimmed
// (conservative: years/SxxEyy/language words/curated '·' titles never touched).
t('A17 trailing size on non-dotted string tail-trimmed', cleanReleaseTitle('Movie Name 18.9GB'), 'Movie Name');
t('A18 group tag only after name', cleanReleaseTitle('Show.Name.S01.2160p.WEB-DL.DDP5.1.HDR.HEVC-GROUP'), 'Show Name');
t('A19 hindi dubbed release', cleanReleaseTitle('Movie.Name.2024.1080p.Hindi.Dubbed.WEB-DL.H.264-ESub-GROUP'), 'Movie Name');
t('A20 all-tag string falls back', cleanReleaseTitle('2160p.DV.HEVC'), '2160p.DV.HEVC');

// ── B. tidyRenderedText ─────────────────────────────────────────────────────
t('B1 blank lines dropped', tidyRenderedText('Line A\n\n\nLine B'), 'Line A\nLine B');
t('B2 leading/trailing blanks dropped', tidyRenderedText('\n\n  Line A  \n\n'), '  Line A');
t('B3 NBSP-only line dropped', tidyRenderedText('Line A\n\u00a0\u00a0\nLine B'), 'Line A\nLine B');
t('B4 zero-width stripped', tidyRenderedText('Li\u200bne A\nLine B'), 'Line A\nLine B');
t('B5 sentinel line survives (intentional blank)', tidyRenderedText('Line A\n\u0011\nLine B'), 'Line A\n\u0011\nLine B');

// ── B2. formatStream end-to-end: no gaps on rendered cards ─────────────────
const meta4k = { title: 'Kaiju.No.8.S02E01.2160p.DV.HEVC.HDR10.HYBRID.REMUX-GROUP.mkv', height: 2160, bytes: 12.4 * 1024 ** 3, sourceLabel: '4KHDHub', sourceId: '4khdhub' };
const stream4k = { name: '🐦‍🔥 PhoeniX · 4K · 4KHDHub · 📥', title: 'Kaiju No. 8\n2160p · HEVC\n💾 12.4 GB\n🔗 HubCloud (FSL)' };

const gapTpl = '{stream.title}\n{?{stream.quality}\n?}{?{stream.encode}\n?}{?{stream.languages}\n?}{?{stream.releaseGroup}\n?}\n💾 {stream.sizeReadable}';
const gapOut = formatStream({ nameTemplate: '{stream.provider}', descriptionTemplate: gapTpl, meta: meta4k, stream: stream4k });
t('B6 no blank lines in rendered description', gapOut.description.includes('\n\n'), false);
t('B7 title line is clean', gapOut.description.split('\n')[0], 'Kaiju No. 8');
t('B8 size line present after title', gapOut.description.split('\n')[1] === undefined ? false : gapOut.description.split('\n')[1].startsWith('💾'), true);

// {tools.newLine} intentional blank line survives
const nlOut = formatStream({ nameTemplate: '{stream.provider}', descriptionTemplate: 'Title{tools.newLine}{tools.newLine}Body', meta: meta4k, stream: stream4k });
t('B9 tools.newLine blank line preserved', nlOut.description, 'Title\n\nBody');

// ── C. releaseName + clean title surface (fields are NESTED by section) ────
const metaCurated = { title: 'Dune (4KHDHub 2160p) [33.8GB]', releaseName: 'Dune.Part.Two.2024.2160p.DV.HDR10.HEVC.HYBRID.REMUX-FraMeSToR.mkv', height: 2160 };
const f = fieldsForStream(meta4k, stream4k);
t('C1 fields.stream.title clean', f.stream.title, 'Kaiju No. 8');
t('C2 fields.stream.releaseName raw', f.stream.releaseName, meta4k.title);

const rnOut = formatStream({ nameTemplate: '{stream.releaseName}', descriptionTemplate: '{stream.title}', meta: meta4k, stream: stream4k });
t('C3 {stream.releaseName} renders raw string', rnOut.name, meta4k.title);

const f2 = fieldsForStream(metaCurated, { name: 'x', title: 'y' });
t('C4 curated title cleans', f2.stream.title, 'Dune');
t('C5 releaseName passthrough', f2.stream.releaseName, metaCurated.releaseName);

// ── D. fallback paths also tidied ───────────────────────────────────────────
const fb = formatStream({ nameTemplate: '', descriptionTemplate: '', meta: {}, stream: { name: '  Card Name\n\n\nsecond  ', title: 'Desc\n\u00a0\nreal' } });
t('D1 name fallback tidied', fb.name, '  Card Name\nsecond');
t('D2 description fallback tidied', fb.description, 'Desc\nreal');

// ── E. subtitle fields still render (guard the Task 108 surface) ────────────
const metaSubs = { title: 'Show.Name.S01E05.1080p.WEB-DL.mkv', subtitles: [{ lang: 'en' }, { lang: 'hi' }], subtitleEmojis: ['🇬🇧', '🇮🇳'] };
const subOut = formatStream({ nameTemplate: '{stream.provider}', descriptionTemplate: '{stream.title}\n{?{stream.subtitles}?}', meta: metaSubs, stream: { name: 'n', title: 't' } });
t('E1 subtitle line renders without gaps', !subOut.description.includes('\n\n') && subOut.description.split('\n').length >= 2, true);

console.log(`\ntask118_title_gaps: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
