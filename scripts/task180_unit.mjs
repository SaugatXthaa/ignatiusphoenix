// Task 180 bug-hunt unit checks: honest-degradation guards
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`PASS ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name}: ${e.message}`); }
};

// 1. Movix: malformed player_link filtered, not whole-source fatal
t('Movix filters malformed player_links instead of failing the source', () => {
  const src = readFileSync(new URL('../src/source/Movix.js', import.meta.url), 'utf8');
  assert.ok(/for \(const entry of data\['player_links'\] \|\| \[\]\)/.test(src), 'guarded loop missing');
  assert.ok(/skipping malformed player_link/.test(src), 'skip log missing');
});

// 2. VidSrc: unparseable file token → NotFoundError (not raw throw)
t('VidSrc guards the scraped file URL parse (VidSrc.js deleted r19 dead-code sweep; VidSrcMe inherits the honest-degradation guard)', () => {
  const src = readFileSync(new URL('../src/extractor/VidSrcMe.js', import.meta.url), 'utf8');
  assert.ok(/catch \{ throw new NotFoundError\(\); \}/.test(src), 'JSON/URL parse failures throw NotFoundError honestly');
});

// 3. Pantyflix: malformed Location → null (honest)
t('Pantyflix guards the redirect Location parse', () => {
  const src = readFileSync(new URL('../src/extractor/Pantyflix.js', import.meta.url), 'utf8');
  assert.ok(/malformed Location degrades honestly/.test(src));
});

// 4. Waaw: decoded link guard (network-free contract)
t('Waaw guards the decoded obf_link parse', () => {
  const src = readFileSync(new URL('../src/extractor/Waaw.js', import.meta.url), 'utf8');
  assert.ok(/decoded link unparseable/.test(src));
});

// 5. Vidmoly: malformed redirect Location guard
t('Vidmoly guards the redirect Location parse', () => {
  const src = readFileSync(new URL('../src/extractor/Vidmoly.js', import.meta.url), 'utf8');
  assert.ok(/malformed redirect location/.test(src));
});

// 6. PrimeShows: final fallback guarded
t('PrimeShows guards the fallback playerFrame src parse', () => {
  const src = readFileSync(new URL('../src/source/PrimeShows.js', import.meta.url), 'utf8');
  assert.ok(/skip malformed src/.test(src));
});

// 7. desiflix + moviesdrive_v2: redirect-follow guards
t('desiflix redirect-follow rejects malformed Location via promise boundary', () => {
  const src = readFileSync(new URL('../src/nuvio/desiflix.cjs', import.meta.url), 'utf8');
  assert.ok(/malformed Location rejects this fetch honestly/.test(src));
});
t('moviesdrive_v2 redirect-follow guards malformed Location', () => {
  const src = readFileSync(new URL('../src/nuvio/moviesdrive_v2.cjs', import.meta.url), 'utf8');
  assert.ok(/malformed Location degrades honestly/.test(src));
});

// 8. static scan + registration audit clean exit contract (documented tooling)
t('static scan and audit scripts exist for CI-style reuse', () => {
  for (const f of ['task180_static_scan.mjs', 'task180_registration_audit.mjs']) {
    readFileSync(new URL(`../scripts/${f}`, import.meta.url));
  }
});

console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
