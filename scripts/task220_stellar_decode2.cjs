#!/usr/bin/env node
// Task 220 — decode stellar chunk WITH the rotation fix applied.
'use strict';
const fs = require('fs');
const src = fs.readFileSync('/tmp/stellar_re/m_1lgenmagvx7fe.js', 'utf8');

// Extract the bootstrapping rotation loop verbatim and eval the whole obfuscated
// module in a sandbox with fetch/document stubs, then call the decoder directly.
const arr_n = JSON.parse(src.match(/function n\(\)\{let e=(\[[^\]]+\]);/)[1].replace(/'/g, '"'));
const arr_b = JSON.parse(src.match(/function b\(\)\{let e=(\[[^\]]+\]);/)[1].replace(/'/g, '"'));

// rotation loop from the module (uses c over table n)
const start = src.indexOf('let s=c,i=c,r=n();for(;;)try{if(');
if (start < 0) { console.error('rotation loop not found'); process.exit(1); }
const ifStart = start + 'let s=c,i=c,r=n();for(;;)try{if('.length;
// find the matching ")break;" — expressions use balanced parens
let depth = 0, end = -1;
for (let i = ifStart; i < src.length; i++) {
  const ch = src[i];
  if (ch === '(') depth++;
  else if (ch === ')') { if (depth === 0) { end = i; break; } depth--; }
}
if (end < 0) { console.error('expr end not found'); process.exit(1); }
const expr = src.slice(ifStart, end);
const boot = [null, expr];
console.log('rotation expr found:', expr.slice(0, 120));

function makeDec(arr, off) {
  const table = [...arr];
  const fn = function (e) {
    e -= off;
    let i = table[e];
    if (!fn.g) {
      fn.E = function (e) {
        let t = '', s = '';
        const A = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';
        for (let s2 = 0, i2, r, l = 0; (r = e.charAt(l++)); ~r && ((i2 = s2 % 4 ? 64 * i2 + r : r), s2++ % 4) && (t += String.fromCharCode(255 & i2 >> (-2 * s2 & 6)))) r = A.indexOf(r);
        for (let e2 = 0; e2 < t.length; e2++) s += '%' + ('00' + t.charCodeAt(e2).toString(16)).slice(-2);
        return decodeURIComponent(s);
      };
      fn.c = {}; fn.g = true;
    }
    let r0 = table[0];
    if (fn.F !== r0) { fn.c = {}; fn.F = r0; }
    let l = fn.c[e];
    return void 0 === l ? (i = fn.E(i), fn.c[e] = i) : (i = l), i;
  };
  fn.table = table;
  return fn;
}

const c = makeDec(arr_n, 161);
const f = makeDec(arr_b, 152);

// run the same rotation expression using eval in this scope (c + n table live)
let guard = 0;
for (;;) {
  try {
    if (eval(expr.replace(/i\((\d+)\)/g, (_, d) => `c(${d})`))) break;
  } catch (e) { /* keep rotating */ }
  c.table.push(c.table.shift());
  if (++guard > 500) { console.error('rotation stuck'); break; }
}
console.log(`table n rotated ${guard} times; expr=${expr.slice(0,80)}`);

// now dump decoded strings using the ROTATED table
console.log('=== rotated table c (n) ===');
for (let i = 161; i < 161 + arr_n.length; i++) {
  let v; try { v = c(i); } catch (e) { v = '<err>'; }
  console.log(String(i).padStart(4), JSON.stringify(v));
}
console.log('=== rotated table f (b) ===');
// b's rotation: separate loop? try same expr via f
for (let i = 152; i < 152 + arr_b.length; i++) {
  let v; try { v = f(i); } catch (e) { v = '<err>'; }
  console.log(String(i).padStart(4), JSON.stringify(v));
}
