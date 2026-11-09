#!/usr/bin/env node
// Task 508 — the gist authoring-artifact battery. Owner: "This regex is not
// working for git black and white badge … check and fix this regex", plus the
// DTS:X HD / DD+DV never-fire artifacts and the bare Channels divergence.
// Measures: (A) the CURRENT gist patterns through the REAL engine compile law
// (badgeEngine.compileBadgeConfig → matchBadges) against a full form battery;
// (B) fixed candidate patterns through the SAME law — a candidate only ships
// in the report when every positive fires and every negative stays clean.
import { compileBadgeConfig } from '../src/utils/badgeEngine.cjs';

// ---------- the exact CURRENT gist patterns (fetched 2026-11-10) ----------
const CURRENT_BW = `(?i)(?!.*\\b(?:True[\\s._-]?Hue(?:[\\s._-]?(?:Full[\\s._-]?)?Color)?|True\\.Hue|COLORIZED|Full[\\s._-]?Color)\\b)(?:\\u206b|\\b(?:Authentic[\\s._-]?(?:BW|Black(?:[\\s._-]?(?:and|&)[\\s._-]?White)?)|Authentic\\.BW|Black[\\s._-]?(?:and|&)[\\s._-]?White)\\b|(?:[\\s._]|^)BW(?:[\\s._]|$)|(?:[\\s._]|^)B\\s*[&＆]\\s*W(?:[\\s._]|$))`;

// the owner's pasted 4-branch draft (chat, 2026-11-10)
const PASTED_BW = `(?i)(?!.*\\b(?:True[\\s._-]?Hue(?:[\\s._-]?(?:Full[\\s._-]?)?Color)?|True\\.Hue|COLORIZED|Full[\\s._-]?Color)\\b)(?:\\u206b|\\b(?:Authentic[\\s._-]?(?:BW|Black(?:[\\s._-]?(?:and|&)[\\s._-]?White)?)|Authentic\\.BW|Black[\\s._-]?(?:and|&)[\\s._-]?White)\\b|(?:[\\s._-]|^)BW(?:[\\s._-]|$)|(?:[\\s._]|^)B\\s*[&＆]\\s*W(?:[\\s._]|$)|(?:[\\s._-]|^)B[\\s._-]?and[\\s._-]?W(?:[\\s._-]|$))`;

// FIXED candidate — every measured wild form, hyphen-tolerant, same negatives
const FIXED_BW = `(?i)(?!.*\\b(?:True[\\s._-]?Hue(?:[\\s._-]?(?:Full[\\s._-]?)?Color)?|COLORIZED|Full[\\s._-]?Color)\\b)(?:\\u206b|\\b(?:Authentic[\\s._-]?(?:BW|Black(?:[\\s._-]?(?:and|&)[\\s._-]?White)?)|Black[\\s._-]*(?:(?:and|&|n)[\\s._-]*)?White|B[\\s._-]*and[\\s._-]*W)\\b|(?:^|[^A-Za-z0-9])BW(?=$|[^A-Za-z0-9])|(?:^|[^A-Za-z0-9])B[\\s._-]*[&＆/][\\s._-]*W(?=$|[^A-Za-z0-9]))`;

// ---------- DTS:X family: current 73/74/75 wrapper is starved ----------
// the current filters demand TWO resolution tokens OR an extension FOLLOWED BY
// more text — 'Movie.2024.2160p.DTS-X.mkv' (the most common shape) matches
// NEITHER branch, so all three badges starve on ordinary releases.
// CURRENT patterns load straight from the gist JSON (no transcription risk):
import fs from 'fs';
const gist = JSON.parse(fs.readFileSync('/tmp/badges_gist_now.json', 'utf8'));
const gistPattern = (name) => gist.filters.find((f) => f.name === name)?.pattern;

