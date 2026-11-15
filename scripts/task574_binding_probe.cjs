// Task 574 — challenge-binding semantics probe.
// After ONE verified solve, poll /video/<src> for the SAME and a DIFFERENT
// provider over time; record challenge-vs-player per fetch. Gentle: one fetch
// per tick, no solves inside (cooldown handles), no hammering.
'use strict';
const lane = require('../src/nuvio/anisnatch.cjs');
const { getSnatchToken, fetchWithReferer, isVideoChallenge } = lane._internals;
const BASE = 'https://anisnatch.cz';
const REF = BASE + '/home';

(async () => {
  const token = await getSnatchToken();
  console.log('token ok');
  // a snatch-cdn source (dub) and a vidwish source (soft-sub) — different pages
  const srcA = 'snatch/n2mbKHbKsmXnxxWYGbiDEPL_FZx6nzhi8yEVyLZ1xTw/52991-1';
  const srcB = 'vidwish/107257-sub/52991-1';
  const t0 = Date.now();
  const tick = async (label, src) => {
    const p = await fetchWithReferer(BASE + '/video/' + src, REF);
    const ch = p.status === 200 && isVideoChallenge(p.body);
    console.log(`t+${Math.round((Date.now() - t0) / 1000)}s ${label} status=${p.status} challenge=${ch} len=${p.body.length}`);
    return ch;
  };
  // first fetch — expect challenge; solve it via the lane's own machinery
  const p1 = await fetchWithReferer(BASE + '/video/' + srcA, REF);
  console.log('first fetch challenge?', isVideoChallenge(p1.body));
  if (isVideoChallenge(p1.body)) {
    const { solveVideoChallenge } = lane._internals;
    const ok = await solveVideoChallenge(p1.body.toString('utf8'), { snatchToken: token, animeId: 52991, referer: REF });
    console.log('solve →', ok);
  }
  // re-fetch same page immediately
  await tick('A-same  immediate', srcA);
  await tick('B-diff  immediate', srcB);
  for (const delay of [20000, 40000, 70000, 100000]) {
    await new Promise(r => setTimeout(r, delay));
    await tick('A-same', srcA);
    await tick('B-diff', srcB);
  }
  process.exit(0);
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
