// Raw SSE body capture for the vivarium wall diagnosis.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const p = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

const nonces = await p.fetchNonces();
console.log('nonces:', nonces.length);
const n = nonces[0] || '';
const path = '/api/es?id=1339713&type=movie';
const timestamp = String(Math.floor(Date.now() / 1000));
const headers = {
  'User-Agent': p.USER_AGENT,
  'Referer': p.PLAY_REFERER,
  'Accept': '*/*',
  'x-ts': timestamp,
  'x-cv': '94092f52501e',
};
if (n) headers['x-nonce'] = n;
headers['x-sig'] = p.signRequest('GET', path, timestamp, n || '');
const res = await fetch('https://vivarium.st' + path, { headers, signal: AbortSignal.timeout(15000) });
console.log('status:', res.status, 'ct:', res.headers.get('content-type'));
console.log('resp headers x-:', [...res.headers.entries()].filter(([k]) => k.startsWith('x-') || k.includes('cookie') || k.startsWith('server')).map(([k, v]) => k + '=' + v.slice(0, 40)).join(' | '));
const text = await res.text();
console.log('body length:', text.length);
console.log('body head:', text.slice(0, 600));
