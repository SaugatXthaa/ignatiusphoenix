// Task 276 — stellar 4K DASH 403 diagnosis (local engine run + URL family check)
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
const engine = require_(path.join(__dirname, '..', 'src', 'nuvio', 'stellar_engine.cjs'));

const TMDB_ID = process.argv[2] || '1288445';
const MEDIA = process.argv[3] || 'movie';

const bindgen = await engine.ensureEngine();
if (!bindgen) { console.log('ENGINE LOAD FAILED'); process.exit(1); }
console.log('ENGINE LOADED');

const payload = { mediaType: MEDIA, id: TMDB_ID };
let base;
try {
  base = await engine.callEncrypted(bindgen, '/api/r', payload, 25000);
} catch (e) {
  console.log('/api/r FAILED:', e?.message || e);
  process.exit(1);
}
console.log('default source:', base.source, '| format:', base.format, '| quality:', base.quality);
console.log('availableSources:', JSON.stringify(base.availableSources));
console.log('qualities:');
for (const q of (base.qualities || [])) console.log('  -', q.quality, '|', q.format || '', '|', String(q.url).slice(0, 140));
console.log('main url:', String(base.url).slice(0, 160));

// Fan out to 2 extra servers like the source does
const extras = (base.availableSources || []).filter(s => s !== base.source).slice(0, 2);
for (const src of extras) {
  try {
    const r = await engine.callEncrypted(bindgen, '/api/r', { ...payload, source: src }, 20000);
    console.log(`SERVER ${src}: format=${r.format} q=${r.quality} url=${String(r.url).slice(0, 120)}`);
    for (const q of (r.qualities || []).slice(0, 6)) console.log(`   - ${src} ${q.quality} ${String(q.url).slice(0, 120)}`);
  } catch (e) {
    console.log(`SERVER ${src} FAILED:`, e?.message || e);
  }
}
console.log('LASTLINE OK');
