// Task 360b — isolate the REMAINING ctx delta: monitor ctx (no addonConfig,
// id='monitor', ip='') + GOOD (prod) hostUrl, vs full debug ctx.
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
const origL = console.log, origE = console.error;
console.error = (...a) => logs.push('[ce] ' + a.join(' '));

const fetcher = new Fetcher(logger);
const src = new Atlantic(fetcher);

async function run(label, ctx, idObj, type) {
  logs.length = 0;
  const t0 = Date.now();
  try {
    const out = await src.handleInternal(ctx, type, idObj);
    origL(`\n### ${label} → count=${Array.isArray(out) ? out.length : 'N/A'} in ${Date.now() - t0}ms`);
    if (Array.isArray(out) && out.length) origL('  first card:', String(out[0].url?.href || out[0].url).slice(0, 100));
  } catch (e) {
    origL(`\n### ${label} THREW: ${e?.message}`);
  }
  for (const l of logs.slice(-6)) origL('  |', l.slice(0, 150));
}

const hostUrl = new URL('https://ignatiusphoenix-7u20.onrender.com');
const monitorCtxNoAddon = { hostUrl, id: 'monitor', ip: '', config: { multi: 'on', en: 'on' } };
const monitorCtxWithAddon = {
  hostUrl, id: 'monitor', ip: '', config: { multi: 'on', en: 'on' },
  addonConfig: normalizeConfig({}, { allSourceIds: new Set(['atlantic']) }),
};

await run('A2 monitor-ctx + prod-hostUrl, NO addonConfig (movie tt1375666)', monitorCtxNoAddon, { id: 'tt1375666' }, 'movie');
await run('B2 same + addonConfig (movie tt1375666)', monitorCtxWithAddon, { id: 'tt1375666' }, 'movie');
await run('A3 monitor-ctx + prod-hostUrl, NO addonConfig (series 1396 S1E1)', monitorCtxNoAddon, { id: 1396, season: 1, episode: 1 }, 'series');
await run('B3 same + addonConfig (series 1396 S1E1)', monitorCtxWithAddon, { id: 1396, season: 1, episode: 1 }, 'series');
process.exit(0);
