#!/usr/bin/env node
// Task 506 — the owner's screenshot vectors (IMG_5459/5460/5461) + Dune Hybrid,
// run through enrichMeta (§8c/§8a/§8b) + the gist badge engine, per layer.
import { enrichMeta } from '../src/utils/StreamResolver.js';
import * as badgeEngine from '../src/utils/badgeEngine.cjs';
import { Format } from '../src/types.js';
import { createRequire } from 'module';

const vectors = [
  {
    label: 'IMG_5459 Spider-Noir S01 (B.and.W + AMZN + Atmos)',
    meta: { title: 'Spider-Noir S01 (AMZN 2160p SDR H.265) [38.44 GB]',
            releaseName: 'Spider-Noir.S01.2160p.B.and.W.AMZN.WEB-DL.Hindi.DDP5.1-English.DDP5.1.Atmos.H.265-4kHDHub.Com.zip' },
  },
  {
    label: 'IMG_5460 Fall REPACK2 (REPACK2 + TrueHD Atmos 7.1 + Hindi-Tamil-Telugu AMZN)',
    meta: { title: 'Fall (2022) (4KHDHub 2160p) [68.26 GB]',
            releaseName: 'Fall (2022) REPACK2 2160p UHD BluRay REMUX HDR 10bit HEVC [Hindi-Tamil-Telugu AMZN DDP 5.1 + English TrueHD Atmos 7.1] x265 (4kHDHub.com).mkv' },
  },
  {
    label: 'IMG_5461 Fall Unrated (Unrated + DTS-HD MA 5.1)',
    meta: { title: 'Fall (2022) (4KHDHub 1080p) [23.4 GB]',
            releaseName: 'Fall (2022) Unrated 1080p BluRay REMUX AVC [Hindi-Tamil-Telugu AMZN DDP 5.1 + English DTS-HD MA 5.1] x264 (playBD-4kHub).mkv' },
  },
  {
    label: 'Dune Part Two Hybrid (production-measured releaseName)',
    meta: { title: 'Dune: Part Two (2024) (4KHDHub 1080p) [19.33 GB]',
            releaseName: 'Dune - Part Two (2024) 1080p Hybrid BluRay [Hindi DDP 5.1 + English DDP 7.1] x264 (c0kE-LUMiX) 4KHDHub.com.mkv' },
  },
];

// Task 548 re-aim: seed from the verified Task-509 fixture (zero network — the
// hardcoded owner-gist default is gone from the engine by the owner's order).
badgeEngine.loadBadgeConfig(createRequire(import.meta.url)('../scripts/fixtures/owner_badges_gist_task509.json'), 'task506-fixture');
for (const v of vectors) {
  const m = enrichMeta({ url: new URL('https://x.example/f.mkv'), format: Format.mp4, meta: { ...v.meta } }).meta;
  const badges = badgeEngine.matchBadges((v.meta.title + ' ' + v.meta.releaseName).slice(0, 600)) || [];
  console.log('=== ' + v.label + ' ===');
  console.log('  specialTags      :', m.specialTags ?? '(void)');
  console.log('  editions         :', JSON.stringify(m.editions ?? null));
  console.log('  streamingPlatform:', m.streamingPlatform ?? '(void)');
  console.log('  audioCodec/ch    :', m.audioCodec ?? '(void)', '/', m.audioChannels ?? '(void)');
  console.log('  hdr/bitDepth     :', m.hdr ?? '(void)', '/', m.bitDepth ?? '(void)');
  console.log('  proper/repack/unrated/uncensored:', m.proper ?? '-', m.repack ?? '-', m.unrated ?? '-', m.uncensored ?? '-');
  console.log('  badgeList (gist) :', JSON.stringify(badges));
  console.log();
}
