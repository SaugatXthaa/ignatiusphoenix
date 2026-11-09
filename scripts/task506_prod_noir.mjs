#!/usr/bin/env node
// Task 506 — production end-to-end proof: the REAL Spider-Noir B.and.W
// releaseName (measured live on 4khdhub.one/spider-noir-series-6973) goes
// through the REAL enrichMeta, then the enriched meta is rendered by the
// DEPLOYED nativeCardBuilders via the live /api/formatter-preview endpoint.
import { enrichMeta } from '../src/utils/StreamResolver.js';
import { Format } from '../src/types.js';

const releases = [
  ['Spider-Noir 1080p B.and.W', 'Spider-Noir.S01.1080p.B.and.W.AMZN.WEB-DL.Hindi.DDP5.1-English.DDP5.1.Atmos.H.264-4kHdHub.Com.zip'],
  ['Spider-Noir 1080p plain (same release sans B.and.W)', 'Spider-Noir.S01.1080p.AMZN.WEB-DL.Hindi.DDP5.1-English.DDP5.1.Atmos.H.265-4kHdHub.Com.zip'],
];

const samples = releases.map(([label, rel]) => {
  const meta = enrichMeta({
    url: new URL('https://x.example/f.zip'),
    format: Format.mp4,
    meta: { title: 'Spider-Noir S01 (4KHDHub 1080p)', releaseName: rel, filename: rel },
  }).meta;
  return { label, meta, stream: { name: '🐦‍🔥 4KHDHub · HubCloud · PhoeniX', title: label }, url: 'https://card.example/stream' };
});

const res = await fetch('https://ignatiusphoenix-7u20.onrender.com/api/formatter-preview', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: '', description: '', samples }),
});
const j = await res.json();
for (const s of j.samples ?? []) {
  console.log('=== ' + s.label + ' ===');
  console.log(String(s.description ?? '').split('\n').map((l) => '  ' + l).join('\n'));
  console.log('  B&W in deployed face:', /B&W/.test(s.description ?? ''));
}
