// Task 357 — local smoke test for the hdhub4u + movieshunt domain-rotation fixes.
import { HDHub4uV2 } from '../src/source/HDHub4uV2.js';
import { MoviesHuntV2 } from '../src/source/MoviesHuntV2.js';

const titles = [
  { type: 'movie', id: 'tmdb:27205', label: 'Inception' },
  { type: 'movie', id: 'tmdb:693134', label: 'Dune Part Two' },
  { type: 'series', id: 'tmdb:1396:1:1', label: 'BreakingBad S1E1' },
];

function makeCtx() {
  return { hostUrl: new URL('http://localhost:7000/'), id: 'smoke', ip: '', config: { multi: 'on', en: 'on' } };
}

for (const Source of [HDHub4uV2, MoviesHuntV2]) {
  const src = new Source({});
  console.log(`\n===== ${src.id || src.constructor.name} (${src.baseUrl}) =====`);
  for (const t of titles) {
    const t0 = Date.now();
    try {
      const parsed = { tmdbId: t.id.split(':')[1].split(':').slice(0, 3).join(':'), mediaType: t.type === 'movie' ? 'movie' : 'tv', season: t.type === 'series' ? 1 : undefined, episode: t.type === 'series' ? 1 : undefined };
      // use the same parseId the addon uses when available
      let cards;
      if (typeof src.handleInternal === 'function') {
        const mod = await import('../src/index.js').catch(() => null);
      }
      cards = await src.handleInternal(makeCtx(), t.type, t.id.replace('tmdb:', 'tmdb:'));
      console.log(`${t.label}: ${Array.isArray(cards) ? cards.length : '?'} cards @${Date.now() - t0}ms`);
      if (Array.isArray(cards) && cards.length) {
        const c = cards[0];
        console.log(`   sample: ${(c?.stream?.name || c?.name || '?').slice(0, 80)}`);
        console.log(`   url: ${String(c?.stream?.url || c?.url || '?').slice(0, 110)}`);
      }
    } catch (e) {
      console.log(`${t.label}: ERROR ${e?.message?.slice(0, 140)}`);
    }
  }
}
