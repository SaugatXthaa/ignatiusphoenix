// Direct engine test: what do moviesmod streams look like before buildStreamResults?
const path = require('path');
const mod = require(path.join(process.cwd(), 'src/nuvio/moviesmod.cjs'));
(async () => {
  const streams = await mod.getStreams('27205', 'movie', null, null, { hostUrl: 'http://127.0.0.1:7161' });
  console.log('engine streams:', streams.length);
  for (const s of streams.slice(0, 5)) {
    console.log(JSON.stringify({ url: (s.url || '').slice(0, 100), quality: s.quality, keys: Object.keys(s), name: s.name }, null, 1).slice(0, 400));
  }
  process.exit(0);
})().catch(e => { console.error('ERR:', e.message); process.exit(1); });
