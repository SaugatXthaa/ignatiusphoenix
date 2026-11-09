#!/usr/bin/env node
// Task 509 — the owner's UPDATED gist (raw 9d426925) measured against the
// Task 508 battery law. The owner adopted the delivered replacements; this
// battery answers ONE question per family: does the adopted pattern actually
// fire on every wild form and stay clean on every negative — through the REAL
// engine compile path (compileBadgeConfig), exactly as production runs it.
//
// Sections:
//   0. fresh fetch vs fetched copy (byte-identity) + compile-drop count
//   1. double-escape corruption scan (decoded pattern containing literal \\)
//   2. B&W battery (22 pos + 9 neg) — adopted verbatim, expect all green
//   3. DTS:X trio partition (7 forms × 3 filters — exactly-one-badge law)
//   4. DD+DV pair + TrueHD/DD++DV simplified pair partition
//   5. Channels ladder (2.0/5.1/6.1/7.1)
//   6. WHOLE-GIST matchBadges on every battery text (cross-family accidents)
//   7. RECOVERED (decoded \\→\) patterns for the corrupted 8 → same battery
import { compileBadgeConfig } from '../src/utils/badgeEngine.cjs';
import fs from 'fs';

const gist = JSON.parse(fs.readFileSync('/tmp/task509/gist_new_9d426925.json', 'utf8'));
const gistPattern = (name) => gist.filters.find((f) => f.name === name)?.pattern;

// ---------- section 0: fresh fetch identity + compile ----------
const freshResp = await fetch('https://gist.githubusercontent.com/SaugatXthaa/969dec572e235ee9d4565163f2f66dfd/raw/Badges-B%26W(New%26Less).json', { signal: AbortSignal.timeout(15000) });
const freshText = await freshResp.text();
console.log('== section 0: fresh unpinned fetch vs fetched copy ==');
console.log('  fresh fetch OK, bytes:', freshText.length, '| byte-identical to /tmp copy:', freshText === fs.readFileSync('/tmp/task509/gist_new_9d426925.json', 'utf8'));
const fullCfg = compileBadgeConfig(gist, 'battery:updated-gist');
console.log('  engine compile of FULL updated gist: filters =', fullCfg.filters.length, '/ 221 | dropped =', fullCfg.dropped);

// ---------- section 1: corruption scan ----------
console.log('\n== section 1: double-escape scan (literal \\\\ inside decoded pattern) ==');
const corrupted = gist.filters.filter((f) => f.pattern.includes('\\\\')).map((f) => f.name);
console.log('  corrupted (' + corrupted.length + '):', corrupted.join(', '));

// ---------- harness (Task 508 law: compile the candidate alone, re.test) ----------
function run(name, pattern, texts) {
  const cfg = compileBadgeConfig({ groups: [{ id: 'g', name: 'T' }], filters: [{ name, pattern, groupId: 'g' }] }, 'battery');
  if (!cfg) return { compileError: true, results: [] };
  const re = cfg.filters[0].re;
  return { compileError: false, results: texts.map(([label, text]) => [label, re.test(text)]) };
}
function report(title, pattern, pos, neg, wantIdx) {
  const r = run('X', pattern, [...pos, ...neg]);
  if (r.compileError) { console.log(`\n### ${title}: COMPILE ERROR`); return { miss: Infinity }; }
  let miss = 0;
  const lines = [];
  r.results.slice(0, pos.length).forEach(([label, hit]) => {
    const want = wantIdx ? wantIdx(label) : true;
    const ok = hit === want;
    if (!ok) miss++;
    lines.push(`  ${ok ? 'OK ' : 'XX '} [${label}] ${hit ? 'FIRES' : 'no'}${want && !hit ? '  <- MISSING' : ''}${!want && hit ? '  <- UNWANTED' : ''}`);
  });
  for (const [label] of neg) {
    const hit = r.results.find(([l]) => l === label)?.[1];
    if (hit) miss++;
    lines.push(`  ${hit ? 'XX ' : 'OK '} [NEG ${label}] ${hit ? 'FIRES <- FALSE-POSITIVE' : 'clean'}`);
  }
  console.log(`\n### ${title}  (${miss === 0 ? 'ALL GREEN' : miss + ' FAILURES'})`);
  console.log(lines.join('\n'));
  return { miss };
}

