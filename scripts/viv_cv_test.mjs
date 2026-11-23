// Test: does x-cv=54d46c90b2dd + existing HMAC secret clear the wall?
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const p = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

const CV = process.argv[2] || '54d46c90b2dd';
const nonces = await p.fetchNonces();
const n = nonces[0] || '';
const path = '/api/es?id=1339713&type=movie';
const ts = String(Math.floor(Date.now() / 1000));
const headers = {
  'User-Agent': p.USER_AGENT,
  'Referer': p.PLAY_REFERER,
  'Accept': '*/*',
  'x-ts': ts,
  'x-cv': CV,
};
if (n) headers['x-nonce'] = n;
headers['x-sig'] = p.signRequest('GET', path, ts, n || '');
const res = await fetch('https://vivarium.st' + path, { headers, signal: AbortSignal.timeout(20000) });
const text = await res.text();
console.log(`status=${res.status} len=${text.length}`);
console.log('head:', text.slice(0, 300));
if (text.includes('"ok":true') || text.includes('event: source')) console.log('*** WALL CLEARED with cv=' + CV);
