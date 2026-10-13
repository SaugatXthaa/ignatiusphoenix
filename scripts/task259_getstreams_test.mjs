#!/usr/bin/env node
// Task 259 — full getStreams E2E for moviesmod
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const m = require_('/home/z/my-project/phoenix-analysis/src/nuvio/moviesmod.cjs');

const t0 = Date.now();
const el = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;

const tmdbId = process.argv[2] || '27548557'; // Dhamaal 4
const type = process.argv[3] || 'movie';
const s = process.argv[4] ? Number(process.argv[4]) : undefined;
const e = process.argv[5] ? Number(process.argv[5]) : undefined;

console.log(el(), 'getStreams', tmdbId, type, s, e, '(call 1 — cold sitemap race)');
let streams = await m.getStreams(tmdbId, type, s, e, { hostUrl: '' });
console.log(el(), 'streams:', streams.length);
if (!streams.length) {
  console.log(el(), 'waiting 25s for the sitemap warm to land, then call 2…');
  await new Promise(r => setTimeout(r, 25000));
  streams = await m.getStreams(tmdbId, type, s, e, { hostUrl: '' });
  console.log(el(), 'streams (call 2):', streams.length);
}
streams.forEach(st => {
  console.log(`  [${String(st.name).replace(/\n/g, ' | ')}] ${String(st.url).slice(0, 95)}`);
});
if (streams.length) {
  const pr = await fetch(streams[0].url, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36', range: 'bytes=0-63' }, signal: AbortSignal.timeout(45000) });
  const buf = Buffer.from(await pr.arrayBuffer());
  console.log(`PROBE ${pr.status} ct=${pr.headers.get('content-type')} magic=${buf.subarray(0, 8).toString('hex')}`);
}
process.exit(0);
