// Task 616: vivarium dub roster + meta/expect event shapes (live).
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const v = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

(async () => {
  const nonces = await v.fetchNonces();
  console.log('nonces:', nonces.length);
  // Use the adapter's own incremental reader (quiet-cut + deadline) on the
  // DUB leg, then capture the RAW events by re-reading through it — the
  // reader returns candidates; for event-kind shapes do one raw fetch with
  // a longer window and a manual quiet-cut.
  const path = '/api/es?id=209867&type=tv&s=1&e=1&dubs=1&al=hi';
  const n1 = nonces[1] || nonces[0] || '';
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await fetch(v.BASE_URL + path, {
    headers: (() => {
      const h = { 'User-Agent': v.USER_AGENT, Referer: v.PLAY_REFERER, Accept: '*/*' };
      h['x-ts'] = ts; h['x-cv'] = '54d46c90b2dd'; h['x-nonce'] = n1;
      h['x-sig'] = v.signRequest('GET', path, ts, n1);
      return h;
    })(),
    signal: AbortSignal.timeout(30000),
  });
  console.log('dub leg status:', res.status);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const t0 = Date.now();
  let lastLen = 0;
  while (Date.now() - t0 < 14000) {
    const chunk = await Promise.race([reader.read(), new Promise(r => setTimeout(() => r(null), 3000))]);
    if (!chunk || chunk.done) break;
    buf += dec.decode(chunk.value, { stream: true });
    if (buf.length > 1_500_000) break;
    if (buf.length > 1000 && buf.length === lastLen) break; // quiet
    lastLen = buf.length;
  }
  try { await reader.cancel(); } catch {}
  const events = v.parseServerSentEvents(buf);
  const kinds = {};
  for (const e of events) kinds[e.event] = (kinds[e.event] || 0) + 1;
  console.log('event kinds:', kinds);
  for (const e of events) {
    if (e.event === 'meta' || e.event === 'expect') {
      console.log(`--- ${e.event}:`, e.data.slice(0, 400));
    }
  }
  const cands = v.extractCandidates(events);
  const byLang = {};
  for (const c of cands) {
    const key = `${c.lang}${c.dub ? ' (dub)' : ''}`;
    byLang[key] = (byLang[key] || 0) + 1;
  }
  console.log('dub-leg candidates by lang:', byLang);
  console.log('providers:', [...new Set(cands.map(c => c.provider))].join(', '));
})();
