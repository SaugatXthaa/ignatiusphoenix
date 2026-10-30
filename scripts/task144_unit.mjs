#!/usr/bin/env node
// Task 144 — unit: "Animo is not showing" fixes.
//
// Fix 1 (movie rounds): anime-only sources were unconditionally skipped on
//   every movie (Task 69) — anime MOVIES could never see them ("Animo is
//   not showing" on Your Name). New verdict gate: TMDB /movie details →
//   Animation genre (16) + original_language 'ja' → schedule them.
// Fix 2 (first response): animo/anikage sat at wave 100/200 — queued behind
//   ~39 settled sources, structurally missed the 40s budget on cold rounds.
//   New wave-50 promoted tier.
// Fix 3 (configure page): saved selections predating a new source kept the
//   newcomer unchecked — tested in task144_e2e (browser), not here.
import { orderSourcesForRequest, StreamResolver } from '../src/utils/StreamResolver.js';
import { ImdbId } from '../src/utils/index.js';

let pass = 0, fail = 0;
function check(label, ok, detail = '') {
  if (ok) { pass++; console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.log(`  ✗ FAIL: ${label}${detail ? ` — ${detail}` : ''}`); }
}

const mk = (id, contentTypes = null) => ({ id, contentTypes });
// Task 177: 'animezey' removed from this array — the source was deleted in
// Task 148 (dead-source audit: ENOTFOUND + crypto break), so the registry no
// longer classifies it anime-only and the scheduler CORRECTLY treats it as an
// unclassified id (scheduled at wave 100). Keeping it here made 3 checks fail
// on a code path that is working as designed.
// 2026-10-15 followup: 'reanime' removed for the same reason — REMOVED in
// Task 264 with the /reanime-proxy route; the scheduler correctly treats the
// id as unclassified now.
const ANIME = ['animo', 'anikage', 'hianime', 'animekai', 'anibd', 'anidoor', '2dhive', 'animeflix', 'anikoto', 'itachi', 'animotvslash', 'animesuge', 'animegg', 'allwish', 'animesdigital', 'anikototv'];
const GENERIC_MOVIE = ['uhdmovies', '4khdhub', 'cinewave', 'raflix', 'vidking', 'moviebox'];

function registry() {
  const ids = [...ANIME, ...GENERIC_MOVIE];
  return ids.map((id) => mk(id, id === 'uhdmovies' ? ['movie'] : ['movie', 'series']));
}

console.log('== orderSourcesForRequest — series rounds ==');
{
  delete process.env.ANIME_SOURCES_ON_MOVIES;
  const sorted = orderSourcesForRequest(registry(), 'series');
  const ids = sorted.map((s) => s.id);
  check('animo scheduled on series', ids.includes('animo'));
  check('anikage scheduled on series', ids.includes('anikage'));
  check('animo starts BEFORE generic anime tier (wave 50 < 100)',
    ids.indexOf('animo') < ids.indexOf('hianime') && ids.indexOf('animo') < ids.indexOf('animekai'),
    `animo@${ids.indexOf('animo')} hianime@${ids.indexOf('hianime')}`);
  check('anikage starts BEFORE generic anime tier',
    ids.indexOf('anikage') < ids.indexOf('hianime'));
  check('movie-only source filtered on series', !ids.includes('uhdmovies'));
  const first30 = ids.slice(0, 30);
  check('animo lands in the first 30 starts (was wave-100 tail)', first30.includes('animo'), `pos ${ids.indexOf('animo')}`);
}

console.log('== orderSourcesForRequest — movie rounds, verdict mode (default) ==');
{
  delete process.env.ANIME_SOURCES_ON_MOVIES;
  const rejected = orderSourcesForRequest(registry(), 'movie').map((s) => s.id);
  check('non-anime movie: ALL anime-only sources still skipped (Task 69 fast path)',
    ANIME.every((a) => !rejected.includes(a)),
    `${rejected.length} sources scheduled`);
  check('generic sources intact on non-anime movie',
    GENERIC_MOVIE.every((g) => rejected.includes(g)));

  const accepted = orderSourcesForRequest(registry(), 'movie', true).map((s) => s.id);
  check('anime movie: animo scheduled', accepted.includes('animo'));
  check('anime movie: anikage scheduled', accepted.includes('anikage'));
  check('anime movie: rest of the anime tier scheduled too', accepted.includes('hianime'));
  check('anime movie: animo first-response tier (before generic anime)',
    accepted.indexOf('animo') < accepted.indexOf('hianime'));
  check('anime movie: generic sources unaffected', GENERIC_MOVIE.every((g) => accepted.includes(g)));
}

