#!/usr/bin/env node
// Task 210 — direct standalone test of katdrama.cjs + animecube.cjs
// (bypasses the addon server; shows raw return + timing + any throw)
const path = require('path');
const R = (p) => require(path.join('/home/z/my-project/phoenix-analysis', p));

async function test(name, modPath, tmdbId, type, season, episode) {
  console.log(`\n===== ${name} (${type} ${tmdbId}) =====`);
  const t0 = Date.now();
  try {
    const mod = R(modPath);
    const streams = await Promise.race([
      mod.getStreams(String(tmdbId), type, season, episode),
      new Promise((r) => setTimeout(() => r('TIMEOUT'), 40000)),
    ]);
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    if (streams === 'TIMEOUT') { console.log(`TIMEOUT @${dt}s`); return; }
    console.log(`returned ${Array.isArray(streams) ? streams.length : typeof streams} item(s) @${dt}s`);
    for (const s of (streams || []).slice(0, 6)) {
      console.log(`  q=${s.quality} hub=${s._hubPage} url=${String(s.url).slice(0, 110)}`);
    }
  } catch (e) {
    console.log(`THREW @${((Date.now() - t0) / 1000).toFixed(1)}s: ${e.message}`);
    console.log(e.stack?.split('\n').slice(1, 4).join('\n'));
  }
}

(async () => {
  const which = process.argv[2] || 'both';
  if (which === 'katdrama' || which === 'both') {
    await test('katdrama movie', 'src/nuvio/katdrama.cjs', 27205, 'movie', null, null);
    await test('katdrama tv', 'src/nuvio/katdrama.cjs', 71446, 'tv', 1, 1);
  }
  if (which === 'animecube' || which === 'both') {
    await test('animecube anime', 'src/nuvio/animecube.cjs', 22248376, 'tv', 1, 1);
  }
})();
