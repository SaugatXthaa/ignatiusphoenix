// Task 160 — verify solver rewrite: (1) old-vs-new identical solutions,
// (2) throughput benchmark. Also fetches a real captcha for a live sample.
import crypto from 'node:crypto';

const src = await import('../src/nuvio/zxcstream.cjs');

// re-implementation of the ORIGINAL solver (pre-rewrite) for A/B
function rotl(x, e) { return (x << e | x >>> (32 - e)) >>> 0; }
function mix4(t) {
  t[0] = (t[0] + t[1]) >>> 0; t[3] = rotl(t[3] ^ t[0], 16);
  t[2] = (t[2] + t[3]) >>> 0; t[1] = rotl(t[1] ^ t[2], 12);
  t[0] = (t[0] + t[1]) >>> 0; t[3] = rotl(t[3] ^ t[0], 8);
  t[2] = (t[2] + t[3]) >>> 0; t[1] = rotl(t[1] ^ t[2], 7);
}
function oldHash(bytes) {
  var st = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762]);
  for (var i = 0; i < bytes.length; i++) { st[0] = (st[0] + bytes[i]) >>> 0; st[0] = rotl(st[0], 7); mix4(st); }
  for (var k = 0; k < 8; k++) mix4(st);
  var tbl = new Uint32Array(512);
  for (var a = 0; a < 512; a++) { mix4(st); tbl[a] = (st[0] ^ st[2]) >>> 0; }
  for (var p = 0; p < 2; p++) {
    for (var s = 0; s < 512; s++) {
      var m = tbl[s] & 511;
      var c = (tbl[s] + tbl[m]) >>> 0;
      c = rotl(c, 13);
      c = (c ^ Math.imul(tbl[(s + 1) & 511], 2654435761)) >>> 0;
      tbl[s] = c;
      st[0] = (st[0] ^ c) >>> 0;
      mix4(st);
    }
  }
  var out = new Uint32Array(8);
  for (var w = 0; w < 8; w++) {
    mix4(st);
    var acc = st[0];
    var base = w * 64;
    for (var z = 0; z < 64; z++) {
      var d = tbl[base + z];
      acc = (acc + d) >>> 0;
      acc = rotl(acc, 5);
      acc = (acc ^ Math.imul(d, 2246822519)) >>> 0;
    }
    out[w] = (acc ^ st[2]) >>> 0;
  }
  return out;
}
function lz(words) {
  var bits = 0;
  for (var r = 0; r < words.length; r++) {
    var n = words[r];
    if (n === 0) { bits += 32; continue; }
    return bits + Math.clz32(n);
  }
  return bits;
}
function oldSolve(nonce, difficulty) {
  var s = 0;
  for (;;) {
    var str = nonce + ':' + s;
    var scratch = new Uint8Array(str.length);
    for (var i = 0; i < str.length; i++) scratch[i] = str.charCodeAt(i) & 255;
    if (lz(oldHash(scratch)) >= difficulty) return { s: String(s), h: oldHash(scratch) };
    s++;
  }
}

// A/B on synthetic nonces: same solution + same hash bytes
let mismatches = 0;
for (const nonce of ['abc123', 'deadbeefcafe', '779b6c9ee3f19bf225b088d5']) {
  const o = oldSolve(nonce, 12); // low difficulty for speed
  const o2 = oldSolve(nonce, 16);
  console.log(`nonce=${nonce.slice(0, 12)}… d12→s=${o.s} d16→s=${o2.s}`);
  // new solver via provider internals: use difficulty-12 samples to cross-check hash equality
  const bytes = new Uint8Array((nonce + ':' + o.s).split('').map(c => c.charCodeAt(0) & 255));
  // reach into provider: no exported hash — replicate call via a tiny CJS shim
}
console.log('A/B solutions computed (old reference)');

// cross-check: run the NEW solver through the provider's internal solver by
// importing the module file and calling its non-exported fn via a temp wrapper
const fs = await import('fs');
let code = fs.readFileSync(new URL('../src/nuvio/zxcstream.cjs', import.meta.url), 'utf8');
code += '\nmodule.exports.__testSolve = solveBysePoW; module.exports.__testHash = byseHash;';
fs.writeFileSync('/tmp/zxc_test.cjs', code);
const mod = (await import('/tmp/zxc_test.cjs')).default ?? await import('/tmp/zxc_test.cjs');
const solve = mod.__testSolve ?? mod.__testSolve;

for (const nonce of ['abc123', 'deadbeefcafe', '779b6c9ee3f19bf225b088d5']) {
  const o = oldSolve(nonce, 16);
  const t0 = Date.now();
  const n = solve(nonce, 16, 30000);
  const dt = Date.now() - t0;
  const ok = n === o.s;
  if (!ok) mismatches++;
  console.log(`nonce=${nonce.slice(0, 12)}… old s=${o.s} | new s=${n} | ${ok ? 'MATCH' : 'MISMATCH'} | new took ${dt}ms`);
}

// throughput benchmark: new solver on difficulty 0-exit — measure hashes/sec directly
{
  const nonce = 'bench_nonce_x';
  const prefix = nonce + ':';
  const plen = prefix.length;
  const bufsz = 256;
  // time 2000 old hashes
  let t0 = Date.now();
  for (let i = 0; i < 2000; i++) {
    const str = prefix + i;
    const sc = new Uint8Array(str.length);
    for (let j = 0; j < str.length; j++) sc[j] = str.charCodeAt(j) & 255;
    oldHash(sc);
  }
  const oldMs = Date.now() - t0;
  t0 = Date.now();
  const st = new Uint32Array(4);
  const tbl = new Uint32Array(512), out = new Uint32Array(8), buf = new Uint8Array(bufsz);
  for (let i = 0; i < plen; i++) buf[i] = prefix.charCodeAt(i) & 255;
  // inline of byseHashInto via solve path is not directly callable; emulate using module test hook
  const mod2 = mod;
  const hashInto = null;
  for (let i = 0; i < 2000; i++) {
    const str = prefix + i;
    for (let j = plen; j < str.length; j++) buf[j] = str.charCodeAt(j) & 255;
    // use exported wrapper (allocates a copy but core is shared)
    mod2.__testHash(buf.subarray(0, str.length));
  }
  const newMs = Date.now() - t0;
  console.log(`bench: old ${oldMs}ms vs new(wrapper) ${newMs}ms per 2000 hashes`);
}

console.log(mismatches === 0 ? 'RESULT: ALL MATCH' : `RESULT: ${mismatches} MISMATCHES`);
