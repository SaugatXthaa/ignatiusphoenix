#!/usr/bin/env node
// Task 528: per-source /debug/source meta census — does each source carry
// enriched metadata (bytes / releaseName / filename / server inputs)?
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const SOURCES = process.argv.slice(2);
const TYPE = process.env.T528_TYPE || 'movie';
const ID = process.env.T528_ID || 'tt27419466';

for (const sid of SOURCES) {
  const url = `${BASE}/debug/source/${sid}?type=${TYPE}&id=${ID}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
    const j = await res.json();
    const results = j.results || [];
    console.log(`\n=== ${sid}: ${results.length} results (${j.durationMs}ms) ===`);
    for (const r of results.slice(0, 6)) {
      const m = r.meta || {};
      const u = String(r.url || '');
      const selfHost = /ignatiusphoenix-7u20\.onrender\.com\/(?!proxy\?|range-proxy\?)/.test(u);
      console.log(`  · ${m.height || '?'}p | bytes=${m.bytes ?? '∅'} | releaseName=${m.releaseName ? String(m.releaseName).slice(0, 60) : '∅'}`);
      console.log(`    title=${String(m.title || '∅').slice(0, 80)}`);
      console.log(`    serverName=${m.serverName ?? '∅'} subSource=${m.subSource ?? '∅'} extractorLabel=${m.extractorLabel ?? '∅'} provider=${m.provider ?? '∅'} | selfHost=${selfHost} | fmt=${r.format}`);
    }
  } catch (e) {
    console.log(`\n=== ${sid}: PROBE FAILED ${e.message} ===`);
  }
}