// FIXED wrapper: ONE release-context signal (a resolution token OR an
// extension OR a source token), siblings keep their own partition guards.
const WRAPPER = `(?=[\\s\\S]*(?:^|[^A-Za-z0-9])(?:(?:4320|2160|1440|1080|720|576|480)[pi]?|[48]k|uhd|fhd)(?=$|[^A-Za-z0-9])|\\.(?:mkv|mp4|avi|m2ts|ts|wmv|mov|m4v|mpg|mpeg|webm|iso)(?=$|[^A-Za-z0-9])|(?:^|[^A-Za-z0-9])(?:blu(?:-?ray)?|remux|web[\\s._-]?dl|webrip|hdtv|web)(?=$|[^A-Za-z0-9]))`;
const SCAN = '[\\s\\S]*';
const DTSX = `(?:^|[^A-Za-z0-9])(?:dts(?:[-_: ]x|[.]x(?!26[45])|x(?!26[45])))(?=$|[^A-Za-z])`;
const MA = `(?:^|[^A-Za-z0-9])(?:dts[-_.: ]?x[\\s._-]{0,3}hd[\\s._-]{0,2}(?:ma|master[\\s._-]?audio)|dts[-_.: ]?(?:hd[-_.: ]?)?(?:ma|master[-_.: ]?audio)|dtshdma)(?=$|[^A-Za-z])`;
const HD = `(?:^|[^A-Za-z0-9])(?:dts[-_.: ]?x[\\s._-]{0,3}hd|dts[-_.: ]?hd|dtshd)(?=$|[^A-Za-z])`;
const NO_MA = `(?![\\s\\S]*(?:^|[^A-Za-z0-9])(?:dts[-_.: ]?x?[\\s._-]{0,3}hd[-_.: ]?(?:ma|master[-_.: ]?audio)|dts[-_.: ]?(?:hd[-_.: ]?)?(?:ma|master[-_.: ]?audio))(?=$|[^A-Za-z]))`;
const NO_HD = `(?![\\s\\S]*(?:^|[^A-Za-z0-9])(?:dts[-_.: ]?x?[\\s._-]{0,3}hd|dts[-_.: ]?(?:hd[-_.: ]?)?(?:ma|master[-_.: ]?audio)|dtshd)(?=$|[^A-Za-z]))`;
const fixedPlain = `(?i)^(?=.*${WRAPPER})${NO_HD}(?=${SCAN}${DTSX})`;
const fixedHDMA = `(?i)^(?=.*${WRAPPER})(?=${SCAN}${MA})(?=${SCAN}${DTSX})`;
const fixedHD = `(?i)^(?=.*${WRAPPER})${NO_MA}(?=${SCAN}${HD})(?=${SCAN}${DTSX})`;

// DD+DV fixed candidate: same partition, the spaced 'DD 5.1' form joins
// (the gist's dd[25] is tight — 'DD 5.1 DV' never fired), + the loose
// (?=.{1,120}) branch tail kept verbatim. (built after the gist load below)
let fixedDDDV;

// ---------- DD+DV pair: measure which class each fires on ----------
// (patterns load verbatim from the gist JSON — filters 68 'DD++DV' / 69 'DD+DV')
const CURRENT_DDPP_DV = gistPattern('DD++DV');
const CURRENT_DDDV = gistPattern('DD+DV');
fixedDDDV = CURRENT_DDDV.replaceAll('dd[25](?:[.\\s][01]|\\s[01])', 'dd[\\s._-]?[25](?:[.\\s][01]|\\s[01])');

// ---------- channels: current bare vs FIXED anchored ----------
const ANCHOR_CODEC = `(?:ddp|dd\\+?|truehd|dts[-_.: ]?(?:hd[-_.: ]?(?:ma|x|es)|x|es)?|atmos|e-?ac-?3|eac3|aac|ac3|opus|flac|l?pcm)`;
function anchoredChannel(pair) { // pair like '2[.][01]'
  return `(?i)(?=.*(?:^|[^A-Za-z0-9])(?:${ANCHOR_CODEC}[\\s._-]*${pair}(?![0-9])|${pair}(?![0-9])[\\s._-]*(?:ch|channels?)\\b|${pair}(?![0-9])(?=[\\s._-]*(?:ddp|dd\\+?|truehd|dts|atmos|e-?ac-?3|eac3|aac|ac3|opus|flac|l?pcm)(?:$|[^a-z]))))`;
}
const CURRENT_CH = {
  '2.0': `[^0-9]2\\.[01](?![0-9])`,
  '5.1': `^(?=.*[^0-9]5[. ][01](?![0-9]))(?!.*[^0-9][7-8][. ][01](?![0-9]))`,
  '6.1': `(?i)(?=.*[^0-9]6[ .][0-1]\\b)(?!.*[^0-9][7-8][ .][0-1]\\b)(?!.*[^0-9]5[ .][0-1]\\b)(?!.*(?<!repac)[^0-9][1-4][ .][0-1]\\b|\\\\b(Stereo|Mono)\\\\b)`,
  '7.1': `[^0-9][7-8][. ][01](?![0-9])`,
};
const FIXED_CH = {
  '2.0': anchoredChannel(`2[.][01]`),
  '5.1': `(?i)(?=.*(?:^|[^A-Za-z0-9])(?:${ANCHOR_CODEC}[\\s._-]*5[. ][01](?![0-9])|5[. ][01](?![0-9])[\\s._-]*(?:ch|channels?)\\b|5[. ][01](?![0-9])(?=[\\s._-]*(?:ddp|dd\\+?|truehd|dts|atmos|e-?ac-?3|eac3|aac|ac3|opus|flac|l?pcm)(?:$|[^a-z]))))(?!.*[^0-9][7-8][. ][01](?![0-9]))`,
  '6.1': `(?i)(?=.*(?:^|[^A-Za-z0-9])(?:${ANCHOR_CODEC}[\\s._-]*6[. ][01](?![0-9])|6[. ][01](?![0-9])[\\s._-]*(?:ch|channels?)\\b|6[. ][01](?![0-9])(?=[\\s._-]*(?:ddp|dd\\+?|truehd|dts|atmos|e-?ac-?3|eac3|aac|ac3|opus|flac|l?pcm)(?:$|[^a-z]))))(?!.*[^0-9][7-8][ .][0-1]\\b)(?!.*[^0-9]5[ .][0-1]\\b)`,
  '7.1': `(?i)(?=.*(?:^|[^A-Za-z0-9])(?:${ANCHOR_CODEC}[\\s._-]*[7-8][. ][01](?![0-9])|[7-8][. ][01](?![0-9])[\\s._-]*(?:ch|channels?)\\b|[7-8][. ][01](?![0-9])(?=[\\s._-]*(?:ddp|dd\\+?|truehd|dts|atmos|e-?ac-?3|eac3|aac|ac3|opus|flac|l?pcm)(?:$|[^a-z]))))`,
};

