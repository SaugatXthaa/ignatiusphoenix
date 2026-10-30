#!/usr/bin/env node
// Task 400c — in-engine diagnostic: why do SubDL/Jimaku deliver 0 in-pipeline
// while their direct APIs return rows with the NEW keys? Runs
// fetchProviderSubtitles LOCALLY with the engine's own logs printed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const keys = {};
for (const line of readFileSync('/home/z/my-project/.secrets/subtitle_keys.env', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z]+)\s*=\s*(\S+)\s*$/);
  if (m) keys[m[1]] = m[2];
}
const { fetchProviderSubtitles } = await import(path.join(REPO, 'src/utils/subtitleProviders.js'));

// minimal fetcher adapter mirroring fetchWithTimeout semantics
const fetcher = {
  async fetchWithTimeout(ctx, url, { timeout = 15000, headers = {}, method, data } = {}) {
    const res = await fetch(url, { headers, method, body: data, signal: AbortSignal.timeout(timeout) });
    const text = await res.text();
    return { status: res.status, headers: res.headers, data: text };
  },
};

const cases = [
  { label: 'Shawshank tt0111161 (movie, en)', q: { imdbId: 'tt0111161', tmdbId: 278, type: 'movie', id: 'tt0111161' } },
  { label: 'Frieren tt2085069 (series, en+ja)', q: { imdbId: 'tt2085069', tmdbId: 209867, type: 'tv', id: 'tt2085069', season: 1, episode: 1 }, langs: ['en', 'ja'] },
];

for (const c of cases) {
  console.log(`\n=== ${c.label} ===`);
  try {
    const r = await fetchProviderSubtitles(fetcher, { hostUrl: new URL('https://ignatiusphoenix-7u20.onrender.com') }, {
      ...c.q,
      keys: {
        subsource_api_key: keys.SUBSOURCE,
        subdl_api_key: keys.SUBDL,
        wyzie_api_key: keys.WYZIE,
        jimaku_api_key: keys.JIMAKU,
      },
      primaryLangs: c.langs || ['en'],
      secondaryLangs: [],
    });
    const tracks = r?.tracks || [];
    console.log(`tracks: ${tracks.length}`);
    console.log('LOGS:');
    for (const l of r?.logs || []) console.log('  ·', l);
  } catch (e) {
    console.log('ENGINE ERROR:', e?.message || e);
  }
}
process.exit(0);
