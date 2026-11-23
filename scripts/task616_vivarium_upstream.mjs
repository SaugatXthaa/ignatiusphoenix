// Task 616: measure vivarium.st upstream truth from the sandbox egress.
// Uses the ported signer (src/nuvio/vivarium.cjs) — observation only.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const v = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

const UA = v.USER_AGENT;
const REF = v.PLAY_REFERER;

async function jget(url, headers) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  return { status: res.status, body: text.slice(0, 300) };
}

(async () => {
  // 1) unsigned nonce endpoint
  try {
    const n = await jget(v.BASE_URL + '/api/n', { 'User-Agent': UA, Referer: REF });
    console.log('api/n:', n.status, n.body.slice(0, 120));
  } catch (e) { console.log('api/n ERROR:', e.message); }

  // 2) signed ES leg (Iron Man tmdb 1726)
  try {
    const nonces = await v.fetchNonces();
    console.log('nonces fetched:', nonces.length);
    const cands = await v.readSseCandidates('id=1726&type=movie', nonces[0] || '', 12000);
    console.log('ES candidates:', cands.length);
    for (const c of cands.slice(0, 5)) console.log('  -', c.provider, c.quality, c.lang, c.url.slice(0, 90));
    if (cands.length === 0) {
      // capture the raw SSE to see the done event
      const raw = await fetch(v.BASE_URL + '/api/es?id=1726&type=movie', {
        headers: { ...( { 'User-Agent': UA, Referer: REF } ), 'x-ts': String(Math.floor(Date.now() / 1000)), 'x-cv': '94092f52501e', 'x-nonce': nonces[0] || '', 'x-sig': v.signRequest('GET', '/api/es?id=1726&type=movie', String(Math.floor(Date.now() / 1000)), nonces[0] || '') },
        signal: AbortSignal.timeout(15000),
      });
      const text = await raw.text();
      console.log('raw ES status:', raw.status, 'body head:', JSON.stringify(text.slice(0, 400)));
    } else {
      // 3) playback leg: master manifest with Referer
      const m = cands[0].url;
      const r = await fetch(m, { headers: { 'User-Agent': UA, Referer: REF }, signal: AbortSignal.timeout(15000) });
      const t = await r.text();
      console.log('master status:', r.status, 'head:', JSON.stringify(t.slice(0, 220)));
    }
  } catch (e) { console.log('ES ERROR:', e.message); }

  // 4) homepage liveness
  try {
    const h = await jget(v.BASE_URL + '/', { 'User-Agent': UA });
    console.log('homepage:', h.status, h.body.slice(0, 80).replace(/\s+/g, ' '));
  } catch (e) { console.log('homepage ERROR:', e.message); }
})();
