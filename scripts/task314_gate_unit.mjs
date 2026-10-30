// task314 — direct unit probe of the cinecat.cjs promise-gate path
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { getStreams, _internals } = require_('/home/z/my-project/phoenix-analysis/src/nuvio/cinecat.cjs');

(async () => {
  const logs = [];
  const log = (m) => logs.push(String(m));
  const base = { tmdbId: '209867', mediaType: 'tv', season: 1, episode: 1, imdbId: 'tt5171438', name: 'Frieren: Beyond Journey\'s End', title: 'Frieren: Beyond Journey\'s End S1E1', log };

  // gate TRUE via promise (the new Cinecat.js path)
  logs.length = 0;
  const t0 = Date.now();
  const cardsTrue = await getStreams(base.tmdbId, base.mediaType, base.season, base.episode, {
    ...base, isAnime: false, isAnimePromise: Promise.resolve(true),
  });
  const msTrue = Date.now() - t0;
  const tokyoTrue = logs.filter((l) => /tokyo|kyoto|anilist/i.test(l));
  console.log('GATE=TRUE : cards=%d ms=%d tokyoLogs=%j', cardsTrue.length, msTrue, tokyoTrue.slice(0, 3));

  // gate FALSE via promise (non-anime path)
  logs.length = 0;
  const t1 = Date.now();
  const cardsFalse = await getStreams(base.tmdbId, base.mediaType, base.season, base.episode, {
    ...base, isAnime: false, isAnimePromise: Promise.resolve(false),
  });
  const msFalse = Date.now() - t1;
  const tokyoFalse = logs.filter((l) => /tokyo|kyoto|anilist/i.test(l));
  console.log('GATE=FALSE: cards=%d ms=%d tokyoLogs=%j', cardsFalse.length, msFalse, tokyoFalse);

  // legacy sync gate still honored (back-compat for any other caller)
  logs.length = 0;
  await getStreams(base.tmdbId, base.mediaType, base.season, base.episode, { ...base, isAnime: true });
  console.log('SYNC=TRUE tokyoLogs=%j', logs.filter((l) => /tokyo|kyoto|anilist/i.test(l)).slice(0, 2));

  // kyoto helpers intact
  console.log('internals:', Object.keys(_internals).join(','));
})().catch((e) => { console.error('PROBE FAIL:', e); process.exit(1); });
