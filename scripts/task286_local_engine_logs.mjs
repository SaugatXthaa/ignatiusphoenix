// Task 286 — run fetchProviderSubtitles LOCALLY with the probe account's keys
// to capture the FULL engine logs (the /subtitles header only shows the last).
// This pinpoints why every keyed provider contributes zero candidates.
import { createRequire } from 'node:module';
const require_ = createRequire(import.meta.url);
const { fetchProviderSubtitles } = await import('../src/utils/subtitleProviders.js');
const { Fetcher } = await import('../src/utils/Fetcher.js');

const KEYS = {
  subsource_api_key: 'sk_probe_dummy_0123456789abcdef0123456789abcdef',
  subdl_api_key: '9FGtT1tQMroz87mUBip1HxuvWlm18EpZ', // the user's real SubDL key (screenshot)
  wyzie_api_key: 'wyzie-probe-dummy-0123456789abcdef0123',
  jimaku_api_key: 'AAAAAAAAprobedummy0123456789abcdefghij',
};

const fetcher = new Fetcher();
const out = await fetchProviderSubtitles(
  fetcher,
  { hostUrl: 'https://ignatiusphoenix-r82q.onrender.com' },
  {
    imdbId: 'tt1375666',           // Infinity Castle (anime feature)
    tmdbId: 1311031,
    type: 'movie',
    hostUrl: 'https://ignatiusphoenix-r82q.onrender.com',
    syncId: 'task286-local',
    primaryLangs: ['en'],
    secondaryLangs: ['ko', 'ar', 'ja'],
    dual: true,
    keys: KEYS,
    keysDisabled: false,
  },
);
console.log('tracks:', out.tracks?.length);
const byP = {};
for (const t of out.tracks || []) {
  try {
    const m = String(t.url).match(/\/subtitle-file\/([^/?#]+?)(?:\.vtt)?(?:[?#].*)?$/);
    let b = m[1].replace(/-/g, '+').replace(/_/g, '/'); while (b.length % 4) b += '=';
    const ref = JSON.parse(Buffer.from(b, 'base64url').toString('utf8'));
    byP[ref.p] = (byP[ref.p] || 0) + 1;
  } catch { byP.err = (byP.err || 0) + 1; }
}
console.log('byProvider:', JSON.stringify(byP));
console.log('--- FULL ENGINE LOGS ---');
for (const l of out.logs || []) console.log('  ' + l);
