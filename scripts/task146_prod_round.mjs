#!/usr/bin/env node
// Task 146 evidence: prod stream round for Infinity Castle (tt32820897, movie)
// Dumps per-source card counts + flags suspicious cards (pixeldrain, hubcloud, etc.)
const BASE = process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com';
const id = process.argv[2] || 'tt32820897';
const type = process.argv[3] || 'movie';

const res = await fetch(`${BASE}/stream/${type}/${id}.json`, { headers: { accept: 'application/json' } });
const j = await res.json();
const streams = j.streams || [];
console.log(`PROD ${type}/${id}: HTTP ${res.status}, ${streams.length} cards\n`);

const bySource = new Map();
for (const s of streams) {
  // card title lines: first line usually "SourceName\nquality..."
  const title = (s.title || s.name || '').split('\n')[0].trim();
  const src = s._sourceName || title || 'unknown';
  if (!bySource.has(src)) bySource.set(src, []);
  bySource.get(src).push(s);
}
for (const [src, cards] of [...bySource.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`${src.padEnd(28)} ${cards.length} cards`);
}

console.log('\n--- URL hosts per card (first 3 lines of title + url host) ---');
for (const s of streams) {
  const url = s.url || s.externalUrl || '';
  let host = '';
  try { host = new URL(url).hostname; } catch {}
  const t1 = (s.title || '').split('\n').slice(0, 2).join(' | ').replace(/\n/g, ' ');
  console.log(`[${(s._sourceName || '?').padEnd(18)}] ${host.padEnd(34)} ${t1.slice(0, 90)}`);
}
console.log('\n--- subtitle-bearing cards:', streams.filter(s => s.subtitles?.length).length);
