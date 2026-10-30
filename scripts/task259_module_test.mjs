#!/usr/bin/env node
// Task 259 — integration test: moviesmod.cjs resolveLinkToDirect through the new ladder
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const m = require_('/home/z/my-project/phoenix-analysis/src/nuvio/moviesmod.cjs');

const t0 = Date.now();
const el = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;

const archive = process.argv[2] || 'https://links.modpro.blog/archives/101939';
const out = await m.resolveLinkToDirect(archive, 'https://moviesmod.ai.in/download-practical-magic-1998-english-480p-720p-1080p/', '');
console.log(el(), 'targets:', out.length);
out.forEach(t => console.log('  ', t.server, String(t.url).slice(0, 110)));

if (out.length) {
  const direct = out[0].url;
  const pr = await fetch(direct, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36', range: 'bytes=0-63' }, signal: AbortSignal.timeout(45000) });
  const buf = Buffer.from(await pr.arrayBuffer());
  console.log(`PROBE ${pr.status} ct=${pr.headers.get('content-type')} magic=${buf.subarray(0, 8).toString('hex')} ${JSON.stringify(buf.subarray(0, 6).toString('latin1'))}`);
  console.log('VERDICT:', (pr.status === 200 || pr.status === 206) && buf.subarray(0, 4).toString('hex') === '1a45dfa3' ? 'PLAYABLE (EBML)' : 'check above');
}
process.exit(0);