console.log('== orderSourcesForRequest — env hatches ==');
{
  process.env.ANIME_SOURCES_ON_MOVIES = '0';
  const hardOff = orderSourcesForRequest(registry(), 'movie', true).map((s) => s.id);
  check("env '0' wins over the verdict (hard off)", ANIME.every((a) => !hardOff.includes(a)));

  process.env.ANIME_SOURCES_ON_MOVIES = '1';
  const always = orderSourcesForRequest(registry(), 'movie', false).map((s) => s.id);
  check("env '1' = old blunt always-on hatch", ANIME.every((a) => always.includes(a)));
  delete process.env.ANIME_SOURCES_ON_MOVIES;

  // Cache-Keeper's 2-arg call: default param keeps the exact Task 69 behavior.
  const keeper = orderSourcesForRequest(registry(), 'movie').map((s) => s.id);
  check('2-arg call (Cache-Keeper) unchanged: anime skipped on movies', ANIME.every((a) => !keeper.includes(a)));
}

console.log('== isAnimeTitle — TMDB verdict (stubbed fetcher, fail-closed) ==');
{
  const detailsByTmdb = {
    372058: { genres: [{ id: 16, name: 'Animation' }, { id: 10749 }], original_language: 'ja' }, // Your Name
    27205: { genres: [{ id: 28, name: 'Action' }, { id: 878 }], original_language: 'en' },       // Inception
    14160: { genres: [{ id: 16, name: 'Animation' }], original_language: 'en' },                 // Up (Western animation)
  };
  const fetcherCalls = [];
  const fetcher = {
    json: async (_ctx, url) => {
      fetcherCalls.push(url.pathname);
      // TMDB paths carry the /3 prefix: /3/find/tt…, /3/movie/372058?…
      if (url.pathname.includes('/find/')) {
        const imdb = url.pathname.split('/').filter(Boolean).pop();
        const map = { tt5311514: 372058, tt1375666: 27205, tt0398286: 14160 };
        return { movie_results: map[imdb] ? [{ id: map[imdb] }] : [], tv_results: [] };
      }
      if (url.pathname.includes('/movie/')) {
        const id = Number(url.pathname.split('/').filter(Boolean).pop());
        if (detailsByTmdb[id]) return detailsByTmdb[id];
        throw new Error(`no stub for ${url.pathname}`);
      }
      throw new Error(`unexpected ${url.pathname}`);
    },
  };
  const resolver = new StreamResolver({ info() {}, log() {} }, null, fetcher);

  const yourName = await resolver.isAnimeTitle({}, ImdbId.fromString('tt5311514'));
  check('Your Name (Animation + ja) → verdict TRUE', yourName === true);
  const callsAfterFirst = fetcherCalls.length;
  await resolver.isAnimeTitle({}, ImdbId.fromString('tt5311514'));
  check('verdict cached (no second TMDB call)', fetcherCalls.length === callsAfterFirst, `${fetcherCalls.length} calls`);

  const inception = await resolver.isAnimeTitle({}, ImdbId.fromString('tt1375666'));
  check('Inception (Action, en) → verdict FALSE', inception === false);

  const up = await resolver.isAnimeTitle({}, ImdbId.fromString('tt0398286'));
  check('Up (Animation but en) → verdict FALSE (ja check keeps the gate precise)', up === false);

  const boom = new StreamResolver({ info() {}, log() {} }, null, {
    json: async () => { throw new Error('TMDB down'); },
  });
  // A title NOT in the verdict/find caches (same-process module caches) —
  // the throwing fetcher must be reached and the verdict must fail closed.
  check('TMDB failure → fail-closed FALSE (Task 69 skip stands)',
    (await boom.isAnimeTitle({}, ImdbId.fromString('tt0068646'))) === false);
}

console.log(`\ntask144_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
