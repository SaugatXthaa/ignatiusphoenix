#!/usr/bin/env node
// Task 400f — jimaku ladder diag with the REAL Fetcher class on Naruto
// (tmdb 31910, tv S1E1, en+ja) — the engine's own logs show exactly which
// rung of the jimaku ladder lands or dies.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const keys = {};
for (const line of readFileSync('/home/z/my-project/.secrets/subtitle_keys.env', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z]+)\s*=\s*(\S+)\s*$/);
  if (m) keys[m[1].toLowerCase() + '_api_key'] = m[2];
}

const { Fetcher } = await import(path.join(REPO, 'src/utils/Fetcher.js'));
const { fetchProviderSubtitles, decodeTrackRef } = await import(path.join(REPO, 'src/utils/subtitleProviders.js'));

const fetcher = new Fetcher({ info: () => { }, warn: () => { }, error: () => { }, log: () => { } });

console.log('=== Naruto tt0388629 (tmdb 31910, tv S1E1, en+ja) — real Fetcher ===');
const r = await fetchProviderSubtitles(fetcher, { hostUrl: 'https://ignatiusphoenix-7u20.onrender.com' }, {
  imdbId: 'tt0388629', tmdbId: 31910, type: 'tv', id: 'tt0388629', season: 1, episode: 1,
  keys,
  primaryLangs: ['en', 'ja'],
  secondaryLangs: [],
});
console.log('tracks:', (r?.tracks || []).length);
const byP = {};
for (const t of r?.tracks || []) {
  let p = '?';
  try { const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(t.url); p = decodeTrackRef(m[1])?.p || '?'; } catch { }
  byP[p] = (byP[p] || 0) + 1;
}
console.log('by provider:', JSON.stringify(byP));
console.log('LOGS:');
for (const l of r?.logs || []) console.log('  ·', l);
process.exit(0);
