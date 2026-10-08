#!/usr/bin/env node
// Task 220 — decode BOTH stellar string tables with their own rotations,
// then reconstruct the /api/r protocol (encrypt + headers + response).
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

function rotate(dec, exprSrc, tag) {
  let guard = 0;
  for (;;) {
    try {
      if (eval(exprSrc.replace(/(\w)\((\d+)\)/g, (m, fn, d) => (fn === tag ? `${tag}(${d})` : m)))) break;
    } catch (e) { /* rotate */ }
    dec.table.push(dec.table.shift());
    if (++guard > 800) { console.error(`rotation stuck for ${tag}`); break; }
  }
  return guard;
}

// loop 1: for c over table n ; loop 2: for f over table b
const loop1 = src.match(/let s=c,i=c,r=n\(\);for\(;;\)try\{if\(/);
const loop2 = src.match(/let h=f,p=b\(\);for\(;;\)try\{if\(/);

function exprAfter(match) {
  const start = match.index + match[0].length;
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (ch === '(') depth++;
    else if (ch === ')') { if (depth === 0) return src.slice(start, i); }
    else if (ch === ')') { depth--; }
  }
  return '';
}
// simpler: balanced-paren scan
function exprFrom(start) {
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (ch === '(') depth++;
    else if (ch === ')') { if (depth === 0) return src.slice(start, i); }
  }
  return '';
}
const expr1 = exprFrom(loop1.index + loop1[0].length);
const expr2 = exprFrom(loop2.index + loop2[0].length);

const c = makeDec(arr_n, 161);
const f = makeDec(arr_b, 152);

const e1 = expr1.replace(/i\((\d+)\)/g, (_, d) => `c(${d})`);
const e2 = expr2.replace(/h\((\d+)\)/g, (_, d) => `f(${d})`);
console.log('rot1:', e1.slice(0, 100));
console.log('rot2:', e2.slice(0, 100));
rotate(c, e1, 'c');
rotate(f, e2, 'f');

console.log('=== table c ===');
for (let i = 161; i < 161 + arr_n.length; i++) { let v; try { v = c(i); } catch { v = '?'; } console.log(i, JSON.stringify(v)); }
console.log('=== table f ===');
for (let i = 152; i < 152 + arr_b.length; i++) { let v; try { v = f(i); } catch { v = '?'; } console.log(i, JSON.stringify(v)); }
