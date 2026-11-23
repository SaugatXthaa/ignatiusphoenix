// Playability chain test: /api/c master (Referer required?) → variant child
// URL → init/segment bytes. Plus a direct child-host URL test.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const viv = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

const CV = '54d46c90b2dd';
const TAIL = 'c4fb171acd1c553a993e0ebe86e04620c03092044d162edb8e434c06e7afe99e';

async function esQuery(query, nonce, waitMs) {
  const path = '/api/es?' + query;
  const ts = String(Math.floor(Date.now() / 1000));
  const headers = { 'User-Agent': viv.USER_AGENT, 'Referer': viv.PLAY_REFERER, 'Accept': '*/*', 'x-ts': ts, 'x-cv': CV };
  if (nonce) headers['x-nonce'] = nonce;
  headers['x-sig'] = viv.hmacSha256Hex(viv.encodeUtf8(`GET\n${path}\n${ts}\n${nonce || ''}\n${TAIL}`));
  const res = await fetch('https://vivarium.st' + path, { headers, signal: AbortSignal.timeout((waitMs || 12000) + 10000) });
  const text = await res.text();
  return viv.extractCandidates(viv.parseServerSentEvents(text));
}

const nonces = await viv.fetchNonces();
const cands = await esQuery('id=1339713&type=movie', nonces[0], 12000);
const apiC = cands.find(c => c.url.includes('/api/c?t='));
const direct = cands.find(c => c.url.includes('itsmeowenthankyouforyourservice'));
console.log('api/c token card:', !!apiC, '| direct child card:', !!direct);

async function probe(name, url, headers) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
    let head = '';
    const ct = res.headers.get('content-type') || '';
    if (/mpegurl|text|json/i.test(ct)) {
      const text = await Promise.race([res.text(), new Promise(r => setTimeout(() => r(''), 8000))]);
      head = String(text).slice(0, 240);
    } else if (res.body) {
      const reader = res.body.getReader();
      const { value } = await Promise.race([reader.read(), new Promise(r => setTimeout(() => r({}), 6000))]);
      reader.cancel().catch(() => { });
      head = Buffer.from(value || []).slice(0, 120).toString('hex');
    }
    console.log(`${name}: ${res.status} ct=${ct} in ${Date.now() - t0}ms`);
    console.log(`   head: ${head.slice(0, 220).replace(/\n/g, ' | ')}`);
    return { status: res.status, head };
  } catch (e) {
    console.log(`${name}: ERROR in ${Date.now() - t0}ms ${e.message}`);
    return { status: 0, head: '' };
  }
}

if (apiC) {
  console.log('\n--- /api/c master tests ---');
  await probe('master WITH referer', apiC.url, { 'User-Agent': viv.USER_AGENT, 'Referer': viv.PLAY_REFERER });
  await probe('master NO referer', apiC.url, { 'User-Agent': viv.USER_AGENT });
}
if (direct) {
  console.log('\n--- direct child-host test (headerless) ---');
  await probe('direct headerless', direct.url, {});
  await probe('direct with referer', direct.url, { 'User-Agent': viv.USER_AGENT, 'Referer': viv.PLAY_REFERER });
}
