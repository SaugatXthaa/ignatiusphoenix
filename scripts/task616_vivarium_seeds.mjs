// Task 616: does the al seed change the dub roster? 3 seeds on Frieren E1.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const v = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

async function dubLeg(nonces, idx, seed) {
  const path = `/api/es?id=209867&type=tv&s=1&e=1&dubs=1&al=${seed}`;
  const n = nonces[idx] || '';
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await fetch(v.BASE_URL + path, {
    headers: { 'User-Agent': v.USER_AGENT, Referer: v.PLAY_REFERER, Accept: '*/*', 'x-ts': ts, 'x-cv': '54d46c90b2dd', 'x-nonce': n, 'x-sig': v.signRequest('GET', path, ts, n) },
    signal: AbortSignal.timeout(30000),
  });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const t0 = Date.now();
  let lastLen = 0;
  while (Date.now() - t0 < 12000) {
    const chunk = await Promise.race([reader.read(), new Promise(r => setTimeout(() => r(null), 3000))]);
    if (!chunk || chunk.done) break;
    buf += dec.decode(chunk.value, { stream: true });
    if (buf.length > 1_500_000) break;
    if (buf.length > 1000 && buf.length === lastLen) break;
    lastLen = buf.length;
  }
  try { await reader.cancel(); } catch {}
  return v.extractCandidates(v.parseServerSentEvents(buf));
}

(async () => {
  const nonces = await v.fetchNonces();
  const seeds = ['hi', 'de', 'ja', 'es'];
  const results = await Promise.all(seeds.map((s, i) => dubLeg(nonces, i + 1, s).then(c => ({ seed: s, cands: c }))));
  for (const { seed, cands } of results) {
    const byLang = {};
    for (const c of cands) { const k = `${c.lang}${c.dub ? '(dub)' : ''}`; byLang[k] = (byLang[k] || 0) + 1; }
    console.log(`seed=${seed}:`, JSON.stringify(byLang), 'providers:', [...new Set(cands.map(c => c.provider))].join(','));
  }
})();
