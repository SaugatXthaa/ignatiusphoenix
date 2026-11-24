// Task 622 — verify NEW tail + NEW x-cv from Node with fresh nonces
const { guardedProbeFetch } = require('../src/utils/guardedProbe.cjs');
const viv = require('../src/nuvio/vivarium.cjs');
const UA = viv.USER_AGENT;
const NEW_TAIL = '0ed44bf3145a9166793f7739d875bdafc646c61edf9a2591c6f3f5fb1f65ec10';
const KEY = '6af5200a03de9a234734d3ef385c84490dc4164881e408450b6c35973803bded';

const sign = (path, ts, nonce, tail) => viv.hmacSha256Hex(viv.encodeUtf8(`GET\n${path}\n${ts}\n${nonce}\n${tail}`));

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  const nres = await guardedProbeFetch('https://vivarium.st/api/n', { headers: { 'User-Agent': UA, Referer: 'https://vivarium.st/', Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(12000) });
  const nonces = JSON.parse(await nres.text()).map(String);
  console.log('nonces:', nonces.length);

  const path = '/api/es?id=1726&type=movie';
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = nonces[0];
  const sig = sign(path, ts, nonce, NEW_TAIL);
  const res = await guardedProbeFetch('https://vivarium.st' + path, {
    headers: { 'User-Agent': UA, Referer: 'https://vivarium.st/', Accept: '*/*', 'x-ts': ts, 'x-cv': '1a31ad417602', 'x-nonce': nonce, 'x-sig': sig },
    redirect: 'follow', signal: AbortSignal.timeout(15000),
  });
  const body = await res.text();
  console.log('NEW tail + NEW cv:', 'status=' + res.status, 'len=' + body.length, 'sources=' + (body.split('event: source').length - 1));
  console.log('head:', body.slice(0, 200).replace(/\n/g, ' | '));

  // also test the adapter's CURRENT tail (c4fb171a...) with OLD cv for the record
  await sleep(2000);
  const path2 = '/api/es?id=1726&type=movie';
  const ts2 = String(Math.floor(Date.now() / 1000));
  const nonce2 = nonces[1];
  const curTail = 'c4fb171a'; // find exact current tail from the adapter below
  process.exit(0);
})();
