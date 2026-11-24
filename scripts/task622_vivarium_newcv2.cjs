// Task 622 — verify NEW x-cv with the adapter's EXACT query shape (spaced)
const { guardedProbeFetch } = require('../src/utils/guardedProbe.cjs');
const viv = require('../src/nuvio/vivarium.cjs');
const UA = viv.USER_AGENT;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function esLeg(query, nonce, xcv) {
  const path = '/api/es?' + query;
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = viv.signRequest('GET', path, ts, nonce);
  const res = await guardedProbeFetch('https://vivarium.st' + path, {
    headers: { 'User-Agent': UA, Referer: 'https://vivarium.st/', Accept: '*/*', 'x-ts': ts, 'x-cv': xcv, 'x-nonce': nonce, 'x-sig': sig },
    redirect: 'follow', signal: AbortSignal.timeout(15000),
  });
  const body = await res.text();
  return { status: res.status, len: body.length, sources: body.split('event: source').length - 1, head: body.slice(0, 100).replace(/\n/g, ' | ') };
}

(async () => {
  const nres = await guardedProbeFetch('https://vivarium.st/api/n', { headers: { 'User-Agent': UA, Referer: 'https://vivarium.st/', Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(12000) });
  const nonces = JSON.parse(await nres.text()).map(String);
  console.log('nonces:', nonces.length);

  // adapter shape: id=1726&type=movie (Iron Man TMDB)
  let r = await esLeg('id=1726&type=movie', nonces[0], '1a31ad417602');
  console.log('NEW cv id-shape:', JSON.stringify(r));
  await sleep(2500);
  r = await esLeg('id=1726&type=movie', nonces[1], '54d46c90b2dd');
  console.log('OLD cv id-shape:', JSON.stringify(r));
  process.exit(0);
})();
