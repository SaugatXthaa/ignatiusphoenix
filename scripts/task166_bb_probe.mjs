// Task 166: isolate the Breaking Bad throw in Dexter.handleSeries.
// Reproduces the exact call sequence with full error exposure (this
// codebase's error classes carry empty .message — print name/status/url).
import { Fetcher } from '../src/utils/Fetcher.js';
import { Dexter } from '../src/source/Dexter.js';

const fetcher = new Fetcher(console);
const dexter = new Dexter(fetcher);
const ctx = {
  hostUrl: new URL('https://localhost:7000'),
  id: 'probe',
  ip: '127.0.0.1',
  config: { multi: 'on', en: 'on' },
};

const step = async (name, fn) => {
  const t0 = Date.now();
  try {
    const r = await fn();
    console.log(`OK   ${name} (${Date.now() - t0}ms) →`, typeof r === 'object' ? JSON.stringify(r).slice(0, 200) : r);
    return r;
  } catch (e) {
    console.log(`THREW ${name} (${Date.now() - t0}ms) name=${e?.name} status=${e?.status} url=${e?.url?.href || e?.url} reason=${e?.reason} msg="${e?.message}" stack=${(e?.stack || '').split('\n')[1] || ''}`);
    return null;
  }
};

// 1. episode endpoint (the one that returned 200 to curl)
const detail = await step('apiJson /api/tv/1396/episode/1/1', () => dexter.apiJson(ctx, '/api/tv/1396/episode/1/1'));
const hls = (Array.isArray(detail?.sources) ? detail.sources : []).filter(s => s.kind === 'hls' && !s.sealed);
console.log('hls sources:', hls.length, JSON.stringify(hls).slice(0, 300));

// 2. subs list
await step('subs list tv/1396/1/1', () => dexter.apiJson(ctx, '/api/subs/list/tv/1396/1/1'));

// 3. full handleSeries with everything caught internally except the mystery
const t0 = Date.now();
try {
  const cards = await dexter.handleSeries(ctx, '1396', '1', '1', 'Breaking Bad S01E01', ctx.hostUrl);
  console.log(`handleSeries OK (${Date.now() - t0}ms) → ${cards.length} cards`);
} catch (e) {
  console.log(`handleSeries THREW (${Date.now() - t0}ms) name=${e?.name} status=${e?.status} url=${e?.url?.href || e?.url} reason=${e?.reason}`);
  console.log('stack:', e?.stack?.split('\n').slice(0, 5).join('\n'));
}
process.exit(0);
