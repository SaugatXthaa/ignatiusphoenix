#!/usr/bin/env node
// Task 254 — end-to-end Source-path test for RogMovies + MoviesMod + BollyFlix.
// Real Fetcher (TMDB lookups need it); per-case timeout bounds.
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.chdir(path.join(__dirname, '..'));

const { Fetcher } = await import('../src/utils/Fetcher.js');
const { createSources } = await import('../src/source/index.js');
const fetcher = new Fetcher(console);
const sources = createSources(fetcher);
const rog = sources.find(s => s.id === 'rogmovies');
const mm = sources.find(s => s.id === 'moviesmod');
const bf = sources.find(s => s.id === 'bollyflix');
console.log('rogmovies:', !!rog, '| moviesmod:', !!mm, '| bollyflix:', !!bf, '| total sources:', sources.length);

const ctx = { config: {}, hostUrl: 'http://localhost:7000' };

const cases = [
  // [label, source, type, imdb, season, episode, expectHint]
  ['rogmovies Dhamaal4 (4K post)', rog, 'movie', 'tt1303331', null, null, 'direct'],
  ['rogmovies Inception (fuzzy guard)', rog, 'movie', 'tt1375666', null, null, 'honest-zero-or-real'],
  ['moviesmod Inception', mm, 'movie', 'tt1375666', null, null, 'direct'],
  ['bollyflix Inception (domain change sanity)', bf, 'movie', 'tt1375666', null, null, 'direct'],
];

for (const [label, src, type, imdb, season, episode] of cases) {
  if (!src) continue;
  const t0 = Date.now();
  const id = { id: imdb, ...(season ? { season, episode } : {}) };
  try {
    const res = await Promise.race([
      src.handle(ctx, type, id),
      new Promise(r => setTimeout(() => r(null), 120000)),
    ]);
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    if (res === null) { console.log(`[${label}] TIMEOUT 120s`); continue; }
    console.log(`[${label}] ${res.length} card(s) in ${dt}s`);
    res.slice(0, 4).forEach(c => console.log(`   - ${(c.meta?.title || '').slice(0, 85)}`));
    if (res.length) console.log(`   url: ${String(res[0].url).slice(0, 100)}`);
  } catch (e) {
    console.log(`[${label}] ERROR ${e.message}`);
  }
}
process.exit(0);
