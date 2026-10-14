// Task 278 — keyless dual-pairing + per-lang-cap probe (fake wyzie fetcher).
// Proves against the CURRENT engine:
//   A. per-language cap: 10 en candidates → MAX_PER_LANG (6) shipped, 4 dropped
//   B. secondary list containing the primary's language ('en','es') →
//      `if (pl === sl) break;` kills the inner loop → ZERO dual tracks
//   C. multiple secondaries (es, fr) → only ONE dual per primary (first wins)
import assert from 'node:assert';

const SP = await import('../src/utils/subtitleProviders.js');

const ROWS = [
  ...Array.from({ length: 10 }, (_, i) => ({ url: `https://sub.wyzie.io/f/en${i}.srt`, language: 'en', isHearingImpaired: false })),
  ...Array.from({ length: 4 }, (_, i) => ({ url: `https://sub.wyzie.io/f/es${i}.srt`, language: 'es', isHearingImpaired: false })),
  ...Array.from({ length: 3 }, (_, i) => ({ url: `https://sub.wyzie.io/f/fr${i}.srt`, language: 'fr', isHearingImpaired: false })),
];
const fakeFetcher = { async fetchWithTimeout(_c, url) { return { status: 200, headers: {}, data: JSON.stringify(ROWS) }; } };
const base = { imdbId: 'tt0111161', type: 'movie', hostUrl: 'https://addon.test', dual: true, keys: { wyzie_api_key: 'k' } };

// A. cap check — 10 en candidates, en only
{
  const r = await SP.fetchProviderSubtitles(fakeFetcher, {}, { ...base, syncId: 't278a', primaryLangs: ['en'], secondaryLangs: [] });
  const enTracks = r.tracks.filter((t) => t.lang === 'en');
  console.log(`A. 10 en candidates → ${enTracks.length} shipped (MAX_PER_LANG=${enTracks.length === 10 ? 'unlimited' : enTracks.length})`);
  console.log(`   logs: ${r.logs.join(' | ')}`);
}

// B. secondary includes primary's language
{
  const r = await SP.fetchProviderSubtitles(fakeFetcher, {}, { ...base, syncId: 't278b', primaryLangs: ['en'], secondaryLangs: ['en', 'es'] });
  const duals = r.tracks.filter((t) => t.dual);
  console.log(`B. secondary=[en,es] → ${duals.length} dual tracks: [${duals.map((d) => d.lang).join(', ')}]`);
}

// C. multiple secondaries
{
  const r = await SP.fetchProviderSubtitles(fakeFetcher, {}, { ...base, syncId: 't278c', primaryLangs: ['en'], secondaryLangs: ['es', 'fr'] });
  const duals = r.tracks.filter((t) => t.dual);
  console.log(`C. secondary=[es,fr] → ${duals.length} dual tracks: [${duals.map((d) => d.lang).join(', ')}]`);
}

// D. multiple primaries × multiple secondaries
{
  const r = await SP.fetchProviderSubtitles(fakeFetcher, {}, { ...base, syncId: 't278d', primaryLangs: ['en', 'es'], secondaryLangs: ['es', 'fr'] });
  const duals = r.tracks.filter((t) => t.dual);
  console.log(`D. primary=[en,es] secondary=[es,fr] → ${duals.length} dual tracks: [${duals.map((d) => d.lang).join(', ')}]`);
}

console.log('\n(probe complete — expectations documented in Task 278)');
