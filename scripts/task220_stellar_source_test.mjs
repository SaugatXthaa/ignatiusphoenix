#!/usr/bin/env node
// Task 220 — harness: rebuilt Stellar source against real upstream.
'use strict';
import { Stellar } from '../src/source/Stellar.js';
import { Fetcher } from '../src/utils/Fetcher.js';
import { TmdbId } from '../src/utils/id.js';

const logger = { log: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const fetcher = new Fetcher(logger);

const ctx = { hostUrl: new URL('https://ignatiusphoenix-r82q.onrender.com'), id: 't220', ip: '127.0.0.1', config: {} };

async function run(label, type, rawId) {
  const src = new Stellar(fetcher);
  const t0 = Date.now();
  try {
    const res = await src.handleInternal(ctx, type, rawId);
    console.log(`${label}: ${res.length} cards (${Date.now() - t0}ms)`);
    for (const r of res.slice(0, 6)) {
      const q = r.meta?.resolution || r.meta?.quality || '';
      console.log(`  - ${(r.meta?.serverName || '?')}${q ? ' ' + q : ''} | ${r.url.href.slice(0, 76)}`);
    }
    return res;
  } catch (e) {
    console.log(`${label}: ERR ${e?.message || e}`);
    return [];
  }
}

const movie = await run('Inception (m)', 'movie', { id: 27205 });
const series = await run('Breaking Bad S1E1 (s)', 'series', { id: 1396, season: 1, episode: 1 });
const anime = await run('Frieren S1E1 (a)', 'series', { id: 209867, season: 1, episode: 1 });

const all = [...movie, ...series, ...anime];
const fourK = all.filter(r => r.meta?.height === 2160 || /4k|2160/i.test(`${r.meta?.resolution || ''}${r.meta?.serverName || ''}`));
console.log(`\n4K-class cards across probes: ${fourK.length}`);
console.log('subtitles on first movie card:', movie[0]?.subtitles?.length ?? 0);
process.exit(0);
