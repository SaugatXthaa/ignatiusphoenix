// VERIFIER v6-pow — independent pure-compute verification of the mapple PoW solver.
// No network. Imports the shipped module, solves at d12, verifies every nonce
// against node:crypto sha256(challenge+nonce) leading-zero-bits.
import { createRequire } from 'module';
import crypto from 'crypto';
const require_ = createRequire(import.meta.url);
const M = require_('/home/z/my-project/phoenix-analysis/src/nuvio/mapple.cjs');

function realLZB(msg) {
  const h = crypto.createHash('sha256').update(msg, 'utf8').digest();
  let bits = 0;
  for (const b of h) {
    if (b === 0) { bits += 8; continue; }
    bits += Math.clz32(b) - 24;
    break;
  }
  return bits;
}
// deterministic alphanumeric challenge of exact byte length
function mkChallenge(len, seed) {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const alpha = 'abcdef0123456789-';
  let out = '';
  for (let i = 0; i < len; i++) out += alpha[(rnd() * alpha.length) | 0];
  return out;
}

const DIFF = 12, DEADLINE = 2000;
console.log(`len | outcome | nonce | realLZB | ms`);
const summary = {};
for (let len = 30; len <= 80; len++) {
  const ch = mkChallenge(len, 0x5eed0000 + len);
  const t0 = Date.now();
  const nonce = M.solveProofOfWork(ch, DIFF, DEADLINE);
  const ms = Date.now() - t0;
  let cls;
  if (nonce === null) cls = 'NULL';
  else cls = realLZB(ch + nonce) >= DIFF ? 'VALID' : 'INVALID';
  summary[len] = cls;
  const detail = nonce === null ? '-' : `${nonce} realLZB=${realLZB(ch + nonce)}`;
  console.log(`${len} | ${cls} | ${detail} | ${ms}ms`);
}
console.log('\nSUMMARY d12: ' + JSON.stringify(summary));
