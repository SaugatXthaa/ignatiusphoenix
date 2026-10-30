// Task 288c — verify the ported sha256Compress against known test vectors
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const M = require_('/home/z/my-project/phoenix-analysis/src/nuvio/mapple.cjs');

// Build a minimal single-block sha256 using the exported compress + K/IS tables
// (accessible? Only solveProofOfWork etc. are exported — re-derive via a wrapper:
// solveProofOfWork with difficulty 0 returns the first nonce "0" — useless.
// Instead, verify THROUGH solveProofOfWork itself: compute sha256('abc') with
// node:crypto, derive the nonce that satisfies N leading zero bits per REAL
// sha256, then check our solver finds a nonce that REAL sha256 confirms.)
import crypto from 'crypto';

function realLeadingZeroBits(msg) {
  const h = crypto.createHash('sha256').update(msg).digest();
  let bits = 0;
  for (const b of h) {
    if (b === 0) { bits += 8; continue; }
    bits += Math.clz32(b) - 24; // clz32 of a byte value
    break;
  }
  return bits;
}

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

// 1. Cross-check: for several challenges, solve at difficulty 16 and verify
// the nonce against REAL sha256.
const challenges = ['abc', 'd3486dfe-3aef-4af1-ab91-1234567890ab', 'cb20ca89-c4e3-4f3f-88ce-fedcba098765', 'x', 'inception-27205'];
for (const ch of challenges) {
  const nonce = M.solveProofOfWork(ch, 16, 20000);
  ok(`solved (${ch.slice(0, 12)}…)`, typeof nonce === 'string');
  const real = realLeadingZeroBits(ch + nonce);
  ok(`  nonce verified by REAL sha256 (${real} bits ≥ 16)`, real >= 16, `real=${real} nonce=${nonce}`);
}

// 2. And the reverse: find a REAL-sha256-valid nonce by brute force with
// node:crypto, then check OUR solver returns the SAME first nonce (same scan
// order: 1-digit then 2-digit...). If both agree, our sha256 agrees with
// reality on the exact domain the server checks.
function bruteFirstValid(challenge, difficulty) {
  for (let digits = 1; digits <= 8; digits++) {
    const start = digits === 1 ? 0 : Math.pow(10, digits - 1);
    const end = Math.min(Math.pow(10, digits), 20000000);
    for (let n = start; n < end; n++) {
      if (realLeadingZeroBits(challenge + String(n)) >= difficulty) return String(n);
    }
  }
  return null;
}
for (const ch of ['abc', 'pow-check-2']) {
  const ours = M.solveProofOfWork(ch, 20, 30000);
  const real = bruteFirstValid(ch, 20);
  ok(`solver matches real-sha256 scan order (${ch})`, ours === real, `ours=${ours} real=${real}`);
}

console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
