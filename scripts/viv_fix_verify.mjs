// Decisive verification: old HMAC key + ROTATED message tail + live cv from Node.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const viv = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

const CV = '54d46c90b2dd';
const TAIL = 'c4fb171acd1c553a993e0ebe86e04620c03092044d162edb8e434c06e7afe99e';

const nonces = await viv.fetchNonces();
console.log('nonces:', nonces.length);
const n = nonces[0] || '';
const path = '/api/es?id=1339713&type=movie';
const ts = String(Math.floor(Date.now() / 1000));
const headers = {
  'User-Agent': viv.USER_AGENT,
  'Referer': viv.PLAY_REFERER,
  'Accept': '*/*',
  'x-ts': ts,
  'x-cv': CV,
};
if (n) headers['x-nonce'] = n;
headers['x-sig'] = viv.hmacSha256Hex(viv.encodeUtf8(`GET\n${path}\n${ts}\n${n}\n${TAIL}`));
const res = await fetch('https://vivarium.st' + path, { headers, signal: AbortSignal.timeout(25000) });
const text = await res.text();
console.log('status', res.status, 'len', text.length);
console.log('head:', text.slice(0, 400).replace(/\n/g, ' '));
console.log(text.includes('event: source') ? '*** ES OK — sources flowing' : (text.includes('"ok":false') ? '*** still rejected' : 'no source events in head — check full body'));