// ---------- batteries ----------
const bwPos = [
  ['B&W dotted', 'Movie.2024.1080p.B&W.GRP.mkv'],
  ['B&W spaced text', 'Movie 2024 1080p B&W GRP.mkv'],
  ['B & W spaced amp', 'Movie.2024.1080p.B & W.GRP.mkv'],
  ['BW plain', 'Movie.2024.1080p.BW.GRP.mkv'],
  ['B.and.W (4khdhub)', 'Movie.2024.1080p.B.and.W.AMZN.WEB-DL.mkv'],
  ['Spider-Noir real', 'Spider-Noir.S01.1080p.B.and.W.AMZN.WEB-DL.Hindi.DDP5.1-English.DDP5.1.Atmos.H.264-4kHdHub.Com.zip'],
  ['Black and White', 'Movie.2024.1080p.Black and White.2160p.mkv'],
  ['Black.and.White', 'Movie.2024.1080p.Black.and.White.mkv'],
  ['Black-White', 'Movie.2024.1080p.Black-White.mkv'],
  ['Black&White', 'Movie.2024.1080p.Black&White.mkv'],
  ['Authentic.BW', 'Movie.2024.1080p.Authentic.BW.mkv'],
  ['Authentic Black.and.White', 'Movie.2024.1080p.Authentic.Black.and.White.mkv'],
  ['BW-GRP hyphen tail', 'Movie.2024.BW-GRP.mkv'],
  ['hyphen head BW', 'Movie-BW.2024.mkv'],
  ['B&W-GRP hyphen tail', 'Movie.2024.B&W-GRP.mkv'],
  ['hyphen head B&W', 'Movie-B&W.2024.mkv'],
  ['B/W slash', 'Movie.2024.1080p.B/W.mkv'],
  ['UPPER dotted', 'BLACK.AND.WHITE.2024.mkv'],
  ['lowercase b&w', 'movie.b&w.2024.mkv'],
  ['Bw mixed case', 'Movie.2024.Bw.mkv'],
  ['B＆W fullwidth', 'Movie.2024.B＆W.mkv'],
  ['BlacknWhite', 'Movie.2024.1080p.BlacknWhite.mkv'],
];
const bwNeg = [
  ['True-Hue', 'Movie.2024.1080p.True-Hue.mkv'],
  ['True.Hue.Full.Color', 'Movie.2024.1080p.True.Hue.Full.Color.mkv'],
  ['COLORIZED', 'Movie.2024.1080p.COLORIZED.mkv'],
  ['Full.Color', 'Movie.2024.1080p.Full.Color.mkv'],
  ['Black Widow', 'Movie.2024.1080p.Black.Widow.WEB-DL.mkv'],
  ['Snow White', 'Snow.White.and.the.Seven.Dwarfs.1937.1080p.mkv'],
  ['Babylon', 'Babylon.2022.1080p.BluRay.mkv'],
  ['Bandwidth word', 'Router.Bandwidth.Documentary.2024.mkv'],
  ['plain release', 'Movie.2024.1080p.BluRay.x264-GRP.mkv'],
];
const dtsxPos = [
  ['plain dotted', 'Movie.2024.2160p.BluRay.DTS-X.7.1.HEVC-GRP.mkv'],
  ['plain colon', 'Movie.2024.2160p.BluRay.DTS:X.7.1.HEVC-GRP.mkv'],
  ['plain bare (no ext)', 'Movie.2024.2160p.BluRay REMUX DTS-X 7.1 HEVC-GRP'],
  ['HD MA single token', 'Movie.2024.2160p.UHD.BluRay.DTS:X HD MA.7.1.HEVC-GRP.mkv'],
  ['HD MA two tokens', 'Movie.2024.2160p.UHD.BluRay.REMUX.DTS-X.DTS-HD.MA.5.1.HEVC-GRP.mkv'],
  ['HD single token', 'Movie.2024.2160p.BluRay.DTS:X HD.7.1.HEVC-GRP.mkv'],
  ['HD two tokens', 'Movie.2024.2160p.BluRay.REMUX.DTS-X.DTS-HD.5.1-GRP.mkv'],
];
const dtsxNeg = [
  ['no dts at all', 'Movie.2024.2160p.BluRay.DDP5.1.Atmos.HEVC-GRP.mkv'],
  ['chat text', 'does anyone have dts:x audio here'],
  ['dtshd in x264?', 'Movie.2024.720p.x264.HDTV-GRP.mkv'],
];
const ddDvPos = [
  ['DDP DV', 'Movie.2024.2160p.WEB-DL.DDP5.1.DV.H.265-GRP.mkv'],
  ['DD+ DV', 'Movie.2024.2160p.WEB-DL.DD+.DV.H.265-GRP.mkv'],
  ['plain DD5.1 DV', 'Movie.2024.1080p.DD5.1.DV.x264-GRP.mkv'],
  ['DD 5.1 spaced DV', 'Movie 2024 1080p DD 5.1 DV x264-GRP.mkv'],
  ['DD5.1 dovi', 'Movie.2024.1080p.DD5.1.dovi.x264-GRP.mkv'],
];
const ddDvNeg = [
  ['DDP no DV', 'Movie.2024.2160p.WEB-DL.DDP5.1.H.265-GRP.mkv'],
  ['DV no DD', 'Movie.2024.2160p.WEB-DL.TrueHD.Atmos.DV.HEVC-GRP.mkv'],
];
const chPos = [
  ['DDP5.1', 'Movie.2024.1080p.NF.WEB-DL.DDP5.1.Atmos.H.264-GRP.mkv', '5.1'],
  ['DD 5.1', 'Movie.2024.1080p.WEB-DL.DD 5.1.H.264-GRP.mkv', '5.1'],
  ['DDP 7.1', 'Movie.2024.2160p.WEB-DL.DDP 7.1.H.265-GRP.mkv', '7.1'],
  ['DDP7.1', 'Movie.2024.2160p.WEB-DL.DDP7.1.H.265-GRP.mkv', '7.1'],
  ['TrueHD Atmos 7.1', 'Movie.2024.2160p.BluRay.TrueHD.Atmos.7.1.HEVC-GRP.mkv', '7.1'],
  ['AAC5.1', 'Movie.2023.1080p.WEB-DL.AAC5.1.H.264-GRP.mkv', '5.1'],
  ['E-AC-3 5.1', 'Movie.2024.1080p.WEB-DL.E-AC-3.5.1.H.264-GRP.mkv', '5.1'],
  ['FLAC 2.0', 'Casablanca.1942.2160p.REMUX.English.FLAC 2.0.HEVC.mkv', '2.0'],
  ['PCM 5.1', 'Movie.2010.1080p.BluRay.PCM 5.1.AVC-GRP.mkv', '5.1'],
  ['DD1.0', 'Casablanca.1942.1080p.BluRay.English.DD1.0.x264.mkv', '2.0-none'],
  ['7.1 ch', 'Show.2024.1080p.WEB-DL.DDP 7.1 Ch.H.264-GRP.mkv', '7.1'],
  ['DTS-HD MA 5.1', 'Movie.2024.1080p.BluRay.DTS-HD.MA.5.1.AVC-GRP.mkv', '5.1'],
  ['DTS-ES 6.1', 'Movie.1998.1080p.BluRay.DTS-ES 6.1.AVC-GRP.mkv', '6.1'],
];
const chNeg = [
  ['bare 5.1 no codec', '1080p 10bit 5.1 Links [2.2GB]'],
  ['bare 7.1 no codec', 'The.Batman.2022.2160p.HDR.7.1.mkv'],
  ['year res', 'Dune.2021.1080p.BluRay.x264-GRP.mkv'],
  ['size token', 'Movie.2024.1080p.mkv [2.2GB]'],
  ['x265.5.1 (video+digit)', 'Movie.2024.1080p.x265.5.1.LEAK-GRP.mkv', 'LEAK-check'],
];

