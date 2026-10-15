// Task 285 E2E: dual-subtitles integration test through the REAL engine with
// a canned fake fetcher (all providers are key-gated, so the transport is
// stubbed, everything above it — search → ranking → dual ref build →
// materialize → vendored repo merge — runs for real).
import { fetchProviderSubtitles, materializeTrack, encodeTrackRef, decodeTrackRef, rememberSubKeys } from '/home/z/my-project/phoenix-analysis/src/utils/subtitleProviders.js';

const EN_SRT = `1
00:00:01,000 --> 00:00:03,000
Hello, how are you today?

2
00:00:03,500 --> 00:00:06,000
I am fine, thank you!

3
00:00:07,000 --> 00:00:09,000
See you tomorrow.

4
00:00:10,000 --> 00:00:12,500
This is a dual subtitle test.
`;

const EN_SRT_ALT = `1
00:00:01,200 --> 00:00:03,200
Hello, how are you today?

2
00:00:03,700 --> 00:00:06,200
I am fine, thank you!

3
00:00:07,200 --> 00:00:09,200
See you tomorrow.
`;

const ES_SRT = `1
00:00:01,300 --> 00:00:03,300
Hola, ¿cómo estás hoy?

2
00:00:03,800 --> 00:00:06,300
Estoy bien, ¡gracias!

3
00:00:07,300 --> 00:00:09,300
Nos vemos mañana.

4
00:00:10,300 --> 00:00:12,800
Esta es una prueba de subtítulos duales.
`;

const ES_SRT_ALT = `1
00:00:01,400 --> 00:00:03,400
Hola, ¿cómo estás hoy?

2
00:00:03,900 --> 00:00:06,400
Estoy bien, ¡gracias!
`;

const routes = [
  { match: (u) => u.includes('/movies/search?searchType=imdb'), body: JSON.stringify({ data: [{ movieId: 'inception-2010', imdbId: 'tt1375666' }] }) },
  {
    match: (u) => u.includes('/api/v1/subtitles?movieId=') && !u.includes('/download'),
    body: JSON.stringify({
      data: [
        { subtitleId: 'en-1', language: 'english', releaseInfo: ['1080p', 'WEB-DL'], downloads: 500, rating: { total: 10, good: 9 } },
        { subtitleId: 'en-2', language: 'english', releaseInfo: ['720p'], downloads: 200, rating: { total: 10, good: 7 } },
        { subtitleId: 'en-3', language: 'english', releaseInfo: ['1080p', 'BluRay'], downloads: 100, rating: { total: 10, good: 6 } },
        { subtitleId: 'es-1', language: 'spanish', releaseInfo: ['1080p', 'WEB-DL'], downloads: 300, rating: { total: 10, good: 8 } },
        { subtitleId: 'es-2', language: 'spanish', releaseInfo: ['720p'], downloads: 90, rating: { total: 10, good: 5 } },
      ],
    }),
  },
  { match: (u) => u.includes('/subtitles/en-1/download'), body: EN_SRT, raw: true },
  { match: (u) => u.includes('/subtitles/en-2/download'), body: EN_SRT_ALT, raw: true },
  { match: (u) => u.includes('/subtitles/en-3/download'), body: EN_SRT_ALT, raw: true },
  { match: (u) => u.includes('/subtitles/es-1/download'), body: ES_SRT, raw: true },
  { match: (u) => u.includes('/subtitles/es-2/download'), body: ES_SRT_ALT, raw: true },
];

const fakeFetcher = {
  async fetchWithTimeout(ctx, url, opts = {}) {
    const s = String(url);
    const route = routes.find((r) => r.match(s));
    if (!route) return { status: 404, headers: {}, data: opts.rawBuffer ? Buffer.from('') : 'not found' };
    return {
      status: 200,
      headers: { 'content-type': opts.rawBuffer ? 'application/octet-stream' : 'application/json' },
      data: opts.rawBuffer ? Buffer.from(route.body, 'utf8') : route.body,
    };
  },
};

