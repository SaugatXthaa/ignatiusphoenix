// Dump decoded string table of session.js (v111601) via the rotation IIFE + accessor
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/session.v111601.js', 'utf8');

// Pieces: rotation IIFE (function(_0x3dadcd,_0x51de26){...}(_0x5951, 0x19262))
// plus function _0x3df4 + function _0x5951 (declarations, hoisted).
const rotStart = src.indexOf('(function(_0x3dadcd, _0x51de26)');
const rotEnd = src.indexOf('}(_0x5951, 0x19262)', rotStart) + '}(_0x5951, 0x19262)'.length;
const rot = src.slice(rotStart, rotEnd);
const fnStart = src.indexOf('function _0x3df4(');
let fns = src.slice(fnStart);
if (fns.endsWith('})();')) fns = fns.slice(0, -'})();'.length); // drop the outer IIFE close

const vm = require('vm');
const ctx = { parseInt, String, decodeURIComponent };
vm.createContext(ctx);
vm.runInContext(fns + '\n' + rot, ctx);
const out = [];
for (let i = 0x129; i <= 0x1ca; i++) {
  let v;
  try { v = vm.runInContext(`_0x3df4(${i})`, ctx); } catch (e) { v = 'ERR:' + e.message; }
  out.push(`0x${i.toString(16)} ${JSON.stringify(v)}`);
}
console.log(out.join('\n'));
