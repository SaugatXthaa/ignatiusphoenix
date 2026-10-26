// Task 360 — mfile chain debug via getStreams (the only export)
const path = require('path');
const mod = require(path.join(process.cwd(), 'src/nuvio/bollyflix.cjs'));

(async () => {
  const streams = await mod.getStreams('27205', 'movie', null, null, {});
  console.log('engine streams:', streams.length);
  for (const s of (streams || []).slice(0, 5)) console.log('  →', (s.quality || ''), '|', (s.url || '').slice(0, 90));
  process.exit(0);
})().catch(e => { console.error('ERR:', e.message); process.exit(1); });
