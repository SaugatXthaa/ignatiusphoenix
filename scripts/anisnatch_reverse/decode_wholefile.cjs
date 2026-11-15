// Decode ANY obfuscator.io-style file by instrumenting accessor functions
// at runtime (handles RC4/base64 memo variants, multiple IIFE scopes).
// Usage: node decode_wholefile.cjs <input.js> <output.pretty.js>

const fs = require('fs');
const vm = require('vm');

const inPath = process.argv[2];
const outPath = process.argv[3];
if (!inPath || !outPath) { console.error('usage: node decode_wholefile.cjs <in.js> <out.js>'); process.exit(1); }

let src = fs.readFileSync(inPath, 'utf8');

// Instrument every accessor-shaped function so its first call registers it globally.
//   function _0xN(a,b){a=a-0xNN;...  ->  function _0xN(a,b){globalThis.__acc=globalThis.__acc||_0xN;a=a-0xNN;...
const instrRe = /function (_0x[0-9a-fA-F]+)\((_0x[0-9a-fA-F]+),(_0x[0-9a-fA-F]+)\)\{(\2)=(\2)-(0x[0-9a-fA-F]+);/g;
let n = 0;
src.replace(instrRe, (whole, fname, a, b, a2, a3, off) => { n++; return whole; });
console.error('[dec] instrumentable accessor(s): %d', n);

const sandbox = { console, globalThis: null };
sandbox.window = sandbox;
sandbox.self = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
try {
  vm.runInContext(
    src.replace(instrRe, (whole, fname, a, b, a2, a3, off) =>
      `function ${fname}(${a},${b}){globalThis.__accs=globalThis.__accs||{};globalThis.__accs['${fname}']=${fname};${a2}=${a2}-${off};`),
    sandbox, { timeout: 20000 });
} catch (e) {
  console.error('[dec] file run threw (continuing):', e.message);
}
const accs = sandbox.__accs || {};
const accNames = Object.keys(accs);
console.error('[dec] accessors found: %j', accNames);
if (accNames.length === 0) { console.error('[dec] no accessors registered'); process.exit(2); }
const decFn = accs[accNames[0]];

// Replace call sites: only for identifiers that were assigned from an accessor alias chain.
// Heuristic: gather candidate alias names = identifiers that appear as callee `NAME(0x..)` AND are defined via `NAME=_0x..` or `var NAME=_0x..` chains.
const aliasMap = {};
for (const an of accNames) aliasMap[an] = true;
let changed = true;
while (changed) {
  changed = false;
  const re = /(var |let |const |[,;(])\s*(_0x[0-9a-fA-F]+)\s*=\s*(_0x[0-9a-fA-F]+)\b/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    if (aliasMap[m[3]] && !aliasMap[m[2]]) { aliasMap[m[2]] = true; changed = true; }
  }
}
const aliasSrc = Object.keys(aliasMap).join('|');
const callRe2 = new RegExp('(' + aliasSrc + ')\\((0x[0-9a-fA-F]+)\\)', 'g');
let count = 0;
const out = src.replace(callRe2, (whole, alias, hex) => {
  let v;
  try { v = decFn(parseInt(hex, 16)); } catch (e) { return whole; }
  if (typeof v !== 'string') return whole;
  count++;
  return JSON.stringify(v);
});
console.error('[dec] replaced %d call sites', count);

const pretty = out.replace(/\{/g, '{\n').replace(/\}/g, '\n}\n').replace(/;/g, ';\n');
fs.writeFileSync(outPath, pretty);
console.error('[dec] wrote %s (%d chars)', outPath, pretty.length);
