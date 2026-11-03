#!/usr/bin/env node
// Task 441: run nuvio source modules directly from the sandbox to isolate
// addon-side vs upstream failures. Usage: node scripts/task441_local_modules.cjs <name> [tmdbId] [type] [s] [e]
const path = require('path');
const targets = {
  anisnatch: '/home/z/my-project/phoenix-analysis/src/nuvio/anisnatch.cjs',
  animecube: '/home/z/my-project/phoenix-analysis/src/nuvio/animecube.cjs',
  rogmovies: '/home/z/my-project/phoenix-analysis/src/nuvio/rogmovies.cjs',
  filmu: '/home/z/my-project/phoenix-analysis/src/nuvio/filmu.cjs',
};
const [name, idArg, typeArg, sArg, eArg] = process.argv.slice(2);
if (!targets[name]) { console.error('unknown module:', name, '(one of', Object.keys(targets).join(','), ')'); process.exit(1); }
const id = parseInt(idArg || '1429', 10);
const type = typeArg || 'tv';
const s = sArg ? parseInt(sArg, 10) : null;
const e = eArg ? parseInt(eArg, 10) : null;

const mod = require(targets[name]);
const t0 = Date.now();
const timer = setTimeout(() => { console.log(`\n[runner] ${Date.now() - t0}ms: FORCE-EXIT (module hung)`); process.exit(2); }, 100000);

(async () => {
  try {
    let out;
    if (name === 'filmu') {
      out = await mod.getVideasyStreams(id, type, s, e, { title: 'Avengers: Endgame', year: '2019' });
    } else {
      out = await mod.getStreams(id, type, s, e);
    }
    const n = Array.isArray(out) ? out.length : -1;
    console.log(`\n[runner] ${name}.getStreams(${id},${type},${s},${e}) -> ${n} streams in ${Date.now() - t0}ms`);
    if (Array.isArray(out)) for (const st of out.slice(0, 3)) console.log('  sample:', JSON.stringify({ name: st?.name || st?.title, url: String(st?.url || '').slice(0, 90), q: st?.quality }).slice(0, 220));
  } catch (err) {
    console.log(`\n[runner] ${name} THREW after ${Date.now() - t0}ms:`, (err && err.message) || err);
  } finally { clearTimeout(timer); process.exit(0); }
})();
