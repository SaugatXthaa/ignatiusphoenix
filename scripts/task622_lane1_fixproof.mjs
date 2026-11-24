// Task 622 — LANE 1 fix-proof: run the PATCHED moviesdrive copy (constant →
// hubcloud.ist + resolveFileUrl on the adopted base) end-to-end for Iron Man
// (tmdb 1726, the mdrive-archive path) and Oppenheimer-class search path.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const mod = require_('./task622_mdv2_patched.cjs');

console.log('── patched getStreams(tmdb 1726 Iron Man, movie) ──');
const t0 = Date.now();
const streams = await Promise.race([
  mod.getStreams('1726', 'movie', undefined, undefined),
  new Promise(r => setTimeout(() => r(null), 75000)),
]);
console.log(`→ ${streams === null ? 'TIMEOUT' : (Array.isArray(streams) ? streams.length : streams) + ' stream(s)'} @${Date.now() - t0}ms`);
(Array.isArray(streams) ? streams : []).slice(0, 4).forEach(s => {
  console.log(`   ${s.name}`);
  console.log(`     url: ${String(s.url).slice(0, 100)}`);
  console.log(`     ref: ${s.behaviorHints?.proxyHeaders?.request?.Referer || '—'}`);
});
process.exit(0);
