#!/usr/bin/env node
// Task 220 — decode both stellar tables; rotation exprs extracted by simple span find.
'use strict';
const fs = require('fs');
const src = fs.readFileSync('/tmp/stellar_re/m_1lgenmagvx7fe.js', 'utf8');

const arr_n = JSON.parse(src.match(/function n\(\)\{let e=(\[[^\]]+\]);/)[1].replace(/'/g, '"'));
const arr_b = JSON.parse(src.match(/function b\(\)\{let e=(\[[^\]]+\]);/)[1].replace(/'/g, '"'));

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

function extractExpr(marker) {
  const i0 = src.indexOf(marker);
  if (i0 < 0) throw new Error('marker missing: ' + marker);
  const start = i0 + marker.length;
  const end = src.indexOf(')break;', start);
  return src.slice(start, end);
}

const expr1 = extractExpr('let s=c,i=c,r=n();for(;;)try{if(');
const expr2 = extractExpr('let h=f,p=b();for(;;)try{if(');
console.log('expr1:', expr1);
console.log('expr2:', expr2);

const c = makeDec(arr_n, 161);
const f = makeDec(arr_b, 152);

function rotate(dec, expr, caller) {
  const js = expr.replace(/h?\(0x/i, '(').replace(/[\w]\((\d+)\)/g, (_, d) => `${caller}(${d})`);
  let guard = 0;
  for (;;) {
    let ok = false;
    try { ok = eval(js); } catch { ok = false; }
    if (ok) break;
    dec.table.push(dec.table.shift());
    if (++guard > 800) throw new Error('stuck');
  }
  return guard;
}
console.log('rot1 done in', rotate(c, expr1, 'c'), 'turns');
console.log('rot2 done in', rotate(f, expr2, 'f'), 'turns');

console.log('=== table c ===');
for (let i = 161; i < 161 + arr_n.length; i++) { let v; try { v = c(i); } catch { v = '?'; } console.log(i, JSON.stringify(v)); }
console.log('=== table f ===');
for (let i = 152; i < 152 + arr_b.length; i++) { let v; try { v = f(i); } catch { v = '?'; } console.log(i, JSON.stringify(v)); }
