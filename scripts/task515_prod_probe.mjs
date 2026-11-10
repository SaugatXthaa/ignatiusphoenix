#!/usr/bin/env node
// Task 515 — production end-to-end probe: are the enriched metadata fields
// (visualTags / audioTags / audioChannels / filename / network / specialTags /
// badges / seadex / indexer) present on the REAL /stream path for the two
// titles the owner screenshotted (Moana 2026 tt27419466, Spider-Noir tt30460310)?
// Layer A = native cards (no config) -> shows what meta carried (native line-2
// specs + line-5b 📌 tags). Layer B = the SAME request through the owner's
// custom-formatter path (query config) with a compact field-ladder template
// -> shows exactly which formatter tokens render empty.

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';

const LADDER =
  'V=[{stream.visualTags::join(\'|\')}] A=[{stream.audioTags::join(\'|\')}] ' +
  'C=[{stream.audioChannels::join(\'|\')}] L=[{stream.languages::join(\'|\')}] ' +
  'F=[{stream.filename}] N=[{stream.network}] IX=[{stream.indexer}] T=[{stream.type}] ' +
  'SDX=[{stream.seadexBest}] ST=[{stream.specialTags}] B=[{stream.badges}] ' +
  'RG=[{stream.releaseGroup}] E=[{stream.encode}] Q=[{stream.quality}] ' +
  'SZ=[{stream.size}] BL=[{stream.badgeList::join(\'|\')}]';

const targets = [
  ['moana', 'movie', 'tt27419466'],
  ['noir', 'series', 'tt30460310:1:1'],
];

async function probe(label, type, id, query) {
  const url = `${BASE}/stream/${type}/${id}.json${query}`;
  const t0 = Date.now();
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  const j = await res.json().catch(() => ({}));
  const streams = Array.isArray(j.streams) ? j.streams : [];
  console.log(`\n===== ${label} (${type} ${id}) ${query ? '[formatter]' : '[native]'} -> ${streams.length} streams in ${((Date.now() - t0) / 1000).toFixed(1)}s =====`);
  const counts = {};
  const rxField = /\[(.*?)\]/g;
  for (const s of streams.slice(0, 400)) {
    const desc = String(s.title || '');
    const name = String(s.name || '');
    const m = name.match(/^N\|(.*?)\|(.*?)\|(.*?)$/);
    const pairs = [...desc.matchAll(rxField)];
    for (const p of pairs) {
      const kv = p[1].split('=');
      if (kv.length < 2) continue;
      const k = kv[0];
      const v = p[1].slice(kv[0].length + 1);
      counts[k] = counts[k] || { filled: 0, empty: 0 };
      if (v && v.trim()) counts[k].filled++; else counts[k].empty++;
    }
    if (s._src === 'fourkhdhubone' || s._src === 'cinewave' || s._src === 'katdrama') {
      console.log(`--- [${s._src}] ${name.slice(0, 80)}`);
      console.log(`    ${desc.replace(/\n/g, ' ⏎ ').slice(0, 700)}`);
    }
  }
  console.log('FIELD LADDER (filled/empty):');
  for (const [k, v] of Object.entries(counts)) console.log(`  ${k.padEnd(12)} filled=${String(v.filled).padEnd(5)} empty=${v.empty}`);
  return streams;
}

for (const [label, type, id] of targets) {
  try { await probe(label, type, id, ''); } catch (e) { console.log(`${label} NATIVE FAILED: ${e.message}`); }
  try {
    const q = `?formatter_name=${encodeURIComponent('N|{addon.name}|{stream.title}|{stream.year}')}&formatter_description=${encodeURIComponent(LADDER)}`;
    await probe(label, type, id, q);
  } catch (e) { console.log(`${label} FORMATTER FAILED: ${e.message}`); }
}
console.log('\nprobe done');
