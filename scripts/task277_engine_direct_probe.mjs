// Task 277 — call fetchProviderSubtitles DIRECTLY (no HTTP) and dump logs[]
// to see per-provider candidate counts and where tracks get cut.
import { readFileSync } from 'node:fs';
const raw = readFileSync('/home/z/my-project/secrets.env', 'utf8');
const KEYS = {};
for (const m of raw.matchAll(/^\s*T275_(SUBSOURCE|SUBDL|WYZIE|JIMAKU)_API_KEY\s*=\s*(\S+)\s*$/gm)) {
  KEYS[m[1].toLowerCase() + '_api_key'] = m[2];
}
const { fetchProviderSubtitles } = await import('../src/utils/subtitleProviders.js');
const fakeFetcher = {
  async fetchWithTimeout(ctx, url, opts = {}) {
    const r = await fetch(url, { headers: opts.headers || {}, method: opts.method || 'GET', body: opts.data });
    const buf = await r.arrayBuffer();
    return { status: r.status, headers: Object.fromEntries(r.headers), data: new TextDecoder().decode(buf) };
  },
};
const res = await fetchProviderSubtitles(fakeFetcher, { hostUrl: 'http://127.0.0.1:7340' }, {
  imdbId: 'tt32338669', tmdbId: null, type: 'movie', season: undefined, episode: undefined,
  hostUrl: 'http://127.0.0.1:7340', syncId: 'task277-direct',
  primaryLangs: ['en'], secondaryLangs: ['hi', 'ta', 'te', 'es'],
  dual: false, subTypes: undefined, subHi: undefined, keys: KEYS,
  storeLookup: () => null,
});
console.log('LOGS:');
for (const l of res.logs) console.log('  ·', l);
console.log('TRACKS:', res.tracks.length);
for (const t of res.tracks) console.log('  ·', t.label, '| lang=', t.lang);
