// Task 360 — A/B: monitor-ctx vs debug-ctx against the REAL Atlantic source.
// Reproduces the monitor's probeSource ctx exactly and the /debug/source ctx,
// printing every console line the source emits (the monitor path is blind —
// no capture — so a throw-to-[] there is invisible; here we see it).
import { pathToFileURL } from 'node:url';
const R = '/home/z/my-project/phoenix-analysis';
const imp = (p) => import(pathToFileURL(R + p));
const { Fetcher } = await imp('/src/utils/Fetcher.js');
const { Atlantic } = await imp('/src/source/Atlantic.js');
const { normalizeConfig } = await imp('/src/utils/addonConfig.cjs');

const logs = [];
const logger = {
  log: (...a) => logs.push(a.join(' ')),
  info: (...a) => logs.push(a.join(' ')),
  warn: (...a) => logs.push('WARN: ' + a.join(' ')),
  error: (...a) => logs.push('ERR: ' + a.join(' ')),
  debug: () => {},
};
const origCE = console.error, origL = console.log;
console.error = (...a) => logs.push('console.ERR: ' + a.join(' '));

const fetcher = new Fetcher(logger);
const src = new Atlantic(fetcher);

async function run(label, ctx, idObj, type) {
  logs.length = 0;
  const t0 = Date.now();
  try {
    const out = await src.handleInternal(ctx, type, idObj);
    console.log(`\n### ${label} → count=${Array.isArray(out) ? out.length : 'N/A'} in ${Date.now() - t0}ms`);
  } catch (e) {
    console.log(`\n### ${label} THREW: ${e?.message} in ${Date.now() - t0}ms`);
  }
  for (const l of logs.slice(0, 16)) origL('  |', l.slice(0, 160));
}

// A: the monitor's EXACT ctx (SourceMonitor.js probeSource)
const monitorCtx = {
  hostUrl: new URL('https://source-monitor.local'),
  id: 'monitor',
  ip: '',
  config: { multi: 'on', en: 'on' },
};
// B: the /debug/source ctx shape (real host + normalized addonConfig)
const debugCtx = {
  hostUrl: new URL('https://ignatiusphoenix-7u20.onrender.com'),
  id: 'abtest-360',
  ip: '1.2.3.4',
  config: { multi: 'on', en: 'on' },
  addonConfig: normalizeConfig({}, { allSourceIds: new Set(['atlantic']) }),
};

// Monitor series probe shape: plain object (probe.tmdb path)
await run('A-monitor series BB {id:1396,s:1,e:1}', monitorCtx, { id: 1396, season: 1, episode: 1 }, 'series');
await run('B-debug   series BB {id:1396,s:1,e:1}', debugCtx, { id: 1396, season: 1, episode: 1 }, 'series');
// Monitor movie probe shape: ImdbId.fromString('tt1375666') = {id:'tt1375666'}
await run('A-monitor movie Inception {id:tt1375666}', monitorCtx, { id: 'tt1375666' }, 'movie');
await run('B-debug   movie Inception {id:tt1375666}', debugCtx, { id: 'tt1375666' }, 'movie');
process.exit(0);
