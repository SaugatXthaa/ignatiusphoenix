// Local merged-flow test: provider + fallback (shared page machinery), then
// mimic MultiShows.js merge. Project Hail Mary — a title the site carries.
import { createRequire } from 'module';
import { multiShowsFallbackCards } from '/home/z/my-project/phoenix-analysis/src/source/multishowsAzona.js';

const provider = createRequire('/home/z/my-project/phoenix-analysis/src/nuvio/')('./multishows.cjs');

const NAME = process.argv[2] || 'Project Hail Mary';
const YEAR = process.argv[3] || '2026';

const t0 = Date.now();
const [provR, fbR] = await Promise.allSettled([
  provider.getStreams(JSON.stringify({ name: NAME, year: YEAR }), 'movie', null, null),
  multiShowsFallbackCards(
    { hostUrl: new URL('http://127.0.0.1:7000') }, null,
    { season: null, episode: null }, NAME, YEAR, false),
]);
const streams = provR.status === 'fulfilled' ? provR.value : [];
const fbCards = fbR.status === 'fulfilled' ? fbR.value : [];
console.log(`\n=== merged: ${streams.length} provider + ${fbCards.length} fallback card(s) in ${Date.now() - t0}ms ===`);
for (const s of streams) console.log(`P: [${s.quality}] ${s.name} subs=${(s.subtitles || []).length}`);
for (const c of fbCards) console.log(`F: ${c.format?.id || c.format} ${c.url.href.slice(0, 100)} hdr=${JSON.stringify(c.requestHeaders || {})}`);
