// Task 127 — probe: do our extractors resolve DeVideoSRC's live embed URLs?
// Real Fetcher + ExtractorRegistry stack, server-independent.
import { Fetcher } from '../src/utils/Fetcher.js';
import { createExtractors } from '../src/extractor/index.js';
import { ExtractorRegistry } from '../src/extractor/ExtractorRegistry.js';

const fetcher = new Fetcher(console);
const extractors = createExtractors(fetcher, console);
const registry = new ExtractorRegistry(console, extractors);

const ctx = { hostUrl: 'http://127.0.0.1:7100' };

const CASES = [
  ['doodstream', 'https://doodstream.com/e/w5qss4zfcrym'],
  ['dropload(dr0pstream)', 'https://dr0pstream.com/e/mfwwedc0e3fe'],
  ['mixdrop(mxdrop)', 'https://mxdrop.to/e/9wn16p73heqew0'],
  ['supervideo', 'https://supervideo.cc/e/qairdak6zngu'],
];

for (const [name, href] of CASES) {
  const url = new URL(href);
  const matching = extractors.filter((e) => e.supports(ctx, url, {}));
  if (!matching.length) { console.log(`${name}: NO EXTRACTOR MATCHES`); continue; }
  try {
    const t0 = Date.now();
    const results = await registry.handle(ctx, url, { sourceId: 'devideosrc' });
    const playable = results.filter((r) => r.url && !r.error);
    console.log(`${name}: ${matching.map((m) => m.id).join(',')} → ${playable.length} playable in ${Date.now() - t0}ms`);
    for (const r of playable.slice(0, 2)) console.log(`   → ${r.format} ${String(r.url).slice(0, 90)}`);
    for (const r of results.filter((x) => x.error).slice(0, 1)) console.log(`   ✗ error: ${String(r.error && r.error.message || r.error).slice(0, 90)}`);
  } catch (e) {
    console.log(`${name}: THREW ${e.message}`);
  }
}
process.exit(0);
