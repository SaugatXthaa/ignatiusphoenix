#!/usr/bin/env node
// Task 220 — dead-source revival probe.
// Wide multi-title battery against LOCAL addon for the 13 DEAD(0) + 6 1-STREAM
// sources flagged by Task 217, so cooldowns/caches don't mask a revival.
// Titles: 5 movies / 3 series / 4 anime (user: "check for multiple ... verify first").
'use strict';

const BASE = process.env.PROBE_BASE || 'http://127.0.0.1:7105';

const MOVIES = [
  ['Inception', 'tmdb:27205'],
  ['Dune: Part Two', 'tmdb:693134'],
  ['The Dark Knight', 'tmdb:155'],
  ['Interstellar', 'tmdb:157336'],
  ['Oppenheimer', 'tmdb:872585'],
];
const SERIES = [
  ['Breaking Bad S1E1', 'tmdb:1396:1:1'],
  ['Money Heist S2E1', 'tmdb:71446:2:1'],
  ['Stranger Things S1E1', 'tmdb:66732:1:1'],
];
const ANIME = [
  ['Frieren S1E1', 'tmdb:209867:1:1'],
  ['Jujutsu Kaisen S1E1', 'tmdb:95479:1:1'],
  ['Attack on Titan S1E1', 'tmdb:1429:1:1'],
  ['One Punch Man S1E1', 'tmdb:63926:1:1'],
];

// sourceId → scope it supports (from Task 217 verdicts / source config)
const TARGETS = [
  // DEAD(0) in Task 217 round 1
  { id: 'animecube', scope: 'anime' },
  { id: 'animekai', scope: 'anime' },
  { id: 'anisnatch', scope: 'all' },
  { id: 'cineby', scope: 'all' },
  { id: 'cinebyrocks', scope: 'all' },
  { id: 'katdrama', scope: 'all' },
  { id: 'movielinkbd', scope: 'all' },
  { id: 'multishows', scope: 'all' },
  { id: 'nikastream', scope: 'anime' },
  { id: 'persianstremio', scope: 'all' },
  { id: 'stellar', scope: 'all' },
  { id: 'videasy', scope: 'all' },
  { id: 'videasyto', scope: 'all' },
  // 1-STREAM-ONLY non-4K in Task 217
  { id: 'anibd', scope: 'anime' },
  { id: 'anikototv', scope: 'anime' },
  { id: 'cinehdplus', scope: 'all' },
  { id: 'vegamovies', scope: 'all' },
  { id: 'vidfast', scope: 'all' },
  { id: 'vixsrc', scope: 'all' },
];

const TITLES_BY_SCOPE = {
  movie: MOVIES, series: SERIES, anime: ANIME,
};

function titlesFor(scope) {
  if (scope === 'all') return [...MOVIES.map(t => ['movie', ...t]), ...SERIES.map(t => ['series', ...t]), ...ANIME.map(t => ['anime', ...t])];
  return TITLES_BY_SCOPE[scope].map(t => [scope, ...t]);
}

async function probe(sourceId, type, id) {
  const url = `${BASE}/debug/source/${sourceId}?type=${type}&id=${encodeURIComponent(id)}`;
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 90000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    clearTimeout(to);
    if (!r.ok) return { status: r.status, count: null, err: `HTTP ${r.status}` };
    const j = await r.json().catch(() => null);
    if (!j) return { status: r.status, count: null, err: 'bad json' };
    const count = Array.isArray(j.streams) ? j.streams.length : (j.count ?? null);
    const logs = String(j.logs || j.error || '').slice(-500);
    // collect quality hints from card names
    const names = (j.streams || []).map(s => String(s.name || '') + ' ' + String(s.title || '')).join(' ');
    const has4k = /\b(4k|2160p|uhd)\b/i.test(names);
    return { status: r.status, count, has4k, logs };
  } catch (e) {
    clearTimeout(to);
    return { status: 0, count: null, err: String(e?.message || e).slice(120) };
  }
}

async function run() {
  const results = [];
  for (const t of TARGETS) {
    const rows = [];
    for (const [type, label, id] of titlesFor(t.scope)) {
      const r = await probe(t.id, type, id);
      rows.push({ label, type, ...r });
      const c = r.count === null ? 'ERR' : r.count;
      console.log(`  ${t.id} ${label.padEnd(22)} → ${c}${r.has4k ? ' [4K]' : ''}${r.err && r.count === null ? ' (' + r.err + ')' : ''}`);
    }
    const total = rows.reduce((a, b) => a + (b.count || 0), 0);
    const errCount = rows.filter(r => r.count === null).length;
    const any4k = rows.some(r => r.has4k);
    const verdict = total === 0 ? (errCount ? 'ERRORS' : 'DEAD(0)') : any4k ? `ALIVE-4K(${total})` : `ALIVE(${total})`;
    results.push({ id: t.id, scope: t.scope, verdict, total, any4k, rows });
    console.log(`${verdict.padEnd(14)} ${t.id}\n`);
  }
  const fs = await import('fs');
  fs.writeFileSync(new URL('./task220_revival_probe.json', import.meta.url), JSON.stringify(results, null, 2));
  console.log('=== SUMMARY ===');
  for (const r of results) console.log(`${r.verdict.padEnd(14)} ${r.id}`);
}

run().catch(e => { console.error(e); process.exit(1); });
