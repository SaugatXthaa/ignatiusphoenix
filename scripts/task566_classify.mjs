// Task 566 diagnostic — runtime classification of every registered source,
// exactly as SourceMonitor.basketFor() sees it (animeOnly set + 'Anime' tag).
import { createSources } from '../src/source/index.js';
import { ANIME_ONLY_SOURCE_IDS } from '../src/utils/sourceRegistry.cjs';

const noop = async () => ({});
const sources = createSources(noop);

const rows = sources.map((s) => {
  const tags = Array.isArray(s.tags) ? s.tags : [];
  const animeOnly = ANIME_ONLY_SOURCE_IDS.has(s.id);
  const asian = tags.includes('Asian');
  const onePace = tags.includes('OnePace');
  const animeCapable = !animeOnly && tags.includes('Anime');
  let basket;
  if (animeOnly) basket = 'ANIME(5: 3 series + 2 movies)';
  else if (asian) basket = 'ASIAN(3)';
  else if (onePace) basket = 'ONEPACE(2)';
  else if (animeCapable) basket = 'MIXED(8: 3 movie + 2 series + 3 anime)';
  else basket = 'GENERAL(5: 3 movie + 2 series)';
  return { id: s.id, label: s.label || s.id, animeOnly, animeTag: tags.includes('Anime'), basket };
});

for (const r of rows) {
  console.log(`${r.id.padEnd(16)} animeOnly=${r.animeOnly ? 'Y' : 'n'} animeTag=${r.animeTag ? 'Y' : 'n'}  ${r.basket}`);
}
console.log(`\ntotal=${rows.length}`);
console.log(`animeOnly=${rows.filter((r) => r.animeOnly).length}  animeTag-not-only=${rows.filter((r) => !r.animeOnly && r.animeTag).length}`);
console.log('\nanimeTag-not-only ids:', rows.filter((r) => !r.animeOnly && r.animeTag).map((r) => r.id).join(', '));
