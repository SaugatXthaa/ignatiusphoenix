// Task 599 — local engine probe: run fetchProviderSubtitles in the SANDBOX
// (different egress than Render) for the exact titles/languages the owner
// reports broken. Isolates CODE bugs from Render-egress effects: if the same
// fp-class ships N providers locally while prod ships tsdb-only, the delta
// is egress; if local also ships tsdb-only, the code is the suspect.
// r2: adds the Task-599 all-languages fallback case (primary/secondary NULL)
// and the owner's report title (The Dog Stars, tmdb 1384216).
import { Fetcher } from '../src/utils/Fetcher.js';
import { fetchProviderSubtitles, decodeTrackRef } from '../src/utils/subtitleProviders.js';

const fetcher = new Fetcher(console);
const BASE = process.env.T599_BASE || 'http://localhost:0';
const ctx = { hostUrl: BASE };

const CASES = [
  { label: 'The Dog Stars movie en (the owner report)', type: 'movie', tmdbId: 1384216, primary: ['en'] },
  { label: 'The Dog Stars ALL-LANGUAGES (unconfigured install: null lists)', type: 'movie', tmdbId: 1384216, primary: null, secondary: null },
  { label: 'Inception movie multi (en,es,hi + ta,ko dual)', type: 'movie', tmdbId: 27205, primary: ['en', 'es', 'hi'], secondary: ['ta', 'ko'], dual: true },
  { label: 'GoT S1E1 multi', type: 'series', tmdbId: 1399, season: 1, episode: 1, primary: ['en', 'es'], secondary: ['ko'] },
  { label: 'Frieren S1E1 anime multi', type: 'series', tmdbId: 209867, season: 1, episode: 1, primary: ['en', 'ja'], secondary: ['es'] },
];

for (const c of CASES) {
  const t0 = Date.now();
  const out = await fetchProviderSubtitles(fetcher, ctx, {
    tmdbId: c.tmdbId, type: c.type, season: c.season, episode: c.episode,
    hostUrl: BASE, syncId: 'task599-local',
    primaryLangs: c.primary, secondaryLangs: c.secondary,
    dual: Boolean(c.dual),
    keys: {}, keysDisabled: true,
    verifyInlineBudgetMs: 9000,
    excludeThrottled: true,
  });
  const byP = {};
  const byLang = {};
  for (const t of out.tracks) {
    try {
      const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(t.url);
      const ref = decodeTrackRef(m[1]);
      const pid = ref.p === 'dual' ? `dual(${ref.a?.p}+${ref.b?.p})` : ref.p;
      byP[pid] = (byP[pid] || 0) + 1;
    } catch { /* count failure never breaks the probe */ }
    const lc = String(t.lang || '').toLowerCase();
    byLang[lc] = (byLang[lc] || 0) + 1;
  }
  console.log(`\n=== ${c.label}`);
  console.log(`  ${Date.now() - t0}ms tracks=${out.tracks.length} unverified=${out.unverified}`);
  console.log('  byProvider(ship):', JSON.stringify(byP));
  console.log('  byLang:', JSON.stringify(byLang));
  console.log('  logs:');
  for (const l of out.logs.slice(-14)) console.log('   ·', l);
}
process.exit(0);
