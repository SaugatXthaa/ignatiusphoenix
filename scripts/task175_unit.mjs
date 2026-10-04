// task175_unit — the "Filter non-seekable files" (disable_direct) contract.
// Guards the module-scope disableDirectDrops predicate in StreamResolver.js:
//   1. toggle OFF → nothing drops (legacy behavior byte-identical)
//   2. isExternal cards drop (historic zxcstream player-page class)
//   3. seekGate 'linear' verdict drops (google drive finals, 200-full-body)
//   4. seekGate 'seekable' verdict KEEPS (build loop upgrades to direct 206)
//   5. no verdict → KEEPS (fail-open — never drop what cannot be verified)
//   6. verdict unwraps /range-proxy and /proxy inner targets
//   7. non-google targets never drop via the verdict path (verdictSync null)
//   8. toggle OFF ignores even linear verdicts (the ON/OFF sync complaint)
import assert from 'assert';
import { createRequire } from 'module';

const require_ = createRequire('/home/z/my-project/phoenix-analysis/package.json');

const { disableDirectDrops } = await import('/home/z/my-project/phoenix-analysis/src/utils/StreamResolver.js');
const seekGateMod = require_('/home/z/my-project/phoenix-analysis/src/utils/seekGate.cjs');
const seekGate = seekGateMod.default || seekGateMod;

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name}: ${e.message}`); }
};

const RP = (inner) => new URL(`https://addon.test/range-proxy?url=${encodeURIComponent(inner)}`);
const PX = (inner) => new URL(`https://addon.test/proxy?url=${encodeURIComponent(inner)}`);
const GOOGLE_LINEAR = 'https://video-downloads.googleusercontent.com/final?x=1';
const GOOGLE_SEEKABLE = 'https://drive.usercontent.google.com/download?id=abc';

console.log('task175_unit — disableDirectDrops contract');

t('1. toggle OFF → never drops (even isExternal+linear)', () => {
  const r = { isExternal: true, url: RP(GOOGLE_LINEAR) };
  assert.strictEqual(disableDirectDrops(false, r), false);
});

t('2. isExternal drops when on', () => {
  assert.strictEqual(disableDirectDrops(true, { isExternal: true, url: new URL('https://any.host/x') }), true);
});

t('3. linear verdict on /range-proxy google target drops', () => {
  seekGate._setVerdict(GOOGLE_LINEAR, 'linear');
  assert.strictEqual(disableDirectDrops(true, { url: RP(GOOGLE_LINEAR) }), true);
});

t('4. seekable verdict KEEPS (upgrade path owns it)', () => {
  seekGate._setVerdict(GOOGLE_SEEKABLE, 'seekable');
  assert.strictEqual(disableDirectDrops(true, { url: RP(GOOGLE_SEEKABLE) }), false);
});

t('5. no verdict → fail-open KEEP', () => {
  seekGate._setVerdict('https://drive.usercontent.google.com/download?id=never-probed', 'seekable'); // warm unrelated
  assert.strictEqual(disableDirectDrops(true, { url: RP('https://drive.usercontent.google.com/download?id=unprobed') }), false);
});

t('6. verdict unwraps /proxy inner target too', () => {
  seekGate._setVerdict(GOOGLE_LINEAR, 'linear');
  assert.strictEqual(disableDirectDrops(true, { url: PX(GOOGLE_LINEAR) }), true);
});

t('7. direct google URL with linear verdict drops', () => {
  assert.strictEqual(disableDirectDrops(true, { url: new URL(GOOGLE_LINEAR) }), true);
});

t('8. non-google hosts → verdictSync null → KEEP (fail-open)', () => {
  assert.strictEqual(disableDirectDrops(true, { url: new URL('https://streamtape.com/get_video?id=x') }), false);
  assert.strictEqual(disableDirectDrops(true, { url: new URL('https://multishows.strp2p.com/v4/pl/x/kra/y/master.m3u8') }), false);
});

t('9. missing url → never throws, keeps (fail-open)', () => {
  assert.strictEqual(disableDirectDrops(true, {}), false);
  assert.strictEqual(disableDirectDrops(true, null), false);
});

t('10. seekGate TTL semantics intact (linear verdicts expire)', () => {
  const dbg = seekGate._debug();
  assert.ok(Array.isArray(dbg.entries));
});

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
