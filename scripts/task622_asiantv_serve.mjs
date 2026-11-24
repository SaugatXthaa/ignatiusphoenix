// Task 622 — LANE 3 asiantv IN-PROCESS serve probe: run the REAL AsianTV source
// class against (a) the monitor's Asian pool probes, (b) the task-622 sweep
// probes, (c) Queen of Tears. Shows whether the lane itself is alive and which
// probe class zeroes.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
process.env.USERSTORE_DISABLE = '1';

const { Fetcher } = require_('../src/utils/Fetcher.js');
const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: (...a) => console.log('[e]', ...a) };
const fetcher = new Fetcher(logger);
const { AsianTV } = require_('../src/source/AsianTV.js');
const { TmdbId } = require_('../src/utils/index.js');
const { TMDB_PRIMARY } = require_('../src/utils/site-secrets.cjs');

// Queen of Tears tmdb id (live search)
const q = await fetch(`https://api.themoviedb.org/3/search/tv?query=${encodeURIComponent('Queen of Tears')}&api_key=${TMDB_PRIMARY}`).then(r => r.json()).catch(() => null);
const qot = q?.results?.[0];
console.log('TMDB search Queen of Tears →', qot ? `${qot.id} "${qot.name}" (${qot.first_air_date})` : 'NOT FOUND');
await new Promise(r => setTimeout(r, 1500));

const src = new AsianTV(fetcher);
const PROBES = [
  ['Squid Game S1E1 (Asian pool)', TmdbId.fromString('93405:1:1')],
  ['Business Proposal S1E1 (Asian pool)', TmdbId.fromString('154825:1:1')],
  ['Frieren S1E1 (task622 sweep probe)', TmdbId.fromString('209867:1:1')],
  ['Breaking Bad S5E1 (task622 sweep probe)', TmdbId.fromString('1396:5:1')],
];
if (qot) PROBES.splice(2, 0, [`Queen of Tears S1E1 (tmdb ${qot.id})`, TmdbId.fromString(`${qot.id}:1:1`)]);

for (const [label, id] of PROBES) {
  const ctx = { hostUrl: new URL('http://127.0.0.1:7000/'), id: '', ip: '127.0.0.1', config: { multi: 'on', en: 'on' }, addonConfig: {} };
  const t0 = Date.now();
  try {
    const res = await Promise.race([
      src.handleInternal(ctx, id.season ? 'series' : 'movie', id),
      new Promise(r => setTimeout(() => r({ __timeout: true }), 60000)),
    ]);
    if (res?.__timeout) { console.log(`[${label}] TIMEOUT`); continue; }
    console.log(`[${label}] → ${res.length} card(s) @${Date.now() - t0}ms`);
    res.slice(0, 3).forEach(c => console.log(`   card: ${String(c?.meta?.title || '').slice(0, 90)} | h=${c?.meta?.height || '?'} | ${String(c?.url?.href || '').slice(0, 90)}`));
  } catch (e) {
    console.log(`[${label}] THREW: ${String(e?.message || e).slice(0, 160)}`);
  }
  await new Promise(r => setTimeout(r, 3000));
}
process.exit(0);
