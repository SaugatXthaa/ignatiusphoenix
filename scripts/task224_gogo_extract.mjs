// Task 224 — test Wishonly + DoodStream extractors on gogo row iframes.
import { Wishonly } from '../src/extractor/Wishonly.js';
import { DoodStream } from '../src/extractor/DoodStream.js';

const HOST = process.env.HOST_URL || 'http://127.0.0.1:7100';
const ctx = { hostUrl: HOST, id: 'task224', ip: '127.0.0.1' };

const TARGETS = [
  { cls: Wishonly, label: 'Streamwish/awish', url: 'https://awish.pro/e/9wpitjtfgr2o' },
  { cls: DoodStream, label: 'Doodstream/dood.wf', url: 'https://dood.wf/e/h768f3oggyqr' },
];

for (const t of TARGETS) {
  console.log(`\n== ${t.label}: ${t.url}`);
  const inst = new t.cls(null, console);
  let ok = false;
  try { ok = inst.supports(ctx, new URL(t.url)); } catch (e) { console.log('  supports threw', e.message); }
  console.log('  supports:', ok);
  if (!ok) continue;
  try {
    const res = await inst.extract(ctx, new URL(t.url), {});
    for (const r of res) {
      console.log(`  → format=${r.format} label=${r.label} err=${r.error ? String(r.error.message || r.error).slice(0, 80) : '-'}`);
      console.log(`    url=${String(r.url).slice(0, 150)}`);
      if (r.meta) console.log(`    meta keys: ${Object.keys(r.meta).join(',')}`);
    }
    if (!res.length) console.log('  → 0 results');
    // playability: fetch first 256 bytes of the final url through our own server route
    if (res[0] && res[0].url && !res[0].error) {
      const u = typeof res[0].url === 'string' ? res[0].url : res[0].url.href;
      const probe = await fetch(u.startsWith('/') ? HOST + u : u, { headers: { Range: 'bytes=0-255' }, signal: AbortSignal.timeout(25000) });
      const body = (await probe.text()).slice(0, 120).replace(/\n/g, ' ');
      console.log(`  playability: ${probe.status} | ct=${probe.headers.get('content-type')} | body=${body}`);
    }
  } catch (e) {
    console.log('  extract threw:', e.message);
  }
}
