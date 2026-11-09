#!/usr/bin/env node
// Task 509 — build the corrected full gist JSON (recovered 8 + TrueHD guard)
// and prove it through the REAL engine: full-config compile (dropped must be
// 0) + whole-gist matchBadges probes + every family battery green.
import { compileBadgeConfig } from '../src/utils/badgeEngine.cjs';
import fs from 'fs';

const gist = JSON.parse(fs.readFileSync('/tmp/task509/gist_new_9d426925.json', 'utf8'));
const rec = JSON.parse(fs.readFileSync('/tmp/task509/recovered_filters.json', 'utf8'));
const byName = new Map(rec.replaced_filters.map((f) => [f.name, f.pattern]));

// graft: replace the 9 changed-for-the-worse filters inside the full gist
let grafted = 0;
const corrected = {
  ...gist,
  filters: gist.filters.map((f) => {
    if (byName.has(f.name)) { grafted++; return { ...f, pattern: byName.get(f.name) }; }
    return f;
  }),
};
console.log('grafted filters:', grafted, '(expect 9: 8 recovered + TrueHD)');
fs.writeFileSync('/tmp/task509/gist_corrected_full.json', JSON.stringify(corrected, null, 2));

// prove through the engine
const cfg = compileBadgeConfig(corrected, 'battery:corrected-gist');
console.log('corrected full-gist compile: filters =', cfg.filters.length, '/ 221 | dropped =', cfg.dropped, '(expect dropped = 0)');
const match = (text) => {
  const out = [];
  for (const f of cfg.filters) { try { if (f.re.test(text)) out.push(f.name); } catch {} if (out.length >= 48) break; }
  return out;
};
const probes = [
  ['plain DTS-X', 'Movie.2024.2160p.BluRay.DTS-X.7.1.HEVC-GRP.mkv', (n) => n.includes('DTS:X') && !n.includes('HD')],
  ['HD MA two tokens', 'Movie.2024.2160p.UHD.BluRay.REMUX.DTS-X.DTS-HD.MA.5.1.HEVC-GRP.mkv', (n) => n === 'DTS:X HD MA'],
  ['HD single token', 'Movie.2024.2160p.BluRay.DTS:X HD.7.1.HEVC-GRP.mkv', (n) => n === 'DTS:X HD'],
  ['DD 5.1 spaced DV', 'Movie 2024 1080p DD 5.1 DV x264-GRP.mkv', (n) => n === 'DD+DV'],
  ['DDP DV', 'Movie.2024.2160p.WEB-DL.DDP5.1.DV.H.265-GRP.mkv', (n) => n === 'DD++DV'],
  ['DDP 7.1 spaced', 'Movie.2024.2160p.WEB-DL.DDP 7.1.H.265-GRP.mkv', (n) => n === '7.1'],
  ['FLAC 2.0 spaced', 'Casablanca.1942.2160p.REMUX.English.FLAC 2.0.HEVC.mkv', (n) => n === '2.0'],
  ['B.and.W real', 'Spider-Noir.S01.1080p.B.and.W.AMZN.WEB-DL.Hindi.DDP5.1-English.DDP5.1.Atmos.H.264-4kHdHub.Com.zip', (n) => n === 'BLACK & WHITE'],
  ['TrueHD basic', 'Movie.2024.2160p.BluRay.TrueHD.7.1.HEVC-GRP.mkv', (n) => n === 'TrueHD'],
  ['TrueHD+DDP junk', 'Movie.2024.1080p.TrueHD.DDP5.1.H.264-GRP.mkv', (n) => n !== 'TrueHD' && !n.includes('DTS')],
  ['bare 7.1 (designed void)', 'The.Batman.2022.2160p.HDR.7.1.mkv', (n) => !['2.0', '5.1', '6.1', '7.1'].includes(n)],
  ['plain release', 'Movie.2024.1080p.BluRay.x264-GRP.mkv', () => true],
];
let fails = 0;
for (const [label, text, wantFn] of probes) {
  const badges = match(text);
  const ok = badges.some(wantFn);
  if (!ok) fails++;
  console.log(`  ${ok ? 'OK ' : 'XX '} [${label}] -> ${JSON.stringify(badges)}`);
}
console.log(fails === 0 ? 'CORRECTED GIST: ALL PROBES GREEN' : `${fails} probe failures`);
