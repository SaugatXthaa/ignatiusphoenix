// Task 360 — moviesmod ship-boundary diagnosis: call the REAL source class
// with the REAL Fetcher, dump raw engine streams, then run buildStreamResults
// step-by-step to find the drop.
import { Fetcher } from '../src/utils/index.js';
import { MoviesMod } from '../src/source/MoviesMod.js';
import { assertPublicProbeUrl } from '../src/utils/guardedProbe.cjs';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);

const fetcher = new Fetcher();
const src = new MoviesMod(fetcher);
const ctx = { hostUrl: new URL('https://ignatiusphoenix-7u20.onrender.com'), id: 'diag', ip: '127.0.0.1', config: {} };

// Monkey-patch buildStreamResults path: intercept by calling the engine directly first
const path = require_.resolve('../src/nuvio/moviesmod.cjs');
const mod = require_(path);
if (typeof mod.setTransport === 'function') mod.setTransport(fetcher);

const streams = await mod.getStreams('27205', 'movie', null, null, { hostUrl: ctx.hostUrl.href });
console.log('RAW engine streams:', streams.length);
for (const s of streams) {
  const u = s?.url || '';
  let verdict = 'ok';
  try { assertPublicProbeUrl(u); } catch (e) { verdict = `SHIP-DROP: ${String(e?.message || e).slice(0, 80)}`; }
  if (!u.startsWith('http')) verdict = 'SHIP-DROP: not-http';
  console.log(`  [${verdict}] ${(s.title || s.quality || '').slice(0, 40)} | ${u.slice(0, 110)}`);
}
process.exit(0);
