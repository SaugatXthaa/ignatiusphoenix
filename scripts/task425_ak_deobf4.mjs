// Task 425 — allarknow deobfuscator v4: general wrapper-graph inlining.
// Handles NESTED accessors (C6 → a0C3 → a0e) and arbitrary 2-param wrapper
// forms `function NAME(p1,p2){return TGT(E1,E2);}` resolved recursively down
// to the real base accessor a0e(V,e) → rotated[V-OFFSET].
// Usage: node /home/z/my-project/scripts/ak_deobf4.mjs <in.js> <out.js>
import { readFileSync, writeFileSync } from 'node:fs';

const [inPath, outPath] = process.argv.slice(2);
const src = readFileSync(inPath, 'utf8');

// ── prelude (a0V array + a0e accessor + rotation IIFE) — execute for real ──
const arrFnStart = src.indexOf('function a0V()');
const a0vEnd = src.indexOf('return a0V();}', arrFnStart) + 'return a0V();}'.length;
const a0vBody = src.slice(arrFnStart, a0vEnd);
const accM = src.match(/function a0e\(([A-Za-z0-9]+),[A-Za-z0-9]+\)\{\1=\1-\(([^;]+)\);var ([A-Za-z0-9_]+)=a0V\(\);var ([A-Za-z0-9_]+)=\3\[\1\];return \4;\}/);
if (!accM) throw new Error('a0e not found');
const accBody = accM[0], offExpr = accM[2];
const iifeStart = src.indexOf('(function(', a0vEnd);
const anchor = src.indexOf('(a0V,', iifeStart);
const iifeEnd = src.indexOf('));', anchor) + 3;
const iifeBody = src.slice(iifeStart, iifeEnd);
const rotated = new Function(`${a0vBody}\n${accBody}\n${iifeBody}\nreturn a0V();`)();
const OFFSET = new Function(`return (${offExpr});`)();
console.log('array:', rotated.length, 'offset:', OFFSET);

// ── collect every 2-param function returning a call: NAME(p1,p2){return TGT(E1,E2);} ──
const fnRe = /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9]+),([A-Za-z0-9]+)\)\{return ([A-Za-z0-9_$]+)\(([^;]+)\);\}/g;
const fns = new Map();
let fm;
while ((fm = fnRe.exec(src)) !== null) {
  const [, name, p1, p2, tgt, argsRaw] = fm;
  if (!fns.has(name)) fns.set(name, { p1, p2, tgt, argsRaw });
}
console.log('2-param fns:', fns.size);

// split E1,E2 at top-level comma
function splitArgs(raw) {
  let d = 0, inStr = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (inStr) { if (c === '\\') i++; else if (c === inStr) inStr = null; continue; }
    if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
    if (c === '(' || c === '[') d++;
    else if (c === ')' || c === ']') d--;
    else if (c === ',' && d === 0) return [raw.slice(0, i), raw.slice(i + 1)];
  }
  return [raw, null];
}

const BASE = 'a0e';
let depth = 0;
function resolve(name, a, b) {
  if (depth++ > 16) throw new Error('too deep at ' + name);
  try {
    const f = fns.get(name);
    if (!f) throw new Error('no fn ' + name);
    const [e1, e2] = splitArgs(f.argsRaw);
    // evaluate the arg expressions with the WRAPPER'S OWN formal param names —
    // obfuscator renames params per scope (V,e / e,V / others), so positional
    // (a,b) binds to f.p1,f.p2, not to the literal names in the expression.
    const ev = (expr, av, bv) => new Function(f.p1, f.p2, `return (${expr});`)(av, bv);
    const v1 = ev(e1, a, b);
    if (f.tgt === BASE) {
      const s = rotated[v1 - OFFSET];
      if (typeof s !== 'string') throw new Error(`${name}(${a},${b}) idx ${v1 - OFFSET} ${typeof s}`);
      return s;
    }
    const v2 = e2 === null ? undefined : ev(e2, a, b);
    return resolve(f.tgt, v1, v2);
  } finally { depth--; }
}

// ── inline all resolvable call sites ──
// NOTE: this sandbox's Node build mis-parses NEGATIVE hex strings through
// Number() (Number("-0x113") → NaN while parseInt("-0x113",16) → -275 and
// positive hex is fine) — every literal goes through parseNum for that reason.
const parseNum = (s) => /^-?0x/i.test(s) ? parseInt(s, 16) : Number(s);
const names = [...fns.keys()].map((n) => n.replace(/\$/g, '\\$')).join('|');
const callRe = new RegExp(`\\b(${names})\\((-?(?:0x[0-9a-fA-F]+|\\d+)),-?(?:0x[0-9a-fA-F]+|\\d+)\\)`, 'g');
let inlined = 0, kept = 0; const keptSamples = [];
let result = src.replace(callRe, (full, name, aStr) => {
  const bM = full.match(/,(-?(?:0x[0-9a-fA-F]+|\d+))\)$/);
  const a = parseNum(aStr), b = bM ? parseNum(bM[1]) : 0;
  try { const s = resolve(name, a, b); inlined++; return JSON.stringify(s); }
  catch (e) { kept++; if (keptSamples.length < 8) keptSamples.push(full + ' :: ' + e.message); return full; }
});
console.log('inlined:', inlined, 'kept:', kept);
keptSamples.forEach((s) => console.log('  KEPT:', s.slice(0, 140)));
result = result.replace(a0vBody, '/*prelude a0V*/').replace(accBody, '/*prelude a0e*/').replace(iifeBody, '/*prelude iife*/');
writeFileSync(outPath, result);
console.log('wrote', outPath, result.length, 'chars');
