#!/usr/bin/env node
// Task 528: per-source enriched-metadata census on live production.
// For each card-delivering source: count, bytes/videoSize coverage,
// releaseName/filename coverage, server-identity inputs, self-host URL class.
// Usage: node scripts/task528_source_census.mjs <streamPath> [title]
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const path = process.argv[2] || '/stream/movie/tt27419466.json';

const res = await fetch(BASE + path, { headers: { accept: 'application/json' } });
const json = await res.json();
const streams = json.streams || [];
const SELF_HOST_RE = /ignatiusphoenix-7u20\.onrender\.com/;

const bySrc = new Map();
for (const s of streams) {
  const id = s._src || 'unknown';
  if (!bySrc.has(id)) bySrc.set(id, []);
  bySrc.get(id).push(s);
}

console.log(`TOTAL ${streams.length} cards from ${bySrc.size} sources · ${path}\n`);
for (const [id, cards] of [...bySrc.entries()].sort((a, b) => b[1].length - a[1].length)) {
  const n = cards.length;
  const withSize = cards.filter(s => (s.behaviorHints?.videoSize ?? 0) > 0).length;
  const withFn = cards.filter(s => !!s.behaviorHints?.filename).length;
  const withDesc = cards.filter(s => !!s.description).length;
  const selfHost = cards.filter(s => SELF_HOST_RE.test(s.url || '') && !/\/(proxy|range-proxy)\?/.test(s.url || '')).length;
  const idxVals = [...new Set(cards.map(s => s.behaviorHints?.indexer || '∅'))];
  // releaseName presence is not on the wire; use title richness as proxy
  console.log(`── ${id}: ${n} cards | videoSize ${withSize}/${n} | filename ${withFn}/${n} | description ${withDesc}/${n} | self-host /dl-class URLs ${selfHost}/${n}`);
  console.log(`   indexers: ${idxVals.join(', ')}`);
  const sample = cards.find(s => (s.behaviorHints?.videoSize ?? 0) > 0) || cards[0];
  if (sample) {
    console.log(`   sample name: ${String(sample.name).slice(0, 70)}`);
    console.log(`   sample title L1: ${String(sample.title || '').split('\n')[0].slice(0, 90)}`);
    console.log(`   sample fn: ${String(sample.behaviorHints?.filename || '∅').slice(0, 90)}`);
  }
}