// ---------- batteries (Task 508 vectors, verbatim) ----------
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
const dtsxForms = [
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
  ['plain hdtv x264', 'Movie.2024.720p.x264.HDTV-GRP.mkv'],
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
const trueHdPos = [
  ['TrueHD basic', 'Movie.2024.2160p.BluRay.TrueHD.7.1.HEVC-GRP.mkv'],
  ['True HD spaced', 'Movie.2024.2160p.BluRay.True HD 7.1-GRP.mkv'],
  ['True-HD hyphen', 'Movie.2024.2160p.BluRay.True-HD.7.1-GRP.mkv'],
  ['truehd lowercase', 'movie.2024.2160p.bluray.truehd.7.1.mkv'],
];
const trueHdNeg = [
  ['TrueHD+Atmos', 'Movie.2024.2160p.BluRay.TrueHD.Atmos.7.1.HEVC-GRP.mkv'],
  ['TrueHD+DV', 'Movie.2024.2160p.WEB-DL.TrueHD.5.1.DV.HEVC-GRP.mkv'],
  ['TrueHD+DDP mixed junk', 'Movie.2024.1080p.TrueHD.DDP5.1.H.264-GRP.mkv'],
  ['DDP only', 'Movie.2024.2160p.WEB-DL.DDP5.1.H.265-GRP.mkv'],
  ['plain release', 'Movie.2024.1080p.BluRay.x264-GRP.mkv'],
];
const ddppPos = [
  ['DDP DV', 'Movie.2024.2160p.WEB-DL.DDP5.1.DV.H.265-GRP.mkv'],
  ['DDP5.1 DV', 'Movie.2024.2160p.WEB-DL.DDP5.1.DV.H.265-GRP.mkv'],
  ['DD+ DV', 'Movie.2024.2160p.WEB-DL.DD+.DV.H.265-GRP.mkv'],
  ['EAC3 DV', 'Movie.2024.2160p.WEB-DL.EAC3.5.1.DV.HEVC-GRP.mkv'],
  ['E-AC-3 DV', 'Movie.2024.2160p.WEB-DL.E-AC-3.DV.HEVC-GRP.mkv'],
  ['DDP DV spaced', 'Movie 2024 2160p WEB-DL DDP 5.1 DV HEVC-GRP.mkv'],
];
const ddppNeg = [
  ['DDP no DV', 'Movie.2024.2160p.WEB-DL.DDP5.1.H.265-GRP.mkv'],
  ['DD+ Atmos DV', 'Movie.2024.2160p.WEB-DL.DD+.Atmos.DV.HEVC-GRP.mkv'],
  ['plain DV only', 'Movie.2024.2160p.WEB-DL.DV.HEVC-GRP.mkv'],
  ['TrueHD DV', 'Movie.2024.2160p.WEB-DL.TrueHD.5.1.DV.HEVC-GRP.mkv'],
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

// ---------- section 2: B&W ----------
console.log('\n================ section 2: B&W (updated gist) ================');
report('B&W UPDATED GIST', gistPattern('BLACK & WHITE'), bwPos, bwNeg);

// ---------- section 3: DTS:X trio ----------
console.log('\n================ section 3: DTS:X trio partition ================');
const trio = ['DTS:X', 'DTS:X HD MA', 'DTS:X HD'];
let trioFails = 0;
for (const [label, text] of [...dtsxForms, ...dtsxNeg]) {
  const hits = trio.filter((n) => run(n, gistPattern(n), [[label, text]]).results[0][1]);
  const want = dtsxNeg.some(([l, t]) => l === label) ? [] : [/HD MA/.test(label) ? 'DTS:X HD MA' : /HD/.test(label) ? 'DTS:X HD' : 'DTS:X'];
  const ok = JSON.stringify(hits) === JSON.stringify(want);
  if (!ok) trioFails++;
  console.log(`  ${ok ? 'OK ' : 'XX '} [${label}] got [${hits.join(', ') || '-'}]${ok ? '' : `  want [${want.join(', ') || '-'}]`}`);
}
console.log(`  trio partition: ${trioFails === 0 ? 'ALL GREEN' : trioFails + ' FAILURES'}`);

// ---------- section 4: DD+DV / TrueHD / DD++DV ----------
console.log('\n================ section 4: DD+DV / TrueHD / DD++DV ================');
report('DD+DV UPDATED', gistPattern('DD+DV'), ddDvPos, ddDvNeg, (label) => /plain|spaced|dovi/.test(label));
report('DD++DV UPDATED (simplified)', gistPattern('DD++DV'), ddppPos, ddppNeg);
report('TrueHD UPDATED (simplified)', gistPattern('TrueHD'), trueHdPos, trueHdNeg);
// cross-partition: which audio badges fire on mixed junk
console.log('\n-- cross-partition probes (which of TrueHD/DD++DV/DD+DV fire) --');
for (const [label, text] of [
  ['TrueHD+DDP junk', 'Movie.2024.1080p.TrueHD.DDP5.1.H.264-GRP.mkv'],
  ['TrueHD Atmos', 'Movie.2024.2160p.BluRay.TrueHD.Atmos.7.1.HEVC-GRP.mkv'],
  ['DDP DV', 'Movie.2024.2160p.WEB-DL.DDP5.1.DV.H.265-GRP.mkv'],
  ['DD 5.1 spaced DV', 'Movie 2024 1080p DD 5.1 DV x264-GRP.mkv'],
]) {
  const probes = ['TrueHD', 'DD++DV', 'DD+DV'];
  const hits = probes.filter((n) => {
    const r = run(n, gistPattern(n), [[label, text]]);
    return r.compileError ? false : r.results[0]?.[1];
  });
  console.log(`  [${label}] -> ${hits.join(', ') || '(none)'}`);
}

// ---------- section 5: channels ----------
console.log('\n================ section 5: channels ================');
let chFails = 0;
for (const ch of ['2.0', '5.1', '6.1', '7.1']) {
  const pos = chPos.filter(([, , w]) => w === ch).map(([l, t]) => [l, t]);
  const neg = chNeg.filter(([, , w]) => !w || w === ch).map(([l, t]) => [l, t]);
  const r = report(`CH ${ch} UPDATED`, gistPattern(ch), pos, neg);
  if (r.miss) chFails += r.miss;
}
console.log(`  channels total failures: ${chFails}`);

// ---------- section 6: whole-gist matchBadges ----------
console.log('\n================ section 6: whole-gist matchBadges (cross-family) ================');
const engineCfg = fullCfg;
function engineMatch(text) {
  const out = [];
  for (const f of engineCfg.filters) { try { if (f.re.test(text)) out.push(f.name); } catch {} if (out.length >= 48) break; }
  return out;
}
// TrueHD guard-restoration candidate: the owner's simplified TrueHD dropped
// the DDP/DD+/EAC3/Dolby-Digital-Plus negative guard (old gist had it), so
// 'TrueHD.DDP5.1' mixed junk false-positives. Same simplified style, guard
// restored.
const FIXED_TRUEHD = `(?i)(?=.*(?:2160[pi]|1080[pi]|720[pi]|\\b4k\\b|\\buhd\\b|bluray|blu-ray|web[-_. ]?dl|webdl|webrip|remux|(?:^|[._-])web(?:[._-]|$)|\\.mkv|\\.mp4))(?=.*\\btrue[\\s._-]?hd\\b)(?!.*\\batmos\\b)(?!.*\\b(?:dv|dovi|dolby[\\s._-]?vision)\\b)(?!.*\\b(?:ddp(?:\\d|\\b)|dd\\+|e-?ac-?3|digital[\\s._-]?\\+|dolby[\\s._-]?digital[\\s._-]?plus)\\b)`;
for (const [label, text] of [
  ['plain DTS-X', 'Movie.2024.2160p.BluRay.DTS-X.7.1.HEVC-GRP.mkv'],
  ['HD MA two tokens', 'Movie.2024.2160p.UHD.BluRay.REMUX.DTS-X.DTS-HD.MA.5.1.HEVC-GRP.mkv'],
  ['DD 5.1 spaced DV', 'Movie 2024 1080p DD 5.1 DV x264-GRP.mkv'],
  ['DDP5.1', 'Movie.2024.1080p.NF.WEB-DL.DDP5.1.Atmos.H.264-GRP.mkv'],
  ['B.and.W real', 'Spider-Noir.S01.1080p.B.and.W.AMZN.WEB-DL.Hindi.DDP5.1-English.DDP5.1.Atmos.H.264-4kHdHub.Com.zip'],
  ['TrueHD basic', 'Movie.2024.2160p.BluRay.TrueHD.7.1.HEVC-GRP.mkv'],
  ['plain release', 'Movie.2024.1080p.BluRay.x264-GRP.mkv'],
]) {
  console.log(`  [${label}] ${JSON.stringify(engineMatch(text))}`);
}

// ---------- section 7: RECOVERED (decoded) corrupted patterns ----------
console.log('\n================ section 7: recovered (decoded \\\\ -> \\) patterns ================');
const recovered = {};
for (const n of corrupted) recovered[n] = gistPattern(n).replaceAll('\\\\', '\\');
report('B&W sanity (unchanged)', gistPattern('BLACK & WHITE'), bwPos.slice(0, 3), bwNeg.slice(0, 3));
report('DTS:X RECOVERED', recovered['DTS:X'], dtsxForms, dtsxNeg, (label) => !/HD/.test(label));
report('DTS:X HD MA RECOVERED', recovered['DTS:X HD MA'], dtsxForms, dtsxNeg, (label) => /HD MA/.test(label));
report('DTS:X HD RECOVERED', recovered['DTS:X HD'], dtsxForms, dtsxNeg, (label) => /HD/.test(label) && !/HD MA/.test(label));
report('DD+DV RECOVERED', recovered['DD+DV'], ddDvPos, ddDvNeg, (label) => /plain|spaced|dovi/.test(label));
for (const ch of ['2.0', '5.1', '6.1', '7.1']) {
  const pos = chPos.filter(([, , w]) => w === ch).map(([l, t]) => [l, t]);
  const neg = chNeg.filter(([, , w]) => !w || w === ch).map(([l, t]) => [l, t]);
  report(`CH ${ch} RECOVERED`, recovered[ch], pos, neg);
}
// recovered trio exclusivity
let recTrioFails = 0;
console.log('\n-- recovered trio exclusivity --');
for (const [label, text] of [...dtsxForms, ...dtsxNeg]) {
  const hits = trio.filter((n) => run(n, recovered[n], [[label, text]]).results[0][1]);
  const want = dtsxNeg.some(([l, t]) => l === label) ? [] : [/HD MA/.test(label) ? 'DTS:X HD MA' : /HD/.test(label) ? 'DTS:X HD' : 'DTS:X'];
  const ok = JSON.stringify(hits) === JSON.stringify(want);
  if (!ok) recTrioFails++;
  console.log(`  ${ok ? 'OK ' : 'XX '} [${label}] got [${hits.join(', ') || '-'}]${ok ? '' : `  want [${want.join(', ') || '-'}]`}`);
}
console.log(`  recovered trio: ${recTrioFails === 0 ? 'ALL GREEN' : recTrioFails + ' FAILURES'}`);

// recovered channels: does 5.1 stay silent on 7.1-only names (ladder law)?
console.log('\n-- recovered channel ladder probes --');
for (const [label, text] of [
  ['7.1 tight', 'Movie.2024.2160p.WEB-DL.DDP7.1.H.265-GRP.mkv'],
  ['5.1 tight', 'Movie.2024.1080p.NF.WEB-DL.DDP5.1.Atmos.H.264-GRP.mkv'],
  ['6.1', 'Movie.1998.1080p.BluRay.DTS-ES 6.1.AVC-GRP.mkv'],
  ['2.0', 'Casablanca.1942.2160p.REMUX.English.FLAC 2.0.HEVC.mkv'],
  ['bare 7.1', 'The.Batman.2022.2160p.HDR.7.1.mkv'],
]) {
  const hits = ['2.0', '5.1', '6.1', '7.1'].filter((n) => run(n, recovered[n], [[label, text]]).results[0][1]);
  console.log(`  [${label}] -> channels ${hits.join(', ') || '(none)'}`);
}

// TrueHD guard-restored candidate
report('TrueHD GUARD-RESTORED (candidate)', FIXED_TRUEHD, trueHdPos, trueHdNeg);

// ---------- dump recovered JSON for the owner ----------
fs.writeFileSync('/tmp/task509/recovered_filters.json', JSON.stringify({
  note: 'Task 509 — corrected replacement filters for the owner\'s updated badge gist. The 8 filters below were pasted double-escaped (literal \\\\ where a single \\ was intended); the recovered pattern is the byte-exact decode. TrueHD is the owner\'s simplified law with the DDP/DD+/EAC3/Dolby-Digital-Plus negative guard restored (its removal made TrueHD.DDP5.1 mixed junk false-positive).',
  replaced_filters: [
    ...corrupted.map((n) => ({ name: n, pattern: recovered[n] })),
    { name: 'TrueHD', pattern: FIXED_TRUEHD },
  ],
}, null, 2));
console.log('\n(recovered filters dumped to /tmp/task509/recovered_filters.json)');
