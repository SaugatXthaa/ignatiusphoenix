// Task 622 — one-off vivarium signed probe: dump the RAW SSE events the server
// answers today so the rejection shape is visible verbatim.
const { guardedProbeFetch } = require('../src/utils/guardedProbe.cjs');
const { createHmac } = require('crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const BASE = 'https://vivarium.st';

// replicate the adapter's signer (RC256 table + HMAC key are in the adapter —
// import the internals via a tiny reimplementation using the same constants)
const viv = require('../src/nuvio/vivarium.cjs');

(async () => {
  // 1. nonces
  const nres = await guardedProbeFetch(BASE + '/api/n', { headers: { 'User-Agent': UA, Referer: 'https://vivarium.st/', Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(12000) });
  const nbody = await nres.text();
  console.log('/api/n status:', nres.status, 'body:', nbody.slice(0, 200));
  let nonces = [];
  try { nonces = JSON.parse(nbody); } catch {}
  console.log('nonces:', nonces.length, nonces.slice(0, 3).map(n => String(n).slice(0, 12) + '...'));

  if (!nonces.length) process.exit(0);

  // 2. signed /api/es
  const q = 'q=' + encodeURIComponent('iron man') + '&tmdb=1726&type=movie';
  const path = '/api/es?' + q;
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = viv.signRequest ? viv.signRequest('GET', path, ts, String(nonces[0])) : null;
  console.log('signRequest exported?', !!viv.signRequest, 'sig:', sig ? sig.slice(0, 16) + '...' : 'NULL');

  const headers = { 'User-Agent': UA, Referer: 'https://vivarium.st/', Accept: '*/*', 'x-ts': ts, 'x-cv': '54d46c90b2dd', 'x-nonce': String(nonces[0]) };
  if (sig) headers['x-sig'] = sig;
  const res = await guardedProbeFetch(BASE + path, { headers, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  console.log('/api/es status:', res.status, 'ct:', res.headers.get('content-type'));
  const body = await res.text();
  console.log('SSE RAW (first 1200):');
  console.log(body.slice(0, 1200));
  process.exit(0);
})();
