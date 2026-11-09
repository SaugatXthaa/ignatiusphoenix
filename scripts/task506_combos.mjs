#!/usr/bin/env node
// Task 506 — the 6 combo filters the probe generator cannot instantiate
// (their patterns demand TWO different tokens at different positions).
// Crafted release texts through the REAL engine + the REAL native face.
import { enrichMeta } from '../src/utils/StreamResolver.js';
import * as badgeEngine from '../src/utils/badgeEngine.cjs';
import { buildNativeTitle } from '../src/utils/nativeCardBuilders.js';
import { Format } from '../src/types.js';

await badgeEngine.ensureBadgeConfig();
const combos = [
  ['Atmos+DV', 'Movie.2024.2160p.UHD.BluRay.DV.HDR10.Atmos.TrueHD.7.1.HEVC-GRP.mkv Sample Text'],
  ['TrueHD+DV', 'Movie.2024.2160p.UHD.BluRay.DV.HDR10.TrueHD.7.1.HEVC-GRP.mkv Sample Text'],
  ['DD++DV', 'Movie.2024.2160p.NF.WEB-DL.DV.HDR10.DDP5.1.Atmos.H.265-GRP.mkv Sample Text'],
  ['DD+DV', 'Movie.2024.2160p.NF.WEB-DL.DV.HDR10.DDP5.1.H.265-GRP.mkv Sample Text'],
  ['DTS:X HD MA', 'Movie.2024.2160p.UHD.BluRay.DTS.X.DTS-HD.MA.7.1.HEVC-GRP.mkv Sample Text'],
  ['DTS:X HD', 'Movie.2024.2160p.UHD.BluRay.DTS.X.7.1.HEVC-GRP.mkv Sample Text'],
];
let hit = 0;
for (const [name, rel] of combos) {
  const meta = enrichMeta({
    url: new URL('https://x.example/f.mkv'),
    format: Format.mp4,
    meta: { title: 'Combo (2024)', releaseName: rel, filename: rel },
  }).meta;
  const badges = meta.badgeList ?? [];
  const ok = badges.includes(name);
  if (ok) hit++;
  const face = buildNativeTitle({ meta, label: 'Src', format: Format.mp4, url: 'https://x.example/f.mkv' }) || '';
  const pin = (face.split('\n').find((l) => l.startsWith('📌')) ?? '').slice(0, 130);
  console.log(`${ok ? '✓' : '✗'} ${name.padEnd(12)} engine=${ok} codec=${meta.audioCodec ?? '-'} ch=${meta.audioChannels ?? '-'} hdr=${meta.hdr ?? '-'}`);
  console.log(`    📌 ${pin}`);
}
console.log(`\ncombo hits: ${hit}/6`);
