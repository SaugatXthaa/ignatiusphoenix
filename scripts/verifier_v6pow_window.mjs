// VERIFIER v6-pow part 2 — window trials + mechanism proof. Pure compute.
import { createRequire } from 'module';
import crypto from 'crypto';
const require_ = createRequire(import.meta.url);
const M = require_('/home/z/my-project/phoenix-analysis/src/nuvio/mapple.cjs');

const realLZB = (msg) => {
  const h = crypto.createHash('sha256').update(msg, 'utf8').digest();
  let bits = 0;
  for (const b of h) { if (b === 0) { bits += 8; continue; } bits += Math.clz32(b) - 24; break; }
  return bits;
};
const mkChallenge = (len, seed) => {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const alpha = 'abcdef0123456789-';
  let out = '';
  for (let i = 0; i < len; i++) out += alpha[(rnd() * alpha.length) | 0];
  return out;
};

// ── 1. Repeated trials, d12, 10s budget (no deadline truncation) ────────────
console.log('== d12, deadline 10s, 6 trials per length ==');
for (const len of [56, 57, 58, 59, 60, 61, 62, 63]) {
  let V = 0, I = 0, N = 0;
  for (let t = 0; t < 6; t++) {
    const ch = mkChallenge(len, 0xab1e0000 + len * 100 + t);
    const n = M.solveProofOfWork(ch, 12, 10000);
    if (n === null) N++;
    else if (realLZB(ch + n) >= 12) V++;
    else I++;
  }
  console.log(`len=${len}: VALID=${V} INVALID=${I} NULL=${N}`);
}

// ── 2. Prod-shaped: difficulty 18, 4s budget (POW_BUDGET_MS), 4 trials ──────
console.log('\n== d18 (prod default), deadline 4s, 4 trials per length ==');
for (const len of [36, 53, 59, 60, 61, 62, 63, 64]) {
  let V = 0, I = 0, N = 0;
  for (let t = 0; t < 4; t++) {
    const ch = mkChallenge(len, 0xbeef0000 + len * 10 + t);
    const n = M.solveProofOfWork(ch, 18, 4000);
    if (n === null) N++;
    else if (realLZB(ch + n) >= 18) V++;
    else I++;
  }
  console.log(`len=${len}: VALID=${V} INVALID=${I} NULL=${N}`);
}

// ── 3. Mechanism: straddle ghost digest ──────────────────────────────────────
// Hypothesis: for prefixLength P < 64 and messageLength L >= 65, the solver's
// per-nonce digest == real sha256 of the GHOST message
//   prefix || 0x00 x (64-P) || lastDigits(L-64)
// (digit bytes at positions P..63 frozen at zero inside the midstate block).
console.log('\n== ghost-digest mechanism: solver digest == sha256(prefix||zeros||liveSuffix) ==');
for (const len of [60, 63]) {
  for (let t = 0; t < 3; t++) {
    const ch = mkChallenge(len, 0x5bad000 + len * 7 + t);
    const n = M.solveProofOfWork(ch, 12, 10000);
    if (n === null) { console.log(`len=${len} t=${t}: NULL (no nonce to dissect)`); continue; }
    const okReal = realLZB(ch + n) >= 12;
    const P = len, L = len + String(n).length;
    const live = L - 64; // live digit count in the dynamic block
    const ghost = ch + '\x00'.repeat(64 - P) + String(n).slice(String(n).length - live);
    const ghostBits = realLZB(ghost);
    console.log(`len=${len} t=${t}: nonce=${n} realBits=${realLZB(ch + n)} (${okReal ? 'VALID' : 'INVALID'}) | ghostBits=${ghostBits} ${ghostBits >= 12 ? '≥12 → GHOST CONFIRMED' : '<12 → ghost hypothesis WRONG'} (live=${live}, digits=${String(n).length})`);
  }
}

// ── 4. Constant-digest proof for the 55-58 band: craft a 55-byte prefix whose
// ghost (prefix||0x00) has ≥16 leading zero bits → solver must instantly return
// nonce "0" (digit frozen in midstate) while real sha256(challenge+"0") fails.
console.log('\n== crafted constant-digest proof (len=55, d16) ==');
let crafted = null;
for (let i = 0; i < 5e6 && !crafted; i++) {
  const c = mkChallenge(55, i * 2654435761 >>> 0 ? (i * 2654435761) >>> 0 : 1);
  if (realLZB(c + '\x00') >= 16) crafted = c;
}
if (!crafted) { console.log('no crafted prefix found (unexpected)'); }
else {
  const t0 = Date.now();
  const n = M.solveProofOfWork(crafted, 16, 5000);
  const ms = Date.now() - t0;
  const realBits = n === null ? -1 : realLZB(crafted + n);
  console.log(`crafted 55B prefix: solver returned ${JSON.stringify(n)} in ${ms}ms; realLZB(challenge+nonce)=${realBits} (${n !== null && realBits >= 16 ? 'VALID' : 'INVALID — nonce bytes contribute ZERO to solver digest'}); ghostLZB=${realLZB(crafted + '\x00')}≥16`);
}
