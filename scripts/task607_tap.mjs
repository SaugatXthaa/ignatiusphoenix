// Task 607: fetch-tap probe — monkey-patch global fetch to trace which
// upstream the source calls and what it answers. Usage: node task607_tap.mjs <srcId> <type> <tmdbId>
import { createSources } from '../src/source/index.js';
import { Fetcher } from '../src/utils/Fetcher.js';

const target = process.argv[2];
const type = process.argv[3] || 'series';
const id = process.argv[4] || 'tmdb:209867:1:1';

const orig = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  const u = String(url).replace(/\?.*$/, '');
  const t0 = Date.now();
  try {
    const r = await orig(url, opts);
    const body = r.headers.get('content-type')?.includes('json') ? await r.clone().text().catch(() => '') : '';
    console.log(`TAP ${r.status} ${Date.now() - t0}ms ${u} ${body ? 'len=' + body.length : ''}`);
    if (body && body.length < 400 && r.status !== 200) console.log('    body:', body.slice(0, 200));
    return r;
  } catch (e) {
    console.log(`TAP ERR ${Date.now() - t0}ms ${u} :: ${e.message}`);
    throw e;
  }
};

const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
const fetcher = new Fetcher(logger);
const srcs = createSources(fetcher);
const src = srcs.find(s => s.id === target);
if (!src) { console.log('NOT FOUND'); process.exit(1); }

console.log('=== tap-probing', src.id, type, id, '===');
const ctx = { hostUrl: 'http://localhost:8000', id: 'local', ip: '127.0.0.1', config: { multi: 'on', en: 'on' } };
const parsed = { type: type === 'series' ? 'series' : 'movie', id: id.replace('tmdb:', ''), season: 1, episode: 1 };
try {
  const res = await src.handle(ctx, parsed.type, parsed);
  const streams = res?.streams || res || [];
  console.log(`done cards=${streams.length}`);
  streams.slice(0, 5).forEach((s, i) => console.log(' ', i, (s.name || '').slice(0, 55), '|', (s.description || '').replace(/\n/g, ' ').slice(0, 60)));
} catch (e) {
  console.log('ERROR:', e.message);
}
