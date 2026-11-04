#!/usr/bin/env node
// Task 460/G: 2peckle multi-title production verification (read-only).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const TITLES = [
  ['tt3521164', 'Moana 2016'],
  ['tt15239678', 'Dune Part Two'],
  ['tt0816692', 'Interstellar'],
  ['tt1517268', 'Barbie'],
  ['tt15398776', 'Oppenheimer'],
  ['tt27419466', 'Moana 2026'],
];
for (const [id, label] of TITLES) {
  try {
    const r = await fetch(`${BASE}/debug/source/peckle?id=${id}&type=movie&wait=3000`, { signal: AbortSignal.timeout(90000) });
    const j = await r.json();
    const cards = j.results || [];
    const heights = cards.map(c => c.meta?.height).filter(Boolean);
    const has4k = heights.includes(2160);
    const bytes = cards.map(c => c.meta?.bytes).filter(Boolean);
    const br = cards.map(c => c.meta?.bitrateEstimate || c.meta?.bandwidth).filter(Boolean);
    console.log(`${label} (${id}): count=${j.count} heights=[${[...new Set(heights)].join(',')}] 4k=${has4k ? 'YES' : 'no'} bytes=${bytes.length ? Math.round(Math.max(...bytes) / 1e9 * 10) / 10 + 'GB max' : '-'} bitrate=${br.length ? Math.round(Math.max(...br) / 1e6) + 'Mbps max' : '-'}`);
  } catch (e) {
    console.log(`${label} (${id}): ERROR ${e.message}`);
  }
}