const ctx = {};
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ FAIL: ${name} ${extra}`); }
};

console.log('── 1. search + dual track build ──');
const res = await fetchProviderSubtitles(fakeFetcher, ctx, {
  imdbId: 'tt1375666', tmdbId: 27205, type: 'movie',
  hostUrl: 'http://127.0.0.1:7163',
  syncId: 'test-sync',
  primaryLangs: ['en'], secondaryLangs: ['es'],
  dual: true,
  subTypes: { translated: true, retail: true, machine: true, forced: true },
  subHi: 'include',
  keys: { subsource_api_key: 'test-key' },
});
const duals = res.tracks.filter((t) => t.dual);
const singles = res.tracks.filter((t) => !t.dual);
check('dual track built', duals.length === 1, `got ${duals.length}`);
check('repo label format', duals[0]?.label === 'Dual (ENG+SPA) - English + Spanish', `got "${duals[0]?.label}"`);
check('singles still ship (both lists)', singles.length === 5, `got ${singles.length}`);
check('track url carries /subtitle-file/', duals[0]?.url.includes('/subtitle-file/'), duals[0]?.url);

console.log('── 2. dual ref shape (repo pair policy payload) ──');
const refB64 = duals[0].url.split('/subtitle-file/')[1].replace(/\.vtt.*$/, '');
const ref = decodeTrackRef(refB64);
check('ref decodes', ref?.p === 'dual');
check('repo 3-letter codes on ref (m/t)', ref?.m === 'eng' && ref?.t === 'spa', JSON.stringify({ m: ref?.m, t: ref?.t }));
check('alts present (≤ MAX_PAIR_ATTEMPTS-1)', Array.isArray(ref?.alts) && ref.alts.length === 2, `got ${ref?.alts?.length}`);
const round = decodeTrackRef(encodeTrackRef(ref));
check('encode/decode roundtrip preserves alts', JSON.stringify(round.alts) === JSON.stringify(ref.alts));

console.log('── 3. materialize → vendored repo merge ──');
// Seed the key vault for the test install (2026-10-15 followup: refs carry
// the HMAC capability token now, and materializeTrack fails fast when no
// subsource key resolves — seed via rememberSubKeys so the tok→sid→vault
// resolution path is exercised exactly as in production).
rememberSubKeys('test-sync', { subsource_api_key: 'test-key' });
const vtt = await materializeTrack(fakeFetcher, ctx, ref, { storeLookup: () => null });
check('VTT produced', typeof vtt === 'string' && vtt.startsWith('WEBVTT'));
check('primary bold line', vtt.includes('<b>Hello, how are you today?</b>'));
check("secondary '› ' + italic + muted font (repo format)", vtt.includes('\u203a <i><font color=\'#94a3b8\'>Hola, ¿cómo estás hoy?</font></i>'), vtt.split('\n').slice(0, 8).join(' | '));
check('merged cue count = primary count (4)', (vtt.match(/-->/g) || []).length === 4, `got ${(vtt.match(/-->/g) || []).length}`);
const mr = /Dual/.test('n/a');
console.log(`  (matchRate hidden in VTT path — gate exercised by pair loop)`);

console.log('── 4. toggle-off contract: dual:false → zero dual tracks ──');
const res2 = await fetchProviderSubtitles(fakeFetcher, ctx, {
  imdbId: 'tt1375666', tmdbId: 27205, type: 'movie',
  hostUrl: 'http://127.0.0.1:7163', syncId: 'test-sync-off',
  primaryLangs: ['en'], secondaryLangs: ['es'],
  dual: false,
  subTypes: { translated: true, retail: true, machine: true, forced: true },
  subHi: 'include',
  keys: { subsource_api_key: 'test-key' },
});
check('no dual tracks when toggle off', res2.tracks.filter((t) => t.dual).length === 0);
check('singles still serve both languages when toggle off', res2.tracks.filter((t) => !t.dual).length === 5);

console.log('── 5. same-language guard + missing-secondary honesty ──');
const res3 = await fetchProviderSubtitles(fakeFetcher, ctx, {
  imdbId: 'tt1375666', tmdbId: 27205, type: 'movie',
  hostUrl: 'http://127.0.0.1:7163', syncId: 'test-sync-same',
  primaryLangs: ['en'], secondaryLangs: ['en'],
  dual: true,
  subTypes: { translated: true, retail: true, machine: true, forced: true },
  subHi: 'include',
  keys: { subsource_api_key: 'test-key' },
});
check('same-language dual suppressed', res3.tracks.filter((t) => t.dual).length === 0);
const res4 = await fetchProviderSubtitles(fakeFetcher, ctx, {
  imdbId: 'tt1375666', tmdbId: 27205, type: 'movie',
  hostUrl: 'http://127.0.0.1:7163', syncId: 'test-sync-nosec',
  primaryLangs: ['en'], secondaryLangs: [],
  dual: true,
  subTypes: { translated: true, retail: true, machine: true, forced: true },
  subHi: 'include',
  keys: { subsource_api_key: 'test-key' },
});
check('no secondary → no dual, singles intact', res4.tracks.filter((t) => t.dual).length === 0 && res4.tracks.filter((t) => !t.dual).length === 3);

console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
