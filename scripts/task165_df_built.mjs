// Task 165: buildStreamResults-level test — does the desiflix 2160p card survive?
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const mod = require_('/home/z/my-project/phoenix-analysis/src/nuvio/desiflix.cjs');
const { buildStreamResults } = await import('/home/z/my-project/phoenix-analysis/src/source/nuvioHelpers.js');

const streams = await mod.getStreams('1339713', 'movie', null, null);
console.log(`scraper: ${streams.length} streams, qualities: ${streams.map(s => s.quality).join(',')}`);

const ctx = {
  hostUrl: new URL('http://localhost:7000'),
  id: 'test', ip: '127.0.0.1',
  config: { multi: 'on', en: 'on' },
  addonConfig: undefined,
};
const built = await buildStreamResults({
  streams, title: 'Obsession (2026)',
  sourceId: 'desiflix', sourceLabel: 'DesiFlix',
  countryCodes: [], ctx,
});
console.log(`built: ${built.length} cards`);
for (const r of built) {
  console.log(` - h=${r.meta?.height || '?'} ${r.meta?.title?.slice(0, 80)}`);
  console.log(`   ${r.url.href.slice(0, 100)}`);
}
