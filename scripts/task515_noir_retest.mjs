#!/usr/bin/env node
// Task 515 — deterministic-vs-flaky retest: two FRESH noir formatter censuses
// (distinct max_timeout -> distinct config identity -> distinct SWR/hydration
// buckets). If enrichment flaps between fresh rounds, the live path is
// lossy; if it is stable, the earlier empty census was a cache artifact.

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const NAME = 'N|{addon.name}|{stream.title}';
const DESC =
  'V=[{stream.visualTags::join(\',\')}] A=[{stream.audioTags::join(\',\')}] ' +
  'C=[{stream.audioChannels::join(\',\')}] L=[{stream.languages::join(\',\')}] ' +
  'F=[{stream.filename}] N=[{stream.network}] ST=[{stream.specialTags}] ' +
  'B=[{stream.badges}] E=[{stream.encode}] Q=[{stream.quality}] RG=[{stream.releaseGroup}]';

async function probe(tag, maxTimeout) {
  const q = `?max_timeout=${maxTimeout}&formatter_name=${encodeURIComponent(NAME)}&formatter_description=${encodeURIComponent(DESC)}`;
  const url = `${BASE}/stream/series/tt30460310:1:1.json${q}`;
  const t0 = Date.now();
  const res = await fetch(url);
  const j = await res.json().catch(() => ({}));
  const streams = Array.isArray(j.streams) ? j.streams : [];
  const fk = streams.filter((s) => s._src === 'fourkhdhubone');
  let enriched = 0, plain = 0;
  for (const s of fk) {
    const d = String(s.title || '');
    const has = /V=\[[^\]]+\]/.test(d) || /A=\[[^\]]+\]/.test(d) || /ST=\[[^\]]+\]/.test(d);
    if (has) enriched++; else plain++;
  }
  console.log(`[${tag}] total=${streams.length} fourkhdhubone=${fk.length} enriched=${enriched} plain=${plain} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  for (const s of fk.slice(0, 3)) console.log('   ', String(s.title || '').replace(/\n/g, ' | ').slice(0, 220));
}

await probe('fresh-A (mt45)', 45);
await new Promise((r) => setTimeout(r, 3000));
await probe('fresh-B (mt44)', 44);
console.log('done');
