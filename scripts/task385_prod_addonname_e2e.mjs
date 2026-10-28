#!/usr/bin/env node
// Task 385 — prod real-stream proof for the {addon.name} = per-card source law.
// A live /stream round against PRODUCTION with a segment config whose
// formatter_name is '{addon.name} • {stream.quality}': every card's name must
// start with a REAL registry source label (4KHDHub / VidLink) — never the
// instance brand 'PhoeniX' (that renders only via {config.addonName}).
import zlib from 'zlib';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { execSync } = require('child_process');
const ROOT = '/home/z/my-project/phoenix-analysis';
const PROD = 'https://ignatiusphoenix-7u20.onrender.com';
const MOVIE = 'tt1375666'; // Inception

const { Fetcher } = await import(`${ROOT}/src/utils/Fetcher.js`);
const { createSources } = await import(`${ROOT}/src/source/index.js`);
const logger = new Proxy({}, { get: () => () => {} });
const LABELS = Object.fromEntries(createSources(new Fetcher(logger)).map((s) => [s.id, s.label || s.id]));

const seg = (config) => 'z' + zlib.deflateRawSync(JSON.stringify(config)).toString('base64url');
const cfg = {
  source_fourkhdhubone: 'on',
  source_vidlink2: 'on',
  formatter_name: '{addon.name} • {stream.quality}',
  formatter_description: '{stream.title}',
};
const url = `${PROD}/${encodeURIComponent(seg(cfg))}/stream/movie/${MOVIE}.json`;
const r = await fetch(url);
const body = await r.json();
const streams = body.streams || [];
console.log(`status=${r.status} cards=${streams.length}`);

let pass = 0, fail = 0;
const t = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ok ${name}${extra ? ' — ' + extra : ''}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

t('stream round delivered cards', streams.length > 0, `${streams.length}`);
const validLabels = new Set(['4KHDHub', 'VidLink']);
const bad = streams.filter((s) => !validLabels.has(String(s.name || '').split(' • ')[0]));
t('every card name starts with a real source label ({addon.name} law)', streams.length > 0 && bad.length === 0,
  bad.length ? `bad e.g. ${JSON.stringify(String(bad[0].name).slice(0, 50))}` : `e.g. ${JSON.stringify(String(streams[0]?.name).slice(0, 60))}`);
t('no card renders the instance brand PhoeniX', streams.length > 0 && streams.every((s) => !String(s.name).includes('PhoeniX')));
const sources = new Set(streams.map((s) => String(s.name || '').split(' • ')[0]));
t('at least one source label observed', sources.size > 0 && [...sources].some((x) => validLabels.has(x)), [...sources].join('|'));
console.log(`\nTASK385-PROD: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
