// Task 622 — LANE 2 videasy in-process serve probe: run the REAL VidEasy source
// class for Oppenheimer (movie) + GoT S1E1 (tv) with FULL console capture to
// show the silent-zero mechanic (filmu 200 sources:[] → [] without any log).
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
process.env.USERSTORE_DISABLE = '1';

const { Fetcher } = require_('../src/utils/Fetcher.js');
const logger = { debug: () => {}, info: () => {}, warn: (...a) => console.log('[w]', ...a), error: (...a) => console.log('[e]', ...a) };
const fetcher = new Fetcher(logger);
const { VidEasy } = require_('../src/source/VidEasy.js');
const { TmdbId } = require_('../src/utils/index.js');
const src = new VidEasy(fetcher);

const PROBES = [
  ['movie Oppenheimer (tmdb:872585)', TmdbId.fromString('872585')],
  ['series GoT S1E1 (tmdb:1399:1:1)', TmdbId.fromString('1399:1:1')],
];
for (const [label, id] of PROBES) {
  const ctx = { hostUrl: new URL('http://127.0.0.1:7000/'), id: '', ip: '127.0.0.1', config: { multi: 'on', en: 'on' }, addonConfig: {} };
  const t0 = Date.now();
  try {
    const res = await Promise.race([
      src.handleInternal(ctx, id.season ? 'series' : 'movie', id),
      new Promise(r => setTimeout(() => r({ __timeout: true }), 90000)),
    ]);
    if (res?.__timeout) { console.log(`[${label}] TIMEOUT`); continue; }
    console.log(`[${label}] → ${res.length} card(s) @${Date.now() - t0}ms  (↑ any [filmu]/[videasy] log lines above?)`);
    res.slice(0, 2).forEach(c => console.log('   card:', String(c?.meta?.title || '').slice(0, 80)));
  } catch (e) {
    console.log(`[${label}] THREW: ${String(e?.message || e).slice(0, 200)}`);
  }
  await new Promise(r => setTimeout(r, 4000));
}
process.exit(0);
