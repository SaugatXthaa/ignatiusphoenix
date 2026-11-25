// Task 624 — first-wave verification probe (sandbox).
// Forces SUBS_FIRST_WAVE_MS=1500 so the wave fires mid-fan against REAL
// providers: ① the engine resolves fast with a verified subset, ② the
// continuation upgrades the search cache to the full set (visible on the
// second call ~20s later), ③ no crash / unhandled rejection.
process.env.SUBS_FIRST_WAVE_MS = '1500';
const { Fetcher } = await import('../src/utils/Fetcher.js');
const { fetchProviderSubtitles } = await import('../src/utils/subtitleProviders.js');

const fetcher = new Fetcher(console);
const ctx = { hostUrl: 'http://localhost:0' };
const opts = {
  tmdbId: 209867, type: 'series', season: 1, episode: 1, // Frieren S1E1
  hostUrl: 'http://localhost:0', syncId: 'task624-wave-probe',
  primaryLangs: ['en', 'ja'], secondaryLangs: ['es'], dual: true,
  keys: {}, keysDisabled: true,
  verifyInlineBudgetMs: 9000,
  excludeThrottled: true,
};

const t0 = Date.now();
const wave = await fetchProviderSubtitles(fetcher, ctx, { ...opts });
const waveMs = Date.now() - t0;
console.log(`WAVE CALL: ${waveMs}ms tracks=${wave.tracks.length} unverified=${wave.unverified}`);
console.log('  wave logs tail:', JSON.stringify(wave.logs.filter((l) => /first-wave|ship/.test(l))));

await new Promise((r) => setTimeout(r, 20000)); // let the continuation finish

const t1 = Date.now();
const full = await fetchProviderSubtitles(fetcher, ctx, { ...opts });
console.log(`UPGRADE CALL: ${Date.now() - t1}ms tracks=${full.tracks.length} unverified=${full.unverified}`);
console.log('  upgrade logs tail:', JSON.stringify(full.logs.filter((l) => /first-wave|ship|upgrade|drain/.test(l))));
console.log(`VERDICT: ${full.tracks.length >= wave.tracks.length ? 'upgrade >= wave (OK)' : 'REGRESSION: upgrade smaller than wave'}`);
process.exit(0);
