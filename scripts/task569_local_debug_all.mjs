#!/usr/bin/env node
// Task 569 — debug-probe all 18 down sources on the local server and
// summarize counts + timing. Uses the same tmdb ids the prod monitor uses.
import { gotScraping } from 'got-scraping';
import fs from 'fs';

const BASE = 'http://localhost:7331';
const SOURCES = [
  // [id, type, tmdbId, s, e]
  ['cineby', 'movie', 27205],
  ['playimdb', 'movie', 27205],
  ['videasy', 'movie', 27205],
  ['imdbplay', 'movie', 27205],
  ['rivestream', 'movie', 27205],
  ['desiflix', 'movie', 27205],
  ['nexa', 'movie', 27205],
  ['persianstremio', 'movie', 27205],
  ['rogmovies', 'movie', 27205],
  ['vidy', 'movie', 27205],
  ['vidly', 'movie', 27205],
  ['nekowatch', 'series', '209867:2:1'],   // Frieren S2E1
  ['animecube', 'series', '209867:2:1'],
  ['animelover', 'series', '209867:2:1'],
  ['allwish', 'series', '209867:2:1'],
  ['anisnatch', 'series', '209867:2:1'],
  ['kinoger', 'movie', 27205],
  ['hdfilme', 'movie', 27205],
];

const out = [];
for (const [id, type, idPart] of SOURCES) {
  const tid = String(idPart).includes(':') ? `tmdb:${idPart}` : `tmdb:${idPart}`;
  const url = `${BASE}/debug/source/${id}?type=${type}&id=${encodeURIComponent(tid)}&wait=20000`;
  const t0 = Date.now();
  let json;
  try {
    const r = await gotScraping({ url, timeout: { request: 45000 }, throwHttpErrors: false });
    json = JSON.parse(String(r.body || '{}'));
  } catch (e) {
    json = { count: -1, error: e.message };
  }
  const ms = Date.now() - t0;
  const line = `${id.padEnd(16)} count=${String(json.count).padStart(3)} ${String(ms).padStart(6)}ms  ${(json.error || '').slice(0, 80)}`;
  console.log(line);
  out.push(line);
}
fs.writeFileSync('/tmp/dbg_local_569.txt', out.join('\n'));
