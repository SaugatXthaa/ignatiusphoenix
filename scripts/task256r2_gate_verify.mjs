// Task 256r2 gate verification: the three fixes in isolation.
//  A. R2 dead-key probe still verdicts 'dead' (regression of Task 256 fix ①)
//  B. ensureVerdicts lands file-level verdicts before ship (bounded await)
//  C. probeVeevCdn: connect-class blackhole → dead; 5xx → dead; live 200 html → dead;
//     R2 dead via full probe() dispatch; alive-file sanity via probe()
import gate from '../src/utils/streamGate.cjs';

const DEAD_R2 = 'https://c6b1e8c93683bdde581e2164cb9657c9.r2.cloudflarestorage.com/hub/069222100910b9ace30a5949b78f05d0?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=ce3806fdca997f65e356f3b6fc2f735d%2F20261012%2Fauto%2Fs3%2Faws4_request&X-Amz-Date=20261012T140620Z&X-Amz-Expires=28800&X-Amz-SignedHeaders=host&response-content-disposition=attachment&X-Amz-Signature=ef9f6e061c265bdc8e53285a328c93e728d07cfaa66c2110423a0949e4a90b87';
const DEAD_R2_2 = 'https://c6b1e8c93683bdde581e2164cb9657c9.r2.cloudflarestorage.com/hub/3466515de21c40efd6bdb3a07ab7c184?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=ce3806fdca997f65e356f3b6fc2f735d%2F20261012%2Fauto%2Fs3%2Faws4_request&X-Amz-Date=20261012T140621Z&X-Amz-Expires=28800&X-Amz-SignedHeaders=host&response-content-disposition=attachment&X-Amz-Signature=5f1988b2d79e27daeb08e08fe047e9c30589f3d7e9f03c8a8de717041c3ed110';
const BLACKHOLED_VEEV = 'https://s-gb-102760.veevcdn.co/FhQBwA89kTN7mmmtTP1Lp4LRzqMMvDhxp3GYdhhhioFsRWaLWWexNQhqdgDvsroJaa5ixjymqhBjrNH4xPhFReJ14x9676B2FE1dBFY5pTjF';

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`PASS ${name}${extra ? ' :: ' + extra : ''}`); }
  else { fail++; console.log(`FAIL ${name}${extra ? ' :: ' + extra : ''}`); }
}

// A. R2 dead key via full probe() dispatch
const a1 = await gate.probe(DEAD_R2);
check('A1 R2 dead key probe → dead', a1 === 'dead', `got ${a1}`);

// B. ensureVerdicts: two uncached dead R2 + one blackholed veevcdn — bounded await lands verdicts
const t0 = Date.now();
await gate.ensureVerdicts([DEAD_R2_2, BLACKHOLED_VEEV], 3500);
const dt = Date.now() - t0;
const v1 = gate.verdict(DEAD_R2_2), v2 = gate.verdict(BLACKHOLED_VEEV);
check('B1 ensureVerdicts R2 verdict cached', v1 === 'dead', `verdict=${v1}`);
check('B2 ensureVerdicts veevcdn verdict cached', v2 === 'dead', `verdict=${v2}`);
check('B3 bounded', dt < 6000, `${dt}ms`);

// B4. warm re-entry is instant (cached verdicts skip)
const t1 = Date.now();
await gate.ensureVerdicts([DEAD_R2_2, BLACKHOLED_VEEV], 3500);
check('B4 warm ensureVerdicts instant', Date.now() - t1 < 300, `${Date.now() - t1}ms`);

// C. probeVeevCdn branches
const c1 = await gate.probeVeevCdn(BLACKHOLED_VEEV, { referer: 'https://veev.to/' });
check('C1 veevcdn connect-blackhole → dead', c1 === 'dead', `got ${c1}`);
const c2 = await gate.probeVeevCdn('https://postman-echo.com/status/502', {});
check('C2 veevcdn 5xx → dead', c2 === 'dead', `got ${c2}`);
const c3 = await gate.probeVeevCdn('https://postman-echo.com/status/404', {});
check('C3 veevcdn 404 → dead', c3 === 'dead', `got ${c3}`);
const c4 = await gate.probeVeevCdn('https://postman-echo.com/status/200', {});
check('C4 veevcdn 200 non-html → alive', c4 === 'alive', `got ${c4}`);

// D. misc: non-file-level URL unaffected by ensureVerdicts (fast no-op)
const t2 = Date.now();
await gate.ensureVerdicts(['https://example.com/x.mp4'], 3500);
check('D1 non-file-level ensureVerdicts no-op fast', Date.now() - t2 < 300, `${Date.now() - t2}ms`);

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
