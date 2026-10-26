// Task 360 — local ground-truth with FULL log capture for the failing sources.
// The monitor path is log-blind; this harness prints every line each source
// emits, so the exact breakage point is visible.
import { pathToFileURL } from 'node:url';
const R = '/home/z/my-project/phoenix-analysis';
const imp = (p) => import(pathToFileURL(R + p));

const { Fetcher } = await imp('/src/utils/Fetcher.js');
const { normalizeConfig } = await imp('/src/utils/addonConfig.cjs');

const SOURCES = {
  videasy:    '/src/source/VidEasy.js',
  bollyflix:  '/src/source/BollyFlix.js',
  desiflix:   '/src/source/DesiFlix.js',
  stellarrip: '/src/source/StellarRip.js',
  gogoanime:  '/src/source/Gogo.js',
  katdrama:   '/src/source/KatDrama.js',
  rivestream: '/src/source/RiveStream.js',
  anisnatch:  '/src/source/AniSnatch.js',
};

const only = process.argv.slice(2);
const targets = only.length ? Object.fromEntries(Object.entries(SOURCES).filter(([k]) => only.includes(k))) : SOURCES;

const ctx = {
  hostUrl: new URL('https://ignatiusphoenix-7u20.onrender.com'),
  id: 'task360-local',
  ip: '1.2.3.4',
  config: { multi: 'on', en: 'on' },
  addonConfig: normalizeConfig({}, { allSourceIds: new Set(Object.keys(SOURCES)) }),
};

// Monitor-basket-representative titles (the exact ones that failed):
const PROBES = {
  videasy:    [['movie', { id: 27205 }, 'Inception'], ['series', { id: 1396, season: 1, episode: 1 }, 'BreakingBad']],
  bollyflix:  [['movie', { id: 27205 }, 'Inception'], ['series', { id: 1396, season: 1, episode: 1 }, 'BreakingBad']],
  desiflix:   [['movie', { id: 27205 }, 'Inception'], ['series', { id: 1396, season: 1, episode: 1 }, 'BreakingBad']],
  stellarrip: [['movie', { id: 27205 }, 'Inception'], ['series', { id: 127532, season: 1, episode: 1 }, 'SoloLeveling']],
  gogoanime:  [['series', { id: 127532, season: 1, episode: 1 }, 'SoloLeveling'], ['series', { id: 134667, season: 2, episode: 2 }, 'SwordS2E2']],
  katdrama:   [['movie', { id: 27205 }, 'Inception'], ['movie', { id: 693134 }, 'Dune2']],
  rivestream: [['movie', { id: 27205 }, 'Inception']],
  anisnatch:  [['series', { id: 127532, season: 1, episode: 1 }, 'SoloLeveling'], ['series', { id: 209867, season: 2, episode: 1 }, 'FrierenS2E1']],
};

for (const [sid, path] of Object.entries(targets)) {
  const summary = [];
  const say = (s) => summary.push(s);
  const logs = [];
  const logger = {
    log: (...a) => logs.push(a.join(' ')),
    info: (...a) => logs.push(a.join(' ')),
    warn: (...a) => logs.push('WARN: ' + a.join(' ')),
    error: (...a) => logs.push('ERR: ' + a.join(' ')),
    debug: () => {},
  };
  // hook console too (sources log via console.log/error directly)
  const origLog = console.log, origErr = console.error, origWarn = console.warn;
  const mk = (p) => (...a) => logs.push(p + a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  console.log = mk(''); console.error = mk('[ce] '); console.warn = mk('[cw] ');
  const mod = await imp(path);
  const Cls = mod[Object.keys(mod).find((k) => /render|source|rip|easy|flix|gogo|stream/i.test(k) && typeof mod[k] === 'function')] || Object.values(mod).find((v) => typeof v === 'function');
  let src;
  try { src = new Cls(new Fetcher(logger)); } catch (e) { say('  constructor failed: ' + e.message); }
  if (src) say(`  class: ${Cls?.name} | id: ${src?.id}`);
  for (const [type, idObj, label] of PROBES[sid] || []) {
    logs.length = 0;
    const t0 = Date.now();
    try {
      const out = await src.handleInternal(ctx, type, idObj);
      say(`  ${label} (${type}) → count=${Array.isArray(out) ? out.length : 'N/A'} in ${Math.round((Date.now() - t0) / 100) / 10}s`);
    } catch (e) {
      say(`  ${label} (${type}) THREW in ${Math.round((Date.now() - t0) / 100) / 10}s: ${String(e?.message || e).slice(0, 120)}`);
    }
    for (const l of logs.slice(0, 20)) say('    | ' + l.slice(0, 165));
  }
  console.log = origLog; console.error = origErr; console.warn = origWarn;
  origLog('\n' + '='.repeat(84));
  origLog('SOURCE:', sid);
  for (const s of summary) origLog(s);
}
process.exit(0);
