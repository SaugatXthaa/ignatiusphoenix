#!/usr/bin/env node
// Task 508 — emit the gist-ready replacement filters (all battery-verified
// through the engine compile law) as a JSON snippet the owner can paste.
import fs from 'fs';

const gist = JSON.parse(fs.readFileSync('/tmp/badges_gist_now.json', 'utf8'));
const gistPattern = (name) => gist.filters.find((f) => f.name === name)?.pattern;

const FIXED_BW = `(?i)(?!.*\\b(?:True[\\s._-]?Hue(?:[\\s._-]?(?:Full[\\s._-]?)?Color)?|COLORIZED|Full[\\s._-]?Color)\\b)(?:\\u206b|\\b(?:Authentic[\\s._-]?(?:BW|Black(?:[\\s._-]?(?:and|&)[\\s._-]?White)?)|Black[\\s._-]*(?:(?:and|&|n)[\\s._-]*)?White|B[\\s._-]*and[\\s._-]*W)\\b|(?:^|[^A-Za-z0-9])BW(?=$|[^A-Za-z0-9])|(?:^|[^A-Za-z0-9])B[\\s._-]*[&＆/][\\s._-]*W(?=$|[^A-Za-z0-9]))`;

const WRAPPER = `(?=[\\s\\S]*(?:^|[^A-Za-z0-9])(?:(?:4320|2160|1440|1080|720|576|480)[pi]?|[48]k|uhd|fhd)(?=$|[^A-Za-z0-9])|\\.(?:mkv|mp4|avi|m2ts|ts|wmv|mov|m4v|mpg|mpeg|webm|iso)(?=$|[^A-Za-z0-9])|(?:^|[^A-Za-z0-9])(?:blu(?:-?ray)?|remux|web[\\s._-]?dl|webrip|hdtv|web)(?=$|[^A-Za-z0-9]))`;
const SCAN = '[\\s\\S]*';
const DTSX = `(?:^|[^A-Za-z0-9])(?:dts(?:[-_: ]x|[.]x(?!26[45])|x(?!26[45])))(?=$|[^A-Za-z])`;
const MA = `(?:^|[^A-Za-z0-9])(?:dts[-_.: ]?x[\\s._-]{0,3}hd[\\s._-]{0,2}(?:ma|master[\\s._-]?audio)|dts[-_.: ]?(?:hd[-_.: ]?)?(?:ma|master[-_.: ]?audio)|dtshdma)(?=$|[^A-Za-z])`;
const HD = `(?:^|[^A-Za-z0-9])(?:dts[-_.: ]?x[\\s._-]{0,3}hd|dts[-_.: ]?hd|dtshd)(?=$|[^A-Za-z])`;
const NO_MA = `(?![\\s\\S]*(?:^|[^A-Za-z0-9])(?:dts[-_.: ]?x?[\\s._-]{0,3}hd[-_.: ]?(?:ma|master[-_.: ]?audio)|dts[-_.: ]?(?:hd[-_.: ]?)?(?:ma|master[-_.: ]?audio))(?=$|[^A-Za-z]))`;
const NO_HD = `(?![\\s\\S]*(?:^|[^A-Za-z0-9])(?:dts[-_.: ]?x?[\\s._-]{0,3}hd|dts[-_.: ]?(?:hd[-_.: ]?)?(?:ma|master[-_.: ]?audio)|dtshd)(?=$|[^A-Za-z]))`;

const ANCHOR_CODEC = `(?:ddp|dd\\+?|truehd|dts[-_.: ]?(?:hd[-_.: ]?(?:ma|x|es)|x|es)?|atmos|e-?ac-?3|eac3|aac|ac3|opus|flac|l?pcm)`;
const anchorAfter = `${ANCHOR_CODEC}[\\s._-]*`;
const chWord = `[\\s._-]*(?:ch|channels?)\\b`;
const codecAfter = `(?=[\\s._-]*(?:ddp|dd\\+?|truehd|dts|atmos|e-?ac-?3|eac3|aac|ac3|opus|flac|l?pcm)(?:$|[^a-z]))`;
function anchoredChannel(pair, extraNeg = '') {
  return `(?i)(?=.*(?:^|[^A-Za-z0-9])(?:${anchorAfter}${pair}(?![0-9])|${pair}(?![0-9])${chWord}|${pair}(?![0-9])${codecAfter}))${extraNeg}`;
}

const filters = [
  { name: 'BLACK & WHITE', pattern: FIXED_BW, note: 'covers B&W / B & W / BW / B.and.W / Black(and|&|n|-|.)White / Authentic / B&W-GRP / -B&W / B/W / BlacknWhite / fullwidth ＆; same True-Hue/COLORIZED/Full-Color negatives' },
  { name: 'DTS:X', pattern: `(?i)^(?=.*${WRAPPER})${NO_HD}(?=${SCAN}${DTSX})`, note: 'relaxed wrapper (ONE release-context signal: resolution OR extension OR source) — the old wrapper demanded two resolutions or an ext followed by text, so ALL forms starved; excludes DTS-HD class' },
  { name: 'DTS:X HD MA', pattern: `(?i)^(?=.*${WRAPPER})(?=${SCAN}${MA})(?=${SCAN}${DTSX})`, note: 'single-token DTS:X HD MA + two-token DTS-X.DTS-HD.MA; the colon in DTS:X is in every sep class' },
  { name: 'DTS:X HD', pattern: `(?i)^(?=.*${WRAPPER})${NO_MA}(?=${SCAN}${HD})(?=${SCAN}${DTSX})`, note: 'single-token DTS:X HD + two-token DTS-X.DTS-HD; excludes MA forms' },
  { name: 'DD+DV', pattern: gistPattern('DD+DV').replaceAll('dd[25](?:[.\\s][01]|\\s[01])', 'dd[\\s._-]?[25](?:[.\\s][01]|\\s[01])'), note: 'same plain-DD+DV badge, the spaced "DD 5.1 DV" form joins (dd[25] was tight). DD++DV stays as-is (it fires correctly on DDP/DD+/EAC3+DV forms)' },
  { name: '2.0', pattern: anchoredChannel(`2[.][01]`), note: 'anchored: codec-adjacent OR ch-word OR number-before-codec; bare 2.0 no longer fires (was [^0-9]2\\.[01])' },
  { name: '5.1', pattern: anchoredChannel(`5[. ][01]`, `(?!.*[^0-9][7-8][. ][01](?![0-9]))`), note: 'anchored; original 7/8 exclusion kept; bare "5.1 Links" no longer false-fires' },
  { name: '6.1', pattern: anchoredChannel(`6[. ][01]`, `(?!.*[^0-9][7-8][ .][0-1]\\b)(?!.*[^0-9]5[ .][0-1]\\b)`), note: 'anchored; original 7/8/5 exclusions kept (the (?<!repac) 1-4 guard dropped: bare 1-4 no longer relevant once anchored)' },
  { name: '7.1', pattern: anchoredChannel(`[7-8][. ][01]`), note: 'anchored; bare "HDR.7.1.mkv" no longer false-fires' },
];

const out = { replaced_filters: filters.map(({ name, pattern }) => ({ name, pattern })) };
fs.writeFileSync('/tmp/task508_gist_fixes.json', JSON.stringify(out, null, 2));
console.log('wrote /tmp/task508_gist_fixes.json');
for (const f of filters) console.log(`- ${f.name} (${f.pattern.length} chars) — ${f.note}`);
