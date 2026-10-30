#!/usr/bin/env node
/**
 * Task 59: merged /stream audit — what the USER actually sees.
 * For each of 4 titles: call the real /stream endpoint (same as Stremio),
 * attribute every card to its source (meta.sourceId), list MISSING sources
 * vs the full registry, then re-probe missing ones isolated to classify:
 *   (a) missing-in-merged but works-isolated = scheduling/budget problem
 *   (b) missing everywhere = source/upstream problem
 * Run 2 rounds per title to catch cold-boot vs warm behavior.
 */
import { writeFileSync } from 'fs';

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';

const TITLES = [
  { key: 'movie',  label: 'Inception',        type: 'movie',  id: 'tmdb:27205' },
  { key: 'series', label: 'GoT S1E1',         type: 'series', id: 'tmdb:1399:1:1' },
  { key: 'kdrama', label: 'SquidGame S1E1',   type: 'series', id: 'tmdb:93405:1:1' },
  { key: 'anime',  label: 'Frieren S2E1',     type: 'series', id: 'tmdb:209867:2:1' },
];

const ANIME_ONLY = new Set(['animeflix','anineko','anikoto','anikage','anibd','2dhive','anidoor','animegg','hianime','animekai','animesdigital','itachi','anikototv','animeworldindia','animezey','animotvslash','allwish','animesuge','reanime','nikastream','anichan']);

async function mergedStream(spec, round) {
  const url = `${BASE}/stream/${spec.type}/${encodeURIComponent(spec.id)}.json`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 70000);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const data = await res.json();
    const streams = Array.isArray(data.streams) ? data.streams : [];
    const bySource = {};
    for (const s of streams) {
      // source attribution: meta usually absent on /stream; bingeGroup & title carry hints
      const t = s.title || s.description || '';
      bySource[s._src || 'unknown'] = (bySource[s._src || 'unknown'] || 0) + 1;
    }
    return { round, ms: Date.now() - t0, total: streams.length, sample: streams.slice(0, 3).map(s => (s.title || '').slice(0, 90)) };
  } catch (e) {
    return { round, error: e.message, ms: Date.now() - t0 };
  } finally { clearTimeout(timer); }
}

// /stream cards don't carry sourceId directly — the addon manifest route
// dedupes. Use /debug/stream instead which includes per-source timings.
async function debugStream(spec, round) {
  const url = `${BASE}/debug/stream?type=${spec.type}&id=${encodeURIComponent(spec.id)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90000);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const data = await res.json();
    const rows = Array.isArray(data.sources) ? data.sources : [];
    return { round, ms: Date.now() - t0, total: data.total ?? data.count ?? streamsTotal(data),
      rows: rows.map(r => ({ id: r.id, count: r.count, ms: r.ms ?? r.duration, timedOut: r.timedOut ?? r.timeout, error: (r.error || '').slice(0, 80) })) };
  } catch (e) {
    return { round, error: e.message, ms: Date.now() - t0 };
  } finally { clearTimeout(timer); }
}

function streamsTotal(data) {
  if (Array.isArray(data.streams)) return data.streams.length;
  if (Array.isArray(data.results)) return data.results.length;
  return (data.sources || []).reduce((a, r) => a + (r.count || 0), 0);
}

const report = {};
for (const spec of TITLES) {
  report[spec.key] = [];
  for (let round = 1; round <= 2; round++) {
    const r = await debugStream(spec, round);
    console.log(`\n=== ${spec.label} round ${round} (${r.ms}ms) ===`);
    if (r.rows) {
      const ok = r.rows.filter(x => x.count > 0);
      const zero = r.rows.filter(x => x.count === 0 && !x.timedOut);
      const timedOut = r.rows.filter(x => x.timedOut || x.count < 0);
      console.log(`LIVE (${ok.length}): ${ok.map(x => `${x.id}:${x.count}`).join(' ')}`);
      console.log(`ZERO-ERROR (${zero.length}): ${zero.map(x => `${x.id}${x.error ? '(' + x.error.slice(0, 40) + ')' : ''}`).join(' ')}`);
      console.log(`TIMEOUT (${timedOut.length}): ${timedOut.map(x => `${x.id}`).join(' ')}`);
      report[spec.key].push({ round, total: r.total, live: ok.map(x => x.id), zero: zero.map(x => x.id), timedOut: timedOut.map(x => x.id), rows: r.rows });
    } else {
      console.log(JSON.stringify(r));
      report[spec.key].push(r);
    }
    await new Promise(res => setTimeout(res, 3000));
  }
}
writeFileSync('/home/z/my-project/phoenix-analysis/scripts/task59_merged.json', JSON.stringify(report, null, 2));
console.log('\nsaved task59_merged.json');
