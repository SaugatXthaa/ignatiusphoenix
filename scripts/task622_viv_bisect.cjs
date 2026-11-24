// Task 622 — bisect vivarium /api/es header requirements (fresh nonce each, spaced)
const { guardedProbeFetch } = require('../src/utils/guardedProbe.cjs');
const viv = require('../src/nuvio/vivarium.cjs');
const UA = viv.USER_AGENT;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function esLeg(query, nonce, headers, label) {
  const path = '/api/es?' + query;
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = viv.signRequest('GET', path, ts, nonce);
  const res = await guardedProbeFetch('https://vivarium.st' + path, {
    headers: { 'User-Agent': UA, Accept: '*/*', 'x-ts': ts, 'x-cv': '1a31ad417602', 'x-nonce': nonce, 'x-sig': sig, ...headers },
    redirect: 'follow', signal: AbortSignal.timeout(15000),
  });
  const body = await res.text();
  console.log(`${label}: status=${res.status} len=${body.length} sources=${body.split('event: source').length - 1} head=${body.slice(0, 60).replace(/\n/g, ' | ')}`);
}

(async () => {
  const nres = await guardedProbeFetch('https://vivarium.st/api/n', { headers: { 'User-Agent': UA, Referer: 'https://vivarium.st/', Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(12000) });
  const nonces = JSON.parse(await nres.text()).map(String);
  let i = 0;
  const next = () => nonces[i++ % nonces.length] || '';

  await esLeg('id=1726&type=movie', next(), { 'Referer': 'https://vivarium.st/m/iron-man-1726?w=1', 'Accept-Language': 'en-US' }, 'titlepage+lang');
  await sleep(2500);
  await esLeg('id=1726&type=movie', next(), { 'Referer': 'https://vivarium.st/', 'Accept-Language': 'en-US' }, 'root+lang');
  await sleep(2500);
  await esLeg('id=1726&type=movie', next(), { 'Referer': 'https://vivarium.st/m/iron-man-1726?w=1' }, 'titlepage only');
  await sleep(2500);
  await esLeg('id=1726&type=movie', next(), { 'Accept-Language': 'en-US' }, 'no referer');
  await sleep(2500);
  await esLeg('id=1726&type=movie', next(), { 'Referer': 'https://vivarium.st/m/iron-man-1726?w=1', 'Accept-Language': 'en-US', 'x-cv': '54d46c90b2dd' }, 'titlepage+lang OLD cv');
  process.exit(0);
})();
