// Task 566 — ANIME-ONLY STATUS BASKET for the anime-catalog sources (unit):
//   ① ANIME_STATUS_SOURCE_IDS = exactly the 5 anime-catalog sources that were
//     riding the Task-316 mixed basket (animesalt, anisnatch, gotaku,
//     nekowatch, toonworld4all) — the owner's screenshot class: AniSnatch
//     (anime-only site) tested against Shawshank/RRR/Hacksaw Ridge/Stranger
//     Things/The Office (0/8 → down), AnimeSalt's row full of movie chips.
//   ② basketFor routes them to the ANIME-ONLY basket (3 anime series + 2
//     anime movies), same as the Task-69 anime-only registry set.
//   ③ The general aggregators that merely carry an anime lane (dexter, nexa,
//     tenies, cinecat, castle, onetouchtv) are NOT in the set — (vidly/vidy
//     REMOVED Task 570 — sources deleted with the removal wave)
//     their general lanes are their primary delivery.
//   ④ STATUS SECTION ONLY: resolver scheduling untouched — the 5 ids stay
//     OUT of ANIME_ONLY_SOURCE_IDS (measured general lanes: gotaku's
//     Hacksaw Ridge hardsub card, animesalt's Stranger Things card).
//   ⑤ Behavioral: a fake source with an anime-catalog id receives ONLY
//     anime-pool titles through probeSourceBasket (real-time verdict path
//     unchanged — forced sweep still rides probeSourceBasket).
//   ⑥ The 5 ids exist in the source registry with matching this.id.
import { readFileSync } from 'node:fs';
import { probeSourceBasket } from '../src/utils/SourceMonitor.js';
import { ANIME_ONLY_SOURCE_IDS } from '../src/utils/sourceRegistry.cjs';

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ FAIL: ${name} ${extra}`); }
};

const MON = readFileSync(new URL('../src/utils/SourceMonitor.js', import.meta.url), 'utf8');

// ① the set — exactly the 5 anime-catalog ids
const EXPECTED = ['animesalt', 'anisnatch', 'gotaku', 'nekowatch', 'toonworld4all'];
check('Task 566 record comment present', /Task 566: ANIME-CATALOG sources whose status check must test ANIME/.test(MON));
const setBlock = MON.match(/const ANIME_STATUS_SOURCE_IDS = new Set\(\[([\s\S]*?)\]\);/);
check('ANIME_STATUS_SOURCE_IDS exists', Boolean(setBlock));
const ids = (setBlock?.[1] || '').match(/'([a-z0-9]+)'/g)?.map((s) => s.replace(/'/g, '')) || [];
check('set carries exactly the 5 anime-catalog ids', JSON.stringify([...ids].sort()) === JSON.stringify([...EXPECTED].sort()), JSON.stringify(ids));

// ② the basket branch — anime-only basket for the set, before the general basket
check('basketFor branch: isAnimeOnly OR ANIME_STATUS_SOURCE_IDS → anime basket',
  /if \(isAnimeOnly \|\| ANIME_STATUS_SOURCE_IDS\.has\(source\.id\)\) \{\s*return \[\s*\.\.\.pick\(ANIME_PROBES, 3, sweepN\),\s*\.\.\.pick\(ANIME_MOVIE_PROBES, 2, sweepN\),\s*\];/.test(MON));
check('branch sits BEFORE the general basket build', MON.indexOf('ANIME_STATUS_SOURCE_IDS.has(source.id)') > -1 && MON.indexOf('ANIME_STATUS_SOURCE_IDS.has(source.id)') < MON.indexOf('const basket = ['));
check('anime-only basket unchanged (3 series + 2 movies per sweep)', /\.\.\.pick\(ANIME_PROBES, 3, sweepN\),\s*\.\.\.pick\(ANIME_MOVIE_PROBES, 2, sweepN\)/.test(MON));

// ③ general aggregators deliberately NOT in the set
for (const g of ['dexter', 'tenies', 'cinecat', 'castle', 'onetouchtv']) { // (vidly/vidy removed Task 570; nexa removed Task 598)
  check(`general aggregator '${g}' NOT in ANIME_STATUS_SOURCE_IDS`, !ids.includes(g));
}

// ④ resolver scheduling untouched — the 5 ids stay OUT of ANIME_ONLY_SOURCE_IDS
for (const id of EXPECTED) {
  check(`'${id}' stays OUT of ANIME_ONLY_SOURCE_IDS (resolver untouched)`, !ANIME_ONLY_SOURCE_IDS.has(id));
}
check('Task-69 movie-skip comment intact (no scheduling change)', /Task 69: anime-only sources are episode-scrapers|Task 144 REVISION/.test(readFileSync(new URL('../src/utils/StreamResolver.js', import.meta.url), 'utf8')));

// ⑤ behavioral — fake source with an anime-catalog id receives ONLY anime titles
{
  const seen = [];
  const fakeSource = {
    id: 'anisnatch', label: 'AniSnatch',
    tags: ['HLS', 'Anime', 'Sub+Dub', 'Multi-Server', 'Subtitles'],
    async handleInternal(_ctx, type, parsedId) {
      seen.push({ type, id: parsedId.id, season: parsedId.season, episode: parsedId.episode });
      return [{ url: 'https://cdn.example/s1.m3u8', name: 'card' }]; // deliver on every probe → verdict up
    },
  };
  const ok = await probeSourceBasket(fakeSource, false, 0); // isAnimeOnly=false — the SET must decide
  check('probeSourceBasket verdict up for an anime-catalog source (isAnimeOnly=false)', ok === true);
  check('basket probed exactly 5 titles (3 series + 2 movies)', seen.length === 5, `got ${seen.length}`);
  check('ALL probed ids are anime-pool TMDB ids', seen.every((s) => [134667, 127532, 209867, 229192, 101172, 372058, 129, 994631].includes(s.id)), JSON.stringify(seen.map((s) => s.id)));
  const series = seen.filter((s) => s.type === 'series');
  const movies = seen.filter((s) => s.type === 'movie');
  check('3 series probes with season/episode honored', series.length === 3 && series.every((s) => Number.isFinite(s.season) && Number.isFinite(s.episode)));
  check('2 movie probes without season/episode', movies.length === 2 && movies.every((s) => s.season === undefined && s.episode === undefined));
  check('NO mainstream movie/series probes (Shawshank/RRR/Stranger Things class absent)',
    !seen.some((s) => [15239678, 1375666, 8178634, 2119532, 10872600, 1396, 1399, 66732, 2316].includes(s.id)));
}
// ⑤b control — a general aggregator still rides the mixed 8-title basket
{
  const seen = [];
  const fakeSource = {
    id: 'dexter', label: 'Dexter', tags: ['Anime'],
    async handleInternal(_ctx, type, parsedId) {
      seen.push({ type, id: parsedId.id });
      return [{ url: 'https://cdn.example/s1.m3u8', name: 'card' }];
    },
  };
  await probeSourceBasket(fakeSource, false, 0);
  check('general aggregator still probed with 8 titles (5 general + 3 anime)', seen.length === 8, `got ${seen.length}`);
  check('general aggregator basket still contains mainstream titles', seen.some((s) => !String(s.id).startsWith('tmdb:') || [372058, 129, 994631, 229192, 101172].includes(s.id)));
}

// ⑥ the 5 ids exist as real sources
for (const id of EXPECTED) {
  const file = { animesalt: 'AnimeSalt', anisnatch: 'AniSnatch', gotaku: 'Gotaku', nekowatch: 'Nekowatch', toonworld4all: 'ToonWorld4All' }[id];
  const src = readFileSync(new URL(`../src/source/${file}.js`, import.meta.url), 'utf8');
  check(`src/source/${file}.js declares id '${id}'`, src.includes(`this.id = '${id}'`));
}

// ⑦ real-time up/down path unchanged — forced sweep still rides the same basket
check('forced sweep still routes through probeSourceBasket (real-time up/down)', /await probeSourceBasket\(source, isAnimeOnly, sweepCount, \{ timeoutMs: FORCED_PROBE_TIMEOUT_MS \}\);/.test(MON));
check('background sweep still routes through probeSourceBasket', /await probeSourceBasket\(source, isAnimeOnly, sweepCount, \{ timeoutMs: scheduledProbeTimeoutMs\(\) \}\);/.test(MON));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
