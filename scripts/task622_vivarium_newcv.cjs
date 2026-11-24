// Task 622 — verify the NEW x-cv constant works server-side (fresh nonces, signed es)
const { guardedProbeFetch } = require('../src/utils/guardedProbe.cjs');
const viv = require('../src/nuvio/vivarium.cjs');

const UA = viv.USER_AGENT;

(async () => {
  const nres = await guardedProbeFetch('https://vivarium.st/api/n', { headers: { 'User-Agent': UA, Referer: 'https://vivarium.st/', Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(12000) });
  const nonces = JSON.parse(await nres.text()).map(String);
  console.log('nonces:', nonces.length);

  for (const xcv of ['1a31ad417602', '54d46c90b2dd']) {
    const path = '/api/es?q=iron%20man&tmdb=1726&type=movie';
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = nonces.pop();
    const sig = viv.signRequest('GET', path, ts, nonce);
    const headers = { 'User-Agent': UA, Referer: 'https://vivarium.st/', Accept: '*/*', 'x-ts': ts, 'x-cv': xcv, 'x-nonce': nonce, 'x-sig': sig };
    const res = await guardedProbeFetch('https://vivarium.st' + path, { headers, redirect: 'follow', signal: AbortSignal.timeout(15000) });
    const body = await res.text();
    const srcEvents = (body.split('event: source').length - 1);
    const doneOk = /event: done\s+data: \{"ok":true\}/.test(body) || /"ok"\s*:\s*true/.test(body);
    console.log(`x-cv=${xcv}: status=${res.status} len=${body.length} sourceEvents=${srcEvents} okTrue=${doneOk} head=${body.slice(0, 120).replace(/\n/g, ' | ')}`);
    await new Promise(r => setTimeout(r, 1500));
  }
  process.exit(0);
})();
