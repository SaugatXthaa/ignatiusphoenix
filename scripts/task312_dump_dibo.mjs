// Task 312 — dump Dibo53rH.js (fetchers module) with wrapped lines + locate the proxy list.
import fs from 'fs';

const SRC = '/home/z/my-project/port-wt/src/nuvio/cinecat-engine/Dibo53rH.js';
const s = fs.readFileSync(SRC, 'utf8');
console.log('file bytes:', s.length);

// wrap to 110-char lines for reading
const lines = [];
for (let i = 0; i < s.length; i += 110) lines.push(s.slice(i, i + 110));
fs.writeFileSync('/tmp/task312_dibo_wrapped.txt', lines.join('\n'));

// extract string literals that look like proxy urls / worker hosts
const lits = [...s.matchAll(/[`'"]([^`'"]{4,160})[`'"]/g)].map((m) => m[1])
  .filter((x) => /https?:\/\/|workers\.dev|proxy|m3u8/i.test(x));
fs.writeFileSync('/tmp/task312_dibo_literals.txt', [...new Set(lits)].join('\n'));
console.log('literals:', new Set(lits).size);
