// Full adapter-path verification with rotated constants (local override, no
// module edit yet): base leg + dub leg + candidate inventory + subs.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const viv = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

const CV = '54d46c90b2dd';
const TAIL = 'c4fb171acd1c553a993e0ebe86e04620c03092044d162edb8e434c06e7afe99e';

// local patched signer — same shape as the module's getSigned/readSseCandidates
async function esQuery(query, nonce, waitMs) {
  const path = '/api/es?' + query;
  const ts = String(Math.floor(Date.now() / 1000));
  const headers = { 'User-Agent': viv.USER_AGENT, 'Referer': viv.PLAY_REFERER, 'Accept': '*/*', 'x-ts': ts, 'x-cv': CV };
  if (nonce) headers['x-nonce'] = nonce;
  headers['x-sig'] = viv.hmacSha256Hex(viv.encodeUtf8(`GET\n${path}\n${ts}\n${nonce || ''}\n${TAIL}`));
  const res = await fetch('https://vivarium.st' + path, { headers, signal: AbortSignal.timeout((waitMs || 12000) + 10000) });
  if (!res.ok) return { status: res.status, cands: [] };
  // incremental-ish: read with deadline via text() + race
  const text = await Promise.race([res.text(), new Promise(r => setTimeout(() => r(''), waitMs || 12000))]);
  return { status: res.status, cands: viv.extractCandidates(viv.parseServerSentEvents(text)) };
}

const t0 = Date.now();
const nonces = await viv.fetchNonces();
console.log('nonces:', nonces.length, '@', Date.now() - t0, 'ms');

const isTv = process.argv[2] === 'tv';
const id = process.argv[3] || '1339713';
const s = process.argv[4], e = process.argv[5];
const baseQ = `id=${id}&type=${isTv ? 'tv' : 'movie'}` + (isTv ? `&s=${s}&e=${e}` : '');

const [base, dubSeed, dubNoAl] = await Promise.all([
  esQuery(baseQ, nonces[0], 12000),
  esQuery(baseQ + '&dubs=1&al=hi', nonces[1] || nonces[0], 8000),
  esQuery(baseQ + '&dubs=1', nonces[2] || nonces[0], 8000),
]);
console.log('base:', base.status, base.cands.length, 'cands');
console.log('dub al=hi:', dubSeed.status, dubSeed.cands.length, 'cands');
console.log('dub bare:', dubNoAl.status, dubNoAl.cands.length, 'cands');

const all = [...base.cands, ...dubSeed.cands, ...dubNoAl.cands];
const seen = new Set();
const merged = [];
for (const c of all) {
  if (!c.url || seen.has(c.url)) continue;
  seen.add(c.url);
  merged.push(c);
}
console.log('merged unique:', merged.length, '@', Date.now() - t0, 'ms');
const providers = {};
const langs = {};
let withSubs = 0;
for (const c of merged) {
  providers[c.provider] = (providers[c.provider] || 0) + 1;
  const k = (c.dub ? 'dub:' + c.lang : 'sub');
  langs[k] = (langs[k] || 0) + 1;
  if (c.inlineSubs.length) withSubs++;
}
console.log('providers:', JSON.stringify(providers));
console.log('lanes:', JSON.stringify(langs));
console.log('cards with sidecar subs:', withSubs);
for (const c of merged.slice(0, 10)) {
  console.log('  -', c.provider, c.quality, 'dub=' + (c.dub ? c.lang : '-'), 'hdr=' + c.hdr, 'hevc=' + c.hevc, 'subs=' + c.inlineSubs.length, (c.url || '').slice(0, 60));
}
