// Task 622 — LANE 1 antarctica SERVE probe: boot the vendor seed into the
// in-process index tier (exactly what prod does at boot, mem tier here since
// Turso is local-off), then run the REAL Antarctica Source class for
//   • movie Oppenheimer (2023)  tt15398776   → expect the sweep's silent 0
//   • series HOTD S03E01        tt11198330:3:1 → expect 4K cards (supply exists)
// Proves the lane code chain works and the Oppenheimer zero is supply-side.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
process.env.USERSTORE_DISABLE = '1'; // keep Turso off — mem tier only

const { Fetcher } = require_('../src/utils/Fetcher.js');
const logger = { debug: () => {}, info: () => {}, warn: (...a) => console.log('[w]', ...a), error: (...a) => console.log('[e]', ...a) };
const fetcher = new Fetcher(logger);

const antarcticaIndex = require_('../src/utils/antarcticaIndex.cjs');
console.log('boot seed (seedFromVendorDb)…');
const seeded = await antarcticaIndex.seedFromVendorDb();
console.log('seedFromVendorDb staged rows:', seeded);
console.log('index stats:', JSON.stringify(antarcticaIndex.stats()));

const { Antarctica } = require_('../src/source/Antarctica.js');
const { ImdbId } = require_('../src/utils/index.js');
const src = new Antarctica(fetcher);

const PROBES = [
  { label: 'movie Oppenheimer (2023)', type: 'movie', id: ImdbId.fromString('tt15398776') },
  { label: 'series HOTD S03E01 (4K seed)', type: 'series', id: ImdbId.fromString('tt11198330:3:1') },
];
for (const p of PROBES) {
  const ctx = { hostUrl: new URL('http://127.0.0.1:7000/'), id: '', ip: '127.0.0.1', config: { multi: 'on', en: 'on' }, addonConfig: {} };
  const t0 = Date.now();
  try {
    const res = await Promise.race([
      src.handleInternal(ctx, p.type, p.id),
      new Promise(r => setTimeout(() => r({ __timeout: true }), 50000)),
    ]);
    if (res?.__timeout) { console.log(`\n[${p.label}] TIMEOUT`); continue; }
    console.log(`\n[${p.label}] → ${res.length} card(s) @${Date.now() - t0}ms`);
    res.slice(0, 3).forEach(c => console.log('   card:', String(c?.meta?.title || '').slice(0, 110), '| h:', c?.meta?.height, '|', String(c?.url?.href || '').slice(0, 70)));
  } catch (e) {
    console.log(`\n[${p.label}] THREW:`, String(e?.message || e).slice(0, 200));
  }
}
process.exit(0);
