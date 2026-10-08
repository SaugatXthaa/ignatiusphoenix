#!/usr/bin/env node
// Task 220 — decode stellar.gdn player chunk string tables (c/f + their arrays).
'use strict';
const fs = require('fs');

function makeDecoder(arr, offset) {
  const table = () => arr;
  const fn = function (e) {
    e -= offset;
    let i = table()[e];
    if (!fn.gJrbRA) {
      fn.EIqzVS = function (e) {
        let t = '', s = '';
        const alpha = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';
        for (let s2 = 0, i2, r, l = 0; (r = e.charAt(l++)); ~r && ((i2 = s2 % 4 ? 64 * i2 + r : r), s2++ % 4) && (t += String.fromCharCode(255 & i2 >> (-2 * s2 & 6)))) {
          r = alpha.indexOf(r);
        }
        for (let e2 = 0, t2 = t.length; e2 < t2; e2++) {
          s += '%' + ('00' + t.charCodeAt(e2).toString(16)).slice(-2);
        }
        return decodeURIComponent(s);
      };
      fn.bHSniL = {}; fn.gJrbRA = true;
    }
    let r = table()[0];
    if (fn.FdEfSf !== r) { fn.bHSniL = {}; fn.FdEfSf = r; }
    let l = fn.bHSniL[e];
    return void 0 === l ? (i = fn.EIqzVS(i), fn.bHSniL[e] = i) : (i = l), i;
  };
  return fn;
}

const src = fs.readFileSync('/tmp/stellar_re/m_1lgenmagvx7fe.js', 'utf8');

// Pull all array-literal string tables + their decoder offsets.
// Pattern: function NAME(){let e=[...];return(NAME=function(){return e})()}
const re = /function (\w)\(\)\{let e=(\[[^\]]+\]);return\(\1=function\(\)\{return e\}\)\(\)\}/g;
let m;
const tables = [];
while ((m = re.exec(src)) !== null) {
  tables.push({ fn: m[1], arr: JSON.parse(m[2].replace(/'/g, '"')) });
}
console.log(`found ${tables.length} string tables`);

// Find decoder offsets: function X(e,t){e-=161;...} etc.
const offRe = /function (\w)\((\w),(\w)\)\{\2-=(\d+);/g;
const decoders = [];
while ((m = offRe.exec(src)) !== null) {
  decoders.push({ fn: m[1], off: parseInt(m[4], 10) });
}
console.log('decoders:', decoders.map(d => `${d.fn}(-${d.off})`).join(' '));

for (const d of decoders) {
  const t = tables.find(t2 => t2.fn === 'n' || t2.fn === 'b'); // arrays are named n/b in this chunk
  if (!t) continue;
  const dec = makeDecoder(t.arr, d.off);
  console.log(`\n=== table(${t.arr.length}) with decoder ${d.fn} offset ${d.off} ===`);
  for (let i = 0; i < t.arr.length; i++) {
    let v;
    try { v = dec(i + d.off); } catch (e) { v = `<err ${e.message}>`; }
    console.log(String(i + d.off).padStart(4), JSON.stringify(v));
  }
}
