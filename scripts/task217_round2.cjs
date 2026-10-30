#!/usr/bin/env node
// Task 217 — verification round 2 for ambiguous sources.
// Cooldown sources get ONE spaced probe; 0-sources get frieren+dune2; the
// 1-stream class gets a re-verify on 2 titles + the single stream's quality.
'use strict';
const fs = require('fs');
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const OUT = '/home/z/my-project/phoenix-analysis/scripts/task217_round2.json';
const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};

const PLAN = [
  // [source, type, id, tag]
  ['acermovies', 'movie', 'tmdb:27205', 'cooldown-check'],
  ['nxsha', 'series', 'tmdb:1396:1:1', 'cooldown-check'],
  ['animecube', 'series', 'tmdb:209867:1:1', 'frieren-recheck'],
  ['animekai', 'series', 'tmdb:209867:1:1', 'frieren-recheck'],
  ['nikastream', 'series', 'tmdb:209867:1:1', 'frieren-recheck'],
  ['anisnatch', 'series', 'tmdb:209867:1:1', 'frieren-recheck'],
  ['anisnatch', 'movie', 'tmdb:693134', 'dune2-recheck'],
  ['cineby', 'movie', 'tmdb:693134', 'upstream-recheck'],
  ['videasy', 'movie', 'tmdb:693134', 'upstream-recheck'],
  ['videasyto', 'movie', 'tmdb:693134', 'upstream-recheck'],
  ['cinebyrocks', 'movie', 'tmdb:693134', 'structural-check'],
  ['katdrama', 'series', 'tmdb:71446:2:1', 'heist-recheck'],
  ['katdrama', 'movie', 'tmdb:693134', 'dune2-recheck'],
  ['movielinkbd', 'movie', 'tmdb:693134', 'down-check'],
  ['multishows', 'movie', 'tmdb:693134', 'dune2-recheck'],
  ['multishows', 'series', 'tmdb:1396:1:1', 'bbad-recheck'],
  ['persianstremio', 'movie', 'tmdb:693134', 'down-check'],
  ['stellar', 'movie', 'tmdb:693134', 'structural-check'],
  ['cinehdplus', 'movie', 'tmdb:27205', '1stream-recheck'],
  ['cinehdplus', 'series', 'tmdb:71446:2:1', '1stream-recheck'],
  ['vegamovies', 'movie', 'tmdb:27205', '1stream-recheck'],
  ['vegamovies', 'series', 'tmdb:71446:2:1', '1stream-recheck'],
  ['vidfast', 'movie', 'tmdb:27205', '1stream-recheck'],
  ['vidfast', 'series', 'tmdb:71446:2:1', '1stream-recheck'],
  ['vixsrc', 'movie', 'tmdb:27205', '1stream-recheck'],
  ['vixsrc', 'series', 'tmdb:71446:2:1', '1stream-recheck'],
  ['anibd', 'series', 'tmdb:209867:1:1', '1stream-recheck'],
  ['anikototv', 'series', 'tmdb:209867:1:1', '1stream-recheck'],
];

async function probe(sourceId, type, id) {
  const url = `${BASE}/debug/source/${sourceId}?type=${type}&id=${encodeURIComponent(id)}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error('client timeout')), 75_000);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    const body = await res.json().catch(() => null);
    clearTimeout(timer);
    return {
      status: res.status,
      count: body?.count ?? null,
      durationMs: body?.durationMs ?? null,
      logs: Array.isArray(body?.logs) ? body.logs.join(' | ').slice(0, 900) : '',
      streams: (Array.isArray(body?.results) ? body.results : []).slice(0, 5).map((r) => ({
        h: r?.meta?.height ?? null,
        q: r?.meta?.sourceType || null,
        label: r?.meta?.sourceLabel || r?.meta?.serverName || '',
        t: String(r?.meta?.title || '').slice(0, 90),
      })),
    };
  } catch (e) {
    clearTimeout(timer);
    return { status: 0, count: null, durationMs: null, logs: String(e && e.message || e).slice(0, 200), streams: [] };
  }
}

(async () => {
  for (const [id, type, tmdb, tag] of PLAN) {
    const key = `${id}::${tag}`;
    if (prev[key] && process.argv[2] !== '--force') { console.log(`skip ${key}`); continue; }
    const r = await probe(id, type, tmdb);
    prev[key] = r;
    fs.writeFileSync(OUT, JSON.stringify(prev, null, 1));
    console.log(`${id.padEnd(15)} ${tag.padEnd(17)} count=${String(r.count).padEnd(4)} streams=${r.streams.length ? JSON.stringify(r.streams.slice(0, 2)) : '[]'}`);
    console.log(`   logs: ${r.logs.slice(0, 220)}`);
    await new Promise((s) => setTimeout(s, 3000)); // spacing (cooldown courtesy)
  }
  console.log('ROUND2 DONE');
})();
