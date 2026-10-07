#!/usr/bin/env node
// Task 184: Spider-Man Brand New Day (tt22084616) — per-source isolated probe
// + merged round grouped by _src. Diagnostic for "most sources return nothing".
const BASE = process.env.PROD_BASE || 'https://ignatiusphoenix-5zrn.onrender.com';
const ID = 'tt22084616';

const SOURCES = [
  '4khdhub', 'fourkhdhubone', 'hdhub4uv2', 'cinewave', 'uhdmovies',
  'movieshuntv2', 'moviesdrivev2', 'vegamovies2', 'bollyflix', 'desiflix',
  'primeshows', 'movielinkbd', 'zxcstream', 'cineby', 'acermovies',
  'videasy', 'vidfast', 'stellar', 'peckle', 'pantyflix',
];

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function probeIsolated(src) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${src}?type=movie&id=${ID}&wait=4000`, {
      signal: AbortSignal.timeout(60000),
      headers: { 'accept': 'application/json' },
    });
    const j = await r.json();
    return {
      src, count: j.count ?? 0, timedOut: !!j.timedOut,
      ms: Date.now() - t0,
      err: j.error || null,
      logs: (j.logs || []).slice(0, 8),
      sample: (j.results || []).slice(0, 2).map(s => ({
        url: (s.url || '').slice(0, 110), format: s.format,
        title: s.meta?.title?.slice(0, 80),
      })),
    };
  } catch (e) {
    return { src, count: 0, ms: Date.now() - t0, err: e.message, logs: [] };
  }
}

console.log(`=== ISOLATED PROBES for ${ID} (Spider-Man BND 2026) ===`);
const out = [];
for (const src of SOURCES) {
  const r = await probeIsolated(src);
  out.push(r);
  const flag = r.count > 0 ? `OK ${r.count}` : (r.timedOut ? 'TIMEOUT' : 'ZERO');
  console.log(`[${src}] ${flag} @${(r.ms / 1000).toFixed(1)}s${r.err ? ' ERR:' + r.err : ''}`);
  if (r.count === 0) for (const l of r.logs.slice(0, 5)) console.log(`    | ${l}`);
  else for (const s of r.sample) console.log(`    > ${s.format} ${s.title || ''} :: ${s.url}`);
  await sleep(2500);
}

console.log(`\n=== MERGED ROUND for ${ID} ===`);
try {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/stream/movie/${ID}.json`, { signal: AbortSignal.timeout(75000) });
  const j = await r.json();
  const streams = j.streams || [];
  const bySrc = {};
  for (const s of streams) {
    const k = s._src || s.behaviorHints?._src || 'unknown';
    bySrc[k] = (bySrc[k] || 0) + 1;
  }
  console.log(`total=${streams.length} @${((Date.now() - t0) / 1000).toFixed(1)}s http=${r.status}`);
  console.log('by _src:', JSON.stringify(bySrc, null, 0));
  const fourK = streams.filter(s => /2160|4k|remux/i.test((s.name || '') + (s.title || ''))).length;
  console.log(`4K-class cards: ${fourK}`);
} catch (e) {
  console.log('merged probe failed:', e.message);
}

const fs = await import('fs');
fs.writeFileSync('/home/z/my-project/phoenix-analysis/scripts/task184_spidey_probe.json', JSON.stringify(out, null, 2));
console.log('\nsaved scripts/task184_spidey_probe.json');
