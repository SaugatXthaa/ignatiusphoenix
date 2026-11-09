#!/usr/bin/env node
// Task 506 — §8a audio-channel + codec canary sweep (owner: "7.1, 6.1, 5.1,
// 2.0, 1.0 and other audios codex"). Each canary is a realistic release text;
// enrichMeta must fill audioChannels/audioCodec.
import { enrichMeta } from '../src/utils/StreamResolver.js';
import { Format } from '../src/types.js';

const canaries = [
  ['7.1 ch explicit',   'Show.2024.1080p.WEB-DL.DDP.7.1.H.264-GRP'],
  ['DDP 7.1',           'Movie.2024.2160p.NF.WEB-DL.DDP5.1.Atmos.H.265-GRP'],   // primary
  ['DDP 7.1 alone',     'Movie.2024.1080p.WEB-DL.DDP 7.1.x264-GRP'],
  ['TrueHD Atmos 7.1',  'Movie.2024.2160p.BluRay.TrueHD.Atmos.7.1.HEVC-GRP'],
  ['DTS-HD MA 5.1',     'Movie.2024.1080p.BluRay.DTS-HD.MA.5.1.AVC-GRP'],
  ['DTS-HD MA 7.1',     'Movie.2024.2160p.BluRay.DTS-HD.MA.7.1.HEVC-GRP'],
  ['DTS-ES 6.1',        'Movie.1998.1080p.BluRay.DTS-ES.6.1.AVC-GRP'],
  ['DTS 6.1',           'Movie.2005.1080p.BluRay.DTS.6.1.x264-GRP'],
  ['FLAC 2.0',          'Casablanca.1942.2160p.UHD.BluRay.REMUX.HDR.English.FLAC.2.0.HEVC-EPSiLON'],
  ['FLAC.1.0',          'Casablanca.1942.1080p.BluRay.REMUX.AVC.English.FLAC.1.0-EPSiLON'],
  ['DD 1.0',            'Casablanca.1942.1080p.BluRay.English.DD1.0.x264-playHD'],
  ['DD 2.0',            'Movie.2020.1080p.WEB-DL.DD 2.0.H.264-GRP'],
  ['AAC 5.1',           'Movie.2023.1080p.WEB-DL.AAC.5.1.H.264-GRP'],
  ['AAC5.1 dot',        'Movie.2023.1080p.WEB-DL.AAC5.1.H.264-GRP'],
  ['EAC3 7.1',          'Movie.2024.2160p.WEB-DL.EAC3.7.1.H.265-GRP'],
  ['E-AC-3 5.1',        'Movie.2024.1080p.WEB-DL.E-AC-3.5.1.H.264-GRP'],
  ['Opus 5.1',          'Show.2024.1080p.WEB-DL.Opus.5.1.H.264-GRP'],
  ['PCM 5.1',           'Movie.2010.1080p.BluRay.PCM.5.1.AVC-GRP'],
  ['AC3 5.1',           'Movie.2009.720p.BluRay.AC3.5.1.x264-GRP'],
  ['Atmos bare',        'Movie.2024.2160p.WEB-DL.TrueHD.Atmos.7.1.HEVC-GRP'],
  ['DDP5.1 dot form',   'Movie.2024.1080p.NF.WEB-DL.DDP5.1.H.264-GRP'],
  ['DD+ 5.1',           'Movie.2024.1080p.WEB-DL.DD+ 5.1.H.264-GRP'],
];

let miss = 0;
for (const [label, rel] of canaries) {
  const m = enrichMeta({ url: new URL('https://x.example/f.mkv'), format: Format.mp4,
    meta: { title: 'Title (2024)', releaseName: rel } }).meta;
  const ch = m.audioChannels ?? '(void)';
  const codec = m.audioCodec ?? '(void)';
  const ok = ch !== '(void)';
  if (!ok) miss++;
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(18)} → ch=${ch.padEnd(7)} codec=${codec}`);
}
console.log(`\nmisses: ${miss}/${canaries.length}`);
