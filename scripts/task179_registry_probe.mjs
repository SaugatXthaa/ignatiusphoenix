// Task 179: per-URL registry outcomes for the movix link set (isolate from round budget)
import { ExtractorRegistry } from '../src/extractor/ExtractorRegistry.js';
import { createExtractors } from '../src/extractor/index.js';

const fetcherMod = await import('../src/utils/Fetcher.js').catch(() => null);
const Fetcher = fetcherMod?.Fetcher || fetcherMod?.default;
const fetcher = Fetcher ? new Fetcher(console) : null;

const extractors = createExtractors(fetcher, console);
const registry = new ExtractorRegistry(console, extractors);

const urls = [
  'https://uqload.cx/embed-bat0b9dlv6rx.html',
  'https://waaw.to/f/zwyBd32zpyiK',
  'http://vidmoly.me/embed-wf5mmvf2dxqw.html',
];

for (const u of urls) {
  const t0 = Date.now();
  try {
    const out = await registry.handle({ hostUrl: new URL('http://127.0.0.1:7000') }, new URL(u), {});
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`\n${u}\n  -> ${out.length} card(s) in ${dt}s`);
    for (const c of out) console.log('   ', c.isExternal ? 'EXTERNAL' : 'PLAYABLE', String(c.url || '').slice(0, 95), c.error ? `err=${String(c.error).slice(0, 40)}` : '');
  } catch (e) {
    console.log(`\n${u}\n  -> registry threw in ${((Date.now() - t0) / 1000).toFixed(1)}s: ${e.message}`);
  }
}
process.exit(0);
