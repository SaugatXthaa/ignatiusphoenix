// Task 285 PHASE 3 — anime-source provider field mining
// Calls each readable anime provider's getStreams directly and field-inventories
// the raw stream objects vs the SURFACED set — anything discarded is a mining
// candidate. No product change — measurement only.
// Run: node scripts/task285c_anime_mine.mjs
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
const out = { ts: new Date().toISOString(), probes: {} };
const SHORT = (v, n = 110) => String(v).slice(0, n);
const SURFACED = new Set(['url', 'title', 'name', 'quality', 'size', 'headers', 'subtitles', 'audioTracks', 'releaseName', 'directPreferred', 'format']);

function summarizePayload(data, depth = 0) {
  if (depth > 3) return '…';
  if (Array.isArray(data)) {
    return { __arrayLen: data.length, __entryKeys: data[0] && typeof data[0] === 'object' ? Object.keys(data[0]) : typeof data[0], __first: data[0] && typeof data[0] === 'object' ? summarizePayload(data[0], depth + 1) : SHORT(data[0]) };
  }
  if (data && typeof data === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(data)) {
      if (v == null) { o[k] = null; continue; }
      if (Array.isArray(v)) o[k] = summarizePayload(v, depth + 1);
      else if (typeof v === 'object') o[k] = summarizePayload(v, depth + 1);
      else o[k] = SHORT(v);
    }
    return o;
  }
  return SHORT(data);
}

function inventoryStreams(tag, streams) {
  if (!Array.isArray(streams) || streams.length === 0) return { tag, count: Array.isArray(streams) ? 0 : 'non-array' };
  const keyset = {};
  for (const s of streams) {
    if (!s || typeof s !== 'object') continue;
    for (const k of Object.keys(s)) keyset[k] = (keyset[k] || 0) + 1;
  }
  const sample = streams.slice(0, 3).map(s => {
    const d = {};
    for (const [k, v] of Object.entries(s || {})) {
      if (k === 'url') d.url = SHORT(v, 70);
      else if (k === 'subtitles' && Array.isArray(v)) d.subtitles = { n: v.length, first: v[0] ? { id: v[0].id, lang: v[0].lang || v[0].language || v[0].label, url: SHORT(v[0].url || '', 50) } : null };
      else if (typeof v === 'object' && v != null) d[k] = summarizePayload(v, 1);
      else d[k] = SHORT(v, 160);
    }
    return d;
  });
  const discarded = Object.keys(keyset).filter(k => !SURFACED.has(k));
  return { tag, count: streams.length, keyset, discardedKeys: discarded, sample };
}

async function providerCall(tag, modPath, args, timeoutMs = 60000) {
  const t0 = Date.now();
  try {
    const mod = require_(modPath);
    if (typeof mod.getStreams !== 'function') { out.probes[tag] = { error: 'no getStreams export' }; return; }
    const streams = await Promise.race([
      mod.getStreams(...args),
      new Promise(r => setTimeout(() => r('TIMEOUT'), timeoutMs)),
    ]);
    const inv = streams === 'TIMEOUT' ? { error: 'timeout' } : inventoryStreams(tag, streams);
    inv.ms = Date.now() - t0;
    out.probes[tag] = inv;
  } catch (e) { out.probes[tag] = { error: SHORT(e?.message || e, 200), ms: Date.now() - t0 }; }
  console.log(`${tag}: ${JSON.stringify(out.probes[tag]).slice(0, 160)}`);
}

const P = (f) => path.join(__dirname, '..', 'src', 'nuvio', f);
// One Piece (tmdb 37854) tv s1e1 — the canonical anime series case
await providerCall('animesuge_onepiece_s1e1', P('animesuge.cjs'), ['37854', 'tv', 1, 1]);
await providerCall('animotvslash_onepiece_s1e1', P('animotvslash.cjs'), ['37854', 'tv', 1, 1]);
await providerCall('animecube_onepiece_s1e1', P('animecube.cjs'), ['37854', 'tv', 1, 1]);
await providerCall('animesdigital_onepiece_s1e1', P('animesdigital.cjs'), ['37854', 'tv', 1, 1]);
await providerCall('toonworld4all_onepiece_s1e1', P('toonworld4all.cjs'), ['37854', 'tv', 1, 1]);
await providerCall('anisnatch_onepiece_s1e1', P('anisnatch.cjs'), [{ title: 'One Piece', year: 1999 }, 'tv', 1, 1]);
await providerCall('anikototv_onepiece_s1e1', P('anikototv.cjs'), ['37854', 'tv', 1, 1]);
// movie-capable anime sources — Spirited Away (tmdb 129)
await providerCall('animesuge_spirited_movie', P('animesuge.cjs'), ['129', 'movie', null, null]);
await providerCall('anikototv_spirited_movie', P('anikototv.cjs'), ['129', 'movie', null, null]);

const resultsPath = path.join(__dirname, 'task285c_anime_mine_results.json');
fs.writeFileSync(resultsPath, JSON.stringify(out, null, 1));
console.log(`saved ${resultsPath}`);
