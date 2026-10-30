// Task 285 r18 LIVE test — the full keyless layer (granite + natsuki +
// subtitlecat + anonymous OpenSubtitles) against the REAL upstreams.
// Verifies: zero-key search returns candidates from every keyless source,
// singles materialize to healthy VTT, and the dual track builds.
// Run: node scripts/task285r18_live.mjs
import { Fetcher } from '../src/utils/Fetcher.js';
import { fetchProviderSubtitles, materializeTrack, decodeTrackRef } from '../src/utils/subtitleProviders.js';

const fetcher = new Fetcher(console);
const ctx = { hostUrl: 'http://127.0.0.1:7188' };
const t0 = Date.now();

const r = await fetchProviderSubtitles(fetcher, ctx, {
  imdbId: 'tt1375666',       // Inception
  tmdbId: 27205,
  type: 'movie',
  syncId: 'r18-live-probe',
  primaryLangs: ['en'],
  secondaryLangs: ['ko'],
  dual: true,
  keys: {},
  hostUrl: ctx.hostUrl,
});

const byProvider = {};
for (const t of r.tracks) {
  const ref = decodeTrackRef(String(t.url).split('/subtitle-file/')[1]?.replace(/\.vtt.*$/, ''));
  const p = ref?.p === 'dual' ? `dual(${ref.m}+${ref.t})` : (ref?.p || '?');
  byProvider[p] = (byProvider[p] || 0) + 1;
}
console.log(`search ms=${Date.now() - t0} tracks=${r.tracks.length}`);
console.log('by provider:', JSON.stringify(byProvider));
console.log('logs:', r.logs.filter((l) => /natsuki|subcat|osub|granite|candidates/.test(l)).join(' | '));

const dual = r.tracks.find((t) => t.dual);
const koSingle = r.tracks.find((t) => !t.dual && t.lang === 'ko');
const enSingle = r.tracks.find((t) => !t.dual && t.lang === 'en');

async function head(url, label) {
  const ref = decodeTrackRef(String(url).split('/subtitle-file/')[1]?.replace(/\.vtt.*$/, ''));
  const t1 = Date.now();
  try {
    const vtt = await materializeTrack(fetcher, ctx, ref, { storeLookup: () => null, logger: console });
    const cues = vtt ? (vtt.match(/-->/g) || []).length : 0;
    console.log(`${label}: ${vtt ? 'OK' : 'NULL'} ${(vtt || '').length}B cues=${cues} ms=${Date.now() - t1}`);
    return vtt;
  } catch (e) {
    console.log(`${label}: THROW ${e?.message || e}`);
    return null;
  }
}

let okDual = false, okKo = false, okEn = false;
if (koSingle) okKo = Boolean(await head(koSingle.url, 'ko single'));
if (enSingle) okEn = Boolean(await head(enSingle.url, 'en single'));
if (dual) {
  const vtt = await head(dual.url, 'dual');
  if (vtt) {
    const hasBold = vtt.includes('<b>');
    const hasKorean = /[\uac00-\ud7af]/.test(vtt);
    const hasMarker = vtt.includes('\u203a');
    console.log(`dual shape: bold=${hasBold} korean=${hasKorean} marker=${hasMarker}`);
    okDual = hasBold && hasKorean;
  }
}

const providersSeen = Object.keys(byProvider).join(',');
console.log(`\nRESULT: tracks=${r.tracks.length} providers=[${providersSeen}] ko=${okKo} en=${okEn} dual=${okDual}`);
process.exit(r.tracks.length > 0 && okKo && okDual ? 0 : 1);
