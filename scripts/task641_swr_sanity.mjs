// Task 641 — SWR staleOnly admission unit sanity (run locally, not shipped).
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { createStreamSwr } = require('/home/z/my-project/phoenix-analysis/src/utils/streamSwr.cjs');

const swr = createStreamSwr();
const k = swr.keyFor(['a', 'b']);

// 1. no-store WITHOUT staleOnly → refused (Task-69/166 law intact)
let r = swr.store(k, { streams: [{ url: 'x' }], ccHeader: 'no-store', maxAgeSec: 30 });
console.log('store no-store (no staleOnly):', r === false ? 'REJECTED ✓' : 'ACCEPTED ✗');

// 2. no-store WITH staleOnly + cards → stored
r = swr.store(k, { streams: [{ url: 'x' }, { url: 'y' }], ccHeader: 'no-store', maxAgeSec: 30, staleOnly: true });
console.log('store no-store (staleOnly):', r === true ? 'STORED ✓' : 'REJECTED ✗');

// 3. lookup: kind always 'stale' even at age 0
let hit = swr.lookup(k);
console.log('lookup kind:', hit && hit.kind === 'stale' ? 'stale ✓' : `WRONG(${hit && hit.kind}) ✗`);
console.log('serve header:', hit && hit.ccHeader === 'no-store' ? 'no-store ✓' : 'WRONG ✗');

// 4. noteServe: schedules revalidation even at age 0 (never the fresh-return)
let revalidated = false;
swr.noteServe(k, async () => { revalidated = true; });
await new Promise((res) => setTimeout(res, 30));
console.log('noteServe revalidated at age 0:', revalidated ? 'SCHEDULED ✓' : 'SKIPPED ✗');

// 5. converged public round still stores fresh (byte-identical old path)
const k2 = swr.keyFor(['c']);
r = swr.store(k2, { streams: [{ url: 'z' }], ccHeader: 'public, max-age=45', maxAgeSec: 45 });
hit = swr.lookup(k2);
console.log('converged store+fresh kind:', r === true && hit.kind === 'fresh' ? 'fresh ✓' : 'WRONG ✗');

// 6. empty + staleOnly → still refused
r = swr.store(swr.keyFor(['d']), { streams: [], ccHeader: 'no-store', maxAgeSec: 30, staleOnly: true });
console.log('empty staleOnly:', r === false ? 'REJECTED ✓' : 'ACCEPTED ✗');

// 7. converged revalidation REPLACES staleOnly entry with fresh public
swr.noteServe(k, async () => {
  swr.store(k, { streams: [{ url: 'x2' }], ccHeader: 'public, max-age=45', maxAgeSec: 45 });
});
await new Promise((res) => setTimeout(res, 30));
hit = swr.lookup(k);
console.log('after converged revalidation kind:', hit && hit.kind === 'fresh' ? 'fresh ✓ (entry converged)' : `WRONG(${hit && hit.kind}) ✗`);

const st = swr.stats();
console.log('stats: stores=' + st.stores, 'skippedNoStore=' + st.skippedNoStore, 'skippedEmpty=' + st.skippedEmpty, 'refreshes=' + st.refreshes);
