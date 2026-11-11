#!/usr/bin/env node
// Task 526 bug-hunt trace — run the REAL enrichMeta on a REAL urlResult
// (from the local server's /debug/source/<src>) and print the meta delta:
// which fields enrichMeta sets, and from which text tokens. Read-only probe.

const SRC = process.argv[2] || 'uhdmovies';
const BASE = process.argv[3] || 'http://127.0.0.1:7331';
const ID = process.argv[4] || 'tt27419466';

const r = await fetch(`${BASE}/debug/source/${SRC}?type=movie&id=${encodeURIComponent(ID)}&wait=14000`, { signal: AbortSignal.timeout(90000) });
if (!r.ok) { console.error('probe failed', r.status); process.exit(1); }
const j = await r.json();
const results = Array.isArray(j?.results) ? j.results : [];
console.log(`source=${SRC} raw results: ${results.length}`);
if (!results.length) process.exit(0);

const { enrichMeta } = await import('../src/utils/StreamResolver.js');

for (let i = 0; i < Math.min(results.length, 4); i++) {
  const raw = results[i];
  const m0 = raw.meta || {};
  const before = {
    sourceType: m0.sourceType, codec: m0.codec, audioCodec: m0.audioCodec,
    audioChannels: m0.audioChannels, hdr: m0.hdr, bitDepth: m0.bitDepth,
    bytes: m0.bytes, height: m0.height, releaseName: m0.releaseName, filename: m0.filename,
  };
  const enriched = enrichMeta(raw);
  const m1 = enriched.meta || {};
  const after = {
    sourceType: m1.sourceType, codec: m1.codec, audioCodec: m1.audioCodec,
    audioChannels: m1.audioChannels, hdr: m1.hdr, bitDepth: m1.bitDepth,
    bytes: m1.bytes, height: m1.height, releaseName: m1.releaseName, filename: m1.filename,
  };
  console.log(`\n=== card ${i} url=${String(raw.url).slice(0, 90)}`);
  console.log('meta.title:', JSON.stringify(m0.title).slice(0, 400));
  console.log('BEFORE:', JSON.stringify(before));
  console.log('AFTER :', JSON.stringify(after));
}
