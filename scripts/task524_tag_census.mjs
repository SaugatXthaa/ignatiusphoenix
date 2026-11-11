#!/usr/bin/env node
// Task 524 — per-source raw-meta census on production /debug/source for the
// canonical enriched-release title (Moana 2026, the owner's standing test).
// Measures, per source with results: does the wire meta carry releaseName /
// filename (the parse-only channels), and did §8c stamp specialTags/editions?
// This is the BEFORE measurement for the generic tag-pipeline fix.

const PROD = 'https://ignatiusphoenix-7u20.onrender.com';
const ID = process.argv[2] || 'tt27419466'; // Moana (2026) live-action
const TYPE = process.argv[3] || 'movie';

const SOURCES = [
  'fourkhdhubone', 'cinewave', 'antarctica', 'aether', 'atlantic', 'cinecat',
  'dexter', 'moviebox', 'vidlink2', 'verhdlink', 'streamxtv', 'nexa', 'cineby',
  'uhdmovies', 'hdhub4uv2', 'vegamoviesnew', 'moviesdrive', 'moviesmod',
  'bollyflix', 'movieshuntv2', 'peckle', 'katdrama', 'hindmovie', 'movix',
  'tenies', 'desiflix', 'cinehdplus', 'allwish', 'rogmovies', 'castle',
];

const FIELDS = ['releaseName', 'filename', 'specialTags', 'editions', 'badgeList', 'hdr', 'audioCodec'];

async function probe(src) {
  const u = `${PROD}/debug/source/${src}?type=${TYPE}&id=${encodeURIComponent(ID)}&wait=14000`;
  const t0 = Date.now();
  const r = await fetch(u, { signal: AbortSignal.timeout(90000) }).catch(() => null);
  if (!r || !r.ok) return { src, n: 0, err: r ? r.status : 'net' };
  const j = await r.json().catch(() => null);
  const results = Array.isArray(j?.results) ? j.results : [];
  const stats = { n: results.length, releaseName: 0, filename: 0, specialTags: 0, editions: 0, badgeList: 0, hdr: 0, audioCodec: 0, sampleRel: '', sampleTags: '' };
  for (const it of results) {
    const m = it?.meta || {};
    if (m.releaseName) { stats.releaseName++; if (!stats.sampleRel) stats.sampleRel = String(m.releaseName).slice(0, 90); }
    if (m.filename) stats.filename++;
    if (m.specialTags) { stats.specialTags++; if (!stats.sampleTags) stats.sampleTags = String(m.specialTags).slice(0, 90); }
    if (Array.isArray(m.editions) && m.editions.length) stats.editions++;
    if (Array.isArray(m.badgeList) && m.badgeList.length) stats.badgeList++;
    if (m.hdr) stats.hdr++;
    if (m.audioCodec) stats.audioCodec++;
  }
  return { src, ...stats };
}

console.log(`Task 524 tag census — ${TYPE} ${ID} on production\n`);
const out = [];
for (const s of SOURCES) {
  const r = await probe(s);
  out.push(r);
  if (r.n > 0) {
    console.log(`${s.padEnd(16)} cards=${String(r.n).padEnd(4)} releaseName=${String(r.releaseName).padEnd(4)} filename=${String(r.filename).padEnd(4)} specialTags=${String(r.specialTags).padEnd(4)} editions=${String(r.editions).padEnd(4)} badgeList=${String(r.badgeList).padEnd(4)} hdr=${String(r.hdr).padEnd(3)} audio=${r.audioCodec}`);
    if (r.sampleRel) console.log(`  rel: ${r.sampleRel}`);
    if (r.sampleTags) console.log(`  tags: ${r.sampleTags}`);
  } else {
    console.log(`${s.padEnd(16)} cards=0 ${r.err || ''}`);
  }
}
const withCards = out.filter((x) => x.n > 0);
console.log(`\nSOURCES WITH CARDS: ${withCards.length}`);
console.log(`WITHOUT releaseName (of those with cards): ${withCards.filter((x) => !x.releaseName).map((x) => `${x.src}(${x.n})`).join(', ') || 'none'}`);
console.log(`WITHOUT specialTags (of those with cards): ${withCards.filter((x) => !x.specialTags).map((x) => `${x.src}(${x.n})`).join(', ') || 'none'}`);
