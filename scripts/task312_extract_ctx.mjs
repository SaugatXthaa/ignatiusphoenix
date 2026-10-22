// Task 312 — extract the proxy/m3u8/workers.dev contexts from the mined JSON into a readable file.
import fs from 'fs';

const j = JSON.parse(fs.readFileSync('/tmp/task312_constants.json', 'utf8'));
const want = [
  'Dibo53rH.js :: proxy', 'Dibo53rH.js :: m3u8',
  'DPaHDxZ3.js :: proxy', 'DPaHDxZ3.js :: m3u8', 'DPaHDxZ3.js :: workers.dev', 'DPaHDxZ3.js :: backend.cinecat',
  'Qz09uYWU.js :: _pk', 'Qz09uYWU.js :: m3u8', 'Qz09uYWU.js :: proxy',
  'BRKAsC25.js :: proxy', 'BRKAsC25.js :: m3u8',
  'BpaIgoJf.js :: mount',
];
const lines = [];
for (const k of want) {
  const e = j[k];
  if (!e) { lines.push(`\n##### ${k}: ABSENT`); continue; }
  lines.push(`\n##### ${k} (${e.hits} hits) #####`);
  e.contexts.forEach((c, idx) => lines.push(`--- ctx ${idx + 1} ---\n${c.replace(/\s+/g, ' ').slice(0, 760)}`));
}
fs.writeFileSync('/tmp/task312_proxy_contexts.txt', lines.join('\n'));
console.log('bytes:', fs.statSync('/tmp/task312_proxy_contexts.txt').size);
