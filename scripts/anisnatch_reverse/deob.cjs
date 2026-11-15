// Deobfuscator for AniSnatch main.min.js (obfuscator.io pattern)
// Usage: node deob.js <input.min.js> <output.pretty.js>
// Executes the string-table rotation IIFE in a sandbox, then rewrites
// every accessor-alias call `_0xNAME(0xHEX)` into a decoded string literal.

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const inPath = process.argv[2];
const outPath = process.argv[3];
if (!inPath || !outPath) {
  console.error('usage: node deob.js <input.min.js> <output.pretty.js>');
  process.exit(1);
}

const src = fs.readFileSync(inPath, 'utf8');

// 1. Locate the accessor definition. Strict pattern first, then generic fallback:
//    function _0xNAME(_0xa,_0xb){_0xa=_0xa-0xNN;const/let/var _0xc=_0xARRFN();...}
let accMatch = /function (_0x[0-9a-f]+)\((_0x[0-9a-f]+),(_0x[0-9a-f]+)\)\{\2=\2-(0x[0-9a-f]+);var (_0x[0-9a-f]+)=(_0x[0-9a-f]+)\(\);(?:var (_0x[0-9a-f]+)=\5\[\2\];return \7;|return \5\[\2\];)\};?/.exec(src);
let accName = null, offset = 0, arrFnName = null;
if (accMatch) {
  accName = accMatch[1];
  offset = parseInt(accMatch[4], 16);
  arrFnName = accMatch[6];
} else {
  // fallback: any accessor-shaped function head, then infer array fn from body
  const headRe = /function (_0x[0-9a-f]+)\((_0x[0-9a-f]+),(_0x[0-9a-f]+)\)\{\2=\2-(0x[0-9a-f]+);/g;
  let hm;
  while ((hm = headRe.exec(src)) !== null) {
    const start = hm.index;
    const end = braceMatch(src, src.indexOf('{', start));
    const body = src.slice(start, end + 1);
    const arrCall = body.match(/(_0x[0-9a-f]+)\(\);/);
    if (arrCall) { accName = hm[1]; offset = parseInt(hm[4], 16); arrFnName = arrCall[1]; accMatch = { index: start }; break; }
  }
  if (!accMatch) { console.error('accessor not found'); process.exit(1); }
}
console.error('[deob] acc=%s off=%s arr=%s', accName, '0x' + offset.toString(16), arrFnName);

// Extract full accessor source (brace match from its start)
function braceMatch(s, startIdx) {
  let d = 0;
  for (let k = startIdx; k < s.length; k++) {
    if (s[k] === '{') d++;
    else if (s[k] === '}') { d--; if (d === 0) return k; }
  }
  return -1;
}
const accStart = accMatch.index;
const accEnd = braceMatch(src, src.indexOf('{', accStart));
const accSrc = src.slice(accStart, accEnd + 1);

// 2. Locate the string-array function: function _0xARRFN(){var _0xa=[...];_0xARRFN=function(){return _0xa;};return _0xARRFN();}
const arrDeclIdx = src.indexOf('function ' + arrFnName + '(){');
if (arrDeclIdx < 0) { console.error('array fn not found'); process.exit(1); }
const arrEnd = braceMatch(src, src.indexOf('{', arrDeclIdx));
const arrSrc = src.slice(arrDeclIdx, arrEnd + 1);

// 3. Locate the rotation IIFE: (function(...){...}(ARRFN,0xNNN[,0xNNN]));
const iifeStart = src.indexOf('(function(');
const anchorA = '(' + arrFnName + ',0x';
const anchorB = '(' + arrFnName + '(),0x';
const anchorC = '(' + arrFnName + ', "0x';
let iifeCallIdx = src.indexOf(anchorA);
if (iifeCallIdx < 0) iifeCallIdx = src.indexOf(anchorB);
if (iifeCallIdx < 0) iifeCallIdx = src.indexOf(anchorC);
if (iifeCallIdx < 0) { console.error('rotation iife not found'); process.exit(1); }
const iifeEnd = src.indexOf(');', iifeCallIdx) + 1;
const iifeSrc = src.slice(iifeStart, iifeEnd);

// 4. Execute table + accessor + rotation in a sandbox
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(arrSrc + '\n' + accSrc + '\n' + iifeSrc + '\nthis.__dec = ' + accName + ';', sandbox, { timeout: 10000 });
const dec = sandbox.__dec;

// Sanity: decode a few known offsets
console.error('[deob] accessor=%s offset=%s arrayFn=%s', accName, '0x' + offset.toString(16), arrFnName);
console.error('[deob] sample 0xac=%j  0x2f3=%j', dec(0xac), dec(0x2f3));

// 5. Collect accessor aliases:
//    a) var _0xX=_0xACC ; _0xX=_0xACC
//    b) chained: var _0xX=_0xY where _0xY already known
const aliases = new Set([accName]);
let changed = true;
while (changed) {
  changed = false;
  const assignRe = /(var\s+)?(_0x[0-9a-f]+)=(_0x[0-9a-f]+)(?=[,;)\]])/g;
  let m;
  while ((m = assignRe.exec(src)) !== null) {
    const lhs = m[2], rhs = m[3];
    if (aliases.has(rhs) && !aliases.has(lhs)) { aliases.add(lhs); changed = true; }
  }
}
console.error('[deob] aliases found: %d', aliases.size);

// 6. Replace alias(0xHH) call sites with decoded string literals.
//    Two-arg calls alias(0xHH, _0xW) exist too in obfuscator output when
//    per-call keys are used; here accessor ignores arg2, so keep only arg1.
const aliasSrc = [...aliases].join('|');
const callRe = new RegExp('(' + aliasSrc + ')\\((0x[0-9a-fA-F]+)\\)', 'g');
let replaced = 0;
const out = src.replace(callRe, (whole, alias, hex) => {
  const idx = parseInt(hex, 16);
  let val;
  try { val = dec(idx); } catch (e) { return whole; }
  if (val === undefined) return whole;
  replaced++;
  return JSON.stringify(val);
});
console.error('[deob] replaced %d call sites', replaced);

// 7. Rough beautify: newline after ; and around braces
const pretty = out
  .replace(/\{/g, '{\n')
  .replace(/\}/g, '\n}\n')
  .replace(/;/g, ';\n');

fs.writeFileSync(outPath, pretty);
console.error('[deob] wrote %s (%d chars)', outPath, pretty.length);
