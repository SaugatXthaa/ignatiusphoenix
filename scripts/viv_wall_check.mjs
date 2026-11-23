// Vivarium upstream wall check: /api/n + signed /api/es on Obsession.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const p = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

const t0 = Date.now();
const nonces = await p.fetchNonces();
console.log('nonces:', nonces.length, 'in', Date.now() - t0, 'ms');
if (nonces.length) {
  const cands = await p.readSseCandidates('id=1339713&type=movie', nonces[0], 12000);
  console.log('candidates:', cands.length, 'in', Date.now() - t0, 'ms');
  for (const c of cands.slice(0, 6)) {
    console.log('-', c.provider, c.quality, 'dub=' + c.dub, 'lang=' + c.lang, 'subs=' + c.inlineSubs.length, (c.url || '').slice(0, 80));
  }
}
