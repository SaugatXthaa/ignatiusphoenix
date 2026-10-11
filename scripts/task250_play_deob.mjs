// Task 250 — decode the play.anikototv.com/watch obfuscated player block.
// Method: extract the string array + implement its own base64→RC4 decoder,
// then substitute every _0xNAME(NUM,"KEY") call with the decoded literal.
import fs from 'fs';

const html = fs.readFileSync('/home/z/my-project/phoenix-analysis/scripts/task250_play_page.html', 'utf8');

// 1. string array
const iArr = html.indexOf('function _0x1b29');
const arrStart = html.indexOf('[', iArr);
const arrEnd = html.indexOf(']', arrStart);
const arr = eval(html.slice(arrStart, arrEnd + 1));

// 2. their decoder: base64-decode then RC4(key) — replicated 1:1
function b64d(e) {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';
  let t = '', n = '';
  for (let o = 0, i, r, s = 0; r = e.charAt(s++); ~r && (i = o % 4 ? i * 64 + r : r, o++ % 4) ? t += String.fromCharCode(255 & i >> (-2 * o & 6)) : 0) r = chars.indexOf(r);
  for (let e = 0, s = t.length; e < s; e++) n += '%' + ('00' + t.charCodeAt(e).toString(16)).slice(-2);
  return decodeURIComponent(n);
}
function rc4(key, text) {
  let s = [], o = 0, i, r = '';
  e2: for (let n = 0; n < 256; n++) s[n] = n;
  for (let n = 0; n < 256; n++) { o = (o + s[n] + key.charCodeAt(n % key.length)) % 256; i = s[n]; s[n] = s[o]; s[o] = i; }
  n: o = 0;
  for (let t = 0, n = 0; t < text.length; t++) {
    n = (n + 1) % 256; o = (o + s[n]) % 256; i = s[n]; s[n] = s[o]; s[o] = i;
    r += String.fromCharCode(text.charCodeAt(t) ^ s[(s[n] + s[o]) % 256]);
  }
  return r;
}
const dec = (idx, key) => rc4(key, b64d(arr[idx - 217]));

// 2b. array-rotation replay: the IIFE rotates the array until the checksum
// equals 918130 — decode ONLY works on the rotated array.
{
  const chk = () =>
    -parseInt(dec(272, 'vf0E')) / 1 + parseInt(dec(261, 'PG[6')) / 2 + parseInt(dec(363, '8]Rt')) / 3 +
    -parseInt(dec(286, 'o2OD')) / 4 * (-parseInt(dec(349, 'rsF4')) / 5) +
    -parseInt(dec(379, '*4yw')) / 6 * (-parseInt(dec(377, ')#PP')) / 7) +
    parseInt(dec(333, 'US(C')) / 8 * (-parseInt(dec(358, '5yjZ')) / 9) +
    -parseInt(dec(318, 'GN]h')) / 10 * (-parseInt(dec(356, '@%K6')) / 11);
  let rotations = 0;
  for (; rotations < arr.length * 2; rotations++) {
    let ok = false;
    try { ok = chk() === 918130; } catch { ok = false; }
    if (ok) break;
    arr.push(arr.shift());
  }
  console.log('rotations applied:', rotations);
}

// 3. extract the big inline block
const blocks = [];
let i = 0;
while ((i = html.indexOf('<script', i)) >= 0) {
  const close = html.indexOf('</script>', i);
  if (close < 0) break;
  const openEnd = html.indexOf('>', i);
  if (!/src=/.test(html.slice(i, openEnd))) {
    const inner = html.slice(openEnd + 1, close);
    if (inner.includes('_0x1b29')) blocks.push(inner);
  }
  i = close + 9;
}
const block = blocks[0];
console.log('block len:', block.length);

// 4. substitute decoder calls. Patterns: ANY-alias(NUM,"KEY") where NUM is a
// valid array index — decoder aliases include _0xNNN, t, n, e etc.
const out = block.replace(/\b[_$a-zA-Z][\w$]*\((\d{2,3}),"((?:[^"\\]|\\.)*)"\)/g, (m, num, key) => {
  const idx = parseInt(num, 10);
  if (idx < 217 || idx - 217 >= arr.length) return m;
  try {
    const v = dec(idx, key);
    if (typeof v !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) return m;
    return JSON.stringify(v);
  } catch (e) { return m; }
});
fs.writeFileSync('/home/z/my-project/phoenix-analysis/scripts/task250_play_decoded.js', out);

// 5. quick readability check
const readable = (out.match(/"[^"]{4,60}"/g) || []).slice(0, 80);
console.log('sample decoded literals:');
for (const r of readable) console.log(' ', r);
