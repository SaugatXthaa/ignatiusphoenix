// Task 282 — direct-engine probe: verify the Jimaku ladder (with the NEW
// rung-3 AniList-name candidates) and the multi-provider engine WITHOUT the
// /subtitles route's ~5.5s bounded race. Real keys from env (T275_*_KEY or
// T275_*_API_KEY), real Fetcher, generous time.
//
// Usage: node scripts/task282_engine_probe.mjs

import { Fetcher } from '../src/utils/Fetcher.js';
import { fetchProviderSubtitles } from '../src/utils/subtitleProviders.js';

const K = (n, dflt) => process.env[`T275_${n}_KEY`] || process.env[`T275_${n}_API_KEY`] || dflt || '';
// Engine contract: keys are keyed by each provider's CONFIG key name (the
// same shape the install config carries — SUB_PROVIDERS.filter(p => keys[p.configKey])).
const keys = {
  subsource_api_key: K('SUBSOURCE'),
  subdl_api_key: K('SUBDL'),
  wyzie_api_key: K('WYZIE'),
  jimaku_api_key: K('JIMAKU'),
};
console.log('keys present:', Object.entries(keys).map(([k, v]) => `${k}:${v ? 'yes' : 'NO'}`).join(' '));

const fetcher = new Fetcher();
const ctx = undefined; // Fetcher.fetchWithTimeout tolerates an undefined ctx (fake-fetcher probe pattern)
const HOST = 'http://127.0.0.1:7000';

// 1) Frieren S1E1 (tv, tmdb 209867) — the Task 270 anilist-ladder fixture.
{
  const t0 = Date.now();
  const out = await fetchProviderSubtitles(fetcher, ctx, {
    type: 'tv', tmdbId: 209867, season: 1, episode: 1,
    primaryLangs: ['en', 'ja'], secondaryLangs: [], dual: false,
    hostUrl: HOST, syncId: 't282probe', keys,
  });
  const tracks = out.tracks || [];
  const byProvider = {};
  for (const t of tracks) byProvider[t.provider] = (byProvider[t.provider] || 0) + 1;
  console.log(`FRIEREN S1E1: ${tracks.length} tracks in ${Date.now() - t0}ms :: ${JSON.stringify(byProvider)}`);
  const ja = tracks.filter((t) => t.lang === 'ja').length;
  const en = tracks.filter((t) => t.lang === 'en').length;
  console.log(`FRIEREN ja=${ja} en=${en} — jimaku ${byProvider.jimaku || 0}`);
  for (const l of out.logs || []) console.log('  [log]', l);
}

// 2) Inception (movie, tmdb 27205) — multi-provider mix + dual pairing inputs.
{
  const t0 = Date.now();
  const out = await fetchProviderSubtitles(fetcher, ctx, {
    type: 'movie', tmdbId: 27205,
    primaryLangs: ['en'], secondaryLangs: ['ko', 'ne'], dual: true,
    hostUrl: HOST, syncId: 't282probe', keys,
  });
  const tracks = out.tracks || [];
  const byProvider = {};
  for (const t of tracks) {
    const p = t.label?.endsWith('(Dual)') ? 'dual' : (t.label?.match(/\((\w+)\)$/)?.[1]?.toLowerCase() || '?');
    byProvider[p] = (byProvider[p] || 0) + 1;
  }
  console.log(`INCEPTION: ${tracks.length} tracks in ${Date.now() - t0}ms :: ${JSON.stringify(byProvider)}`);
  const duals = tracks.filter((t) => t.label?.endsWith('(Dual)')).length;
  console.log(`INCEPTION dual tracks listed: ${duals}`);
  for (const l of out.logs || []) console.log('  [log]', l);
}
console.log('ENGINE_PROBE DONE');