// ---------- harness ----------
function makeConfig(filters) {
  return { groups: [{ id: 'g', name: 'Test' }], filters: filters.map(([name, pattern]) => ({ name, pattern, groupId: 'g' })) };
}
function run(name, pattern, texts) {
  const cfg = compileBadgeConfig(makeConfig([[name, pattern]]), 'battery');
  if (!cfg) return { compileError: true, results: [] };
  const out = [];
  for (const t of texts) {
    const label = Array.isArray(t) ? t[0] : t;
    const text = Array.isArray(t) ? t[1] : t;
    // matchBadges memoizes per process — compile fresh per candidate instead:
    const re = cfg.filters[0].re;
    out.push([label, re.test(text)]);
  }
  return { compileError: false, results: out };
}
function report(candName, pattern, pos, neg, wantIdx) {
  const r = run(candName, pattern, [...pos, ...neg]);
  if (r.compileError) { console.log(`\n### ${candName}: COMPILE ERROR`); return; }
  let miss = 0;
  console.log(`\n### ${candName}`);
  for (const [label, hit] of r.results.slice(0, pos.length)) {
    const want = wantIdx ? wantIdx(label) : true;
    const ok = hit === want;
    if (!ok) miss++;
    console.log(`  ${ok ? '✓' : '✗'} [${label}] ${hit ? 'FIRES' : 'no'}${want && !hit ? '  ← MISSING' : ''}${!want && hit ? '  ← UNWANTED' : ''}`);
  }
  for (const [label] of neg) {
    const hit = r.results.find(([l]) => l === label)?.[1];
    if (hit) miss++;
    console.log(`  ${hit ? '✗' : '✓'} [NEG ${label}] ${hit ? 'FIRES ← FALSE-POSITIVE' : 'clean'}`);
  }
}

