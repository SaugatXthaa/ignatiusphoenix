// Task 661 debug: call the engine's full getStreams exactly as the wrapper does
const m = require('/home/z/my-project/phoenix-analysis/src/nuvio/movies4u.cjs');
(async () => {
  const t0 = Date.now();
  const streams = await m.getStreams('27205', 'movie', null, null, { title: 'Inception' });
  console.log('getStreams ->', streams.length, 'streams in', Date.now() - t0, 'ms');
  for (const s of streams.slice(0, 5)) console.log('  ', s.quality, '|', String(s.url).slice(0, 90));
  process.exit(0);
})().catch((e) => { console.error('ERR', e); process.exit(1); });
