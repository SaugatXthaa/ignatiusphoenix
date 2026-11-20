// Task 607: local probe of individual sources — same shape /debug/source uses.
import { createSources } from '../src/source/index.js';
import { Fetcher } from '../src/utils/Fetcher.js';

const target = process.argv[2];
const type = process.argv[3] || 'series';
const id = process.argv[4] || 'tmdb:209867:1:1';
// season/episode can ride the id (tmdb:209867:2:10) or follow as args 5/6
const parts = id.split(':');
const season = Number(process.argv[5] || parts[2] || 1) || 1;
const episode = Number(process.argv[6] || parts[3] || 1) || 1;

const logger = { info: () => {}, warn: () => {}, error: (m) => console.log('  [fetcher-error]', String(m).slice(0, 120)), debug: () => {} };
const fetcher = new Fetcher(logger);
const srcs = createSources(fetcher);
const src = srcs.find(s => s.id === target);
if (!src) { console.log('NOT FOUND'); process.exit(1); }

console.log('probing', src.id, type, id);
const t0 = Date.now();
const ctx = { hostUrl: 'http://localhost:8000', id: 'local', ip: '127.0.0.1', config: { multi: 'on', en: 'on' } };
try {
  const parsed = { type: type === 'series' ? 'series' : 'movie', id: id.replace('tmdb:', '').split(':')[0], season, episode };
  const res = await src.handle(ctx, parsed.type, parsed);
  const streams = res?.streams || res || [];
  console.log(`done ${Date.now() - t0}ms cards=${streams.length}`);
  streams.slice(0, 6).forEach((s, i) => console.log(' ', i, (s.name || '').slice(0, 60), '|', (s.description || '').replace(/\n/g, ' ').slice(0, 70)));
} catch (e) {
  console.log('ERROR', Date.now() - t0, 'ms:', e.message, '\n', (e.stack || '').split('\n').slice(0, 5).join('\n'));
}