// ---------- B&W ----------
report('B&W CURRENT GIST', CURRENT_BW, bwPos, bwNeg);
report('B&W OWNER PASTED', PASTED_BW, bwPos, bwNeg);
report('B&W FIXED', FIXED_BW, bwPos, bwNeg);

// ---------- DTS:X ----------
console.log('\n\n================ DTS:X FAMILY ================');
report('DTS:X PLAIN (current gist)', gistPattern('DTS:X'), dtsxPos, dtsxNeg);

console.log('\n---- fixed trio detail ----');
report('DTS:X PLAIN FIXED', fixedPlain, dtsxPos, dtsxNeg, (label) => !/HD/.test(label));
report('DTS:X HD MA FIXED', fixedHDMA, dtsxPos, dtsxNeg, (label) => /HD MA/.test(label));
report('DTS:X HD FIXED', fixedHD, dtsxPos, dtsxNeg, (label) => /HD/.test(label) && !/HD MA/.test(label));

// ---------- DD+DV ----------
console.log('\n\n================ DD+DV PAIR ================');
report('DD++DV (current gist, wants DDP/DD+ class)', CURRENT_DDPP_DV, ddDvPos, ddDvNeg, (label) => /DDP|DD\+/.test(label));
report('DD+DV (current gist, wants plain DD class)', CURRENT_DDDV, ddDvPos, ddDvNeg, (label) => /plain|spaced|dovi/.test(label));
report('DD+DV (FIXED spaced form)', fixedDDDV, ddDvPos, ddDvNeg, (label) => /plain|spaced|dovi/.test(label));

// ---------- channels ----------
console.log('\n\n================ CHANNELS ================');
for (const ch of ['2.0', '5.1', '6.1', '7.1']) {
  report(`CH ${ch} CURRENT`, CURRENT_CH[ch], chPos.filter(([, , w]) => w === ch), chNeg.filter(([, t, w]) => !w || w === ch));
  report(`CH ${ch} FIXED`, FIXED_CH[ch], chPos.filter(([, , w]) => w === ch), chNeg.filter(([l, t, w]) => !w || w === ch || (l === 'DD1.0' && ch === '2.0')));
}
console.log('\n(battery done)');
