// Dump the deobfuscated string table of ajax.min.js v1.4.8 (indices 257..470)
// RE artifact for the anisnatch v1.4.8 protocol dive (Task 573).
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/ajax.min.v148.js', 'utf8');

// Carve the three self-contained pieces from the minified bundle:
//   1. function a() — the raw string table (rotated in place by the IIFE)
//   2. function p(r,e) — table accessor: a()[r - 257]
//   3. the leading !function(){...}(); rotation IIFE that shifts the table
//      until its checksum gate (580455 === ...) passes
const pStart = src.indexOf('function p(');
const aStart = src.indexOf('function a()');
const iifeStart = src.indexOf('!function()');
const iifeEnd = src.indexOf('}();', iifeStart) + 4;
const iife = src.slice(iifeStart, iifeEnd);
// a() ends with its self-replacing return; p() precedes a() in this bundle
const aEnd = src.indexOf('})()}', aStart) + 5;
const aFn = src.slice(aStart, aEnd);
const pFn = src.slice(pStart, aStart);

const vm = require('vm');
const ctx = { parseInt };
vm.createContext(ctx);
vm.runInContext(aFn + '\n' + pFn + '\n' + iife, ctx);
const rows = JSON.parse(vm.runInContext(
  'JSON.stringify(Array.from({length: 214}, (_, k) => [k + 257, p(k + 257)]))', ctx));
for (const [idx, s] of rows) console.log(idx, JSON.stringify(s));
