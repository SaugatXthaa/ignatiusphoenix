#!/usr/bin/env node
// Task 528 evidence dump: full wire census of live production for a title.
// Per card: name, title, description, behaviorHints{filename,videoSize,indexer,...}
// Usage: node scripts/task528_wire_dump.mjs <path> [outFile]
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const path = process.argv[2] || '/stream/movie/tt27419466.json';
const out = process.argv[3];

const res = await fetch(BASE + path, { headers: { accept: 'application/json' } });
const text = await res.text();
let json;
try { json = JSON.parse(text); } catch { console.error('NON-JSON', res.status, text.slice(0, 300)); process.exit(1); }
const streams = json.streams || [];
console.error(`HTTP ${res.status} · ${streams.length} cards · cache-control=${res.headers.get('cache-control')} cf=${res.headers.get('cf-cache-status')}`);

if (out) await import('node:fs').then(fs => fs.writeFileSync(out, JSON.stringify(json, null, 2)));

const f = (v) => v === undefined || v === null ? '∅' : String(v);
streams.forEach((s, i) => {
  const bh = s.behaviorHints || {};
  const desc = f(s.description);
  const line = [
    `#${String(i).padStart(3)}`,
    `src=${f(bh.indexer)}`,
    `size=${f(bh.videoSize)}`,
    `fn=${f(bh.filename)}`,
    `descLen=${desc === '∅' ? '∅' : desc.length}`,
    `name=${f(s.name).slice(0, 60)}`,
    `title=${f(s.title).slice(0, 60)}`,
  ].join(' | ');
  console.log(line);
});
