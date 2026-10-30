// Task 312 — dump BRKAsC25.js (proxy lists module) + the other small shims.
import fs from 'fs';

const DIR = '/home/z/my-project/port-wt/src/nuvio/cinecat-engine';
for (const f of ['BRKAsC25.js', 'DPaHDxZ3.js', 'SifIfHy5.js', 'oqlwWhLB.js', 'Ra0EPdA8.js', 'BpaIgoJf.js']) {
  const p = `${DIR}/${f}`;
  const s = fs.readFileSync(p, 'utf8');
  const lines = [];
  for (let i = 0; i < s.length; i += 110) lines.push(s.slice(i, i + 110));
  fs.writeFileSync(`/tmp/task312_${f}.txt`, `/* ${f}: ${s.length} bytes */\n` + lines.join('\n'));
  console.log(f, s.length, 'bytes');
}
