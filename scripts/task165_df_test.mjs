// Task 165: desiflix scraper-level test for Obsession (4K should appear)
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const mod = require_('/home/z/my-project/phoenix-analysis/src/nuvio/desiflix.cjs');

const streams = await mod.getStreams('1339713', 'movie', null, null);
console.log(`scraper streams: ${Array.isArray(streams) ? streams.length : streams}`);
for (const s of (streams || [])) {
  console.log(` - ${s.quality} | ${s.name}`);
  console.log(`   ${String(s.url).slice(0, 100)}`);
}
