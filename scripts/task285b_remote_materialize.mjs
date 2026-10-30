// Task 285b: remote-materialization proof — call the engine with hostUrl=PROD
// so track URLs point at the deployed instance, then fetch one through the
// REAL /subtitle-file route (exactly what a remote player does).
import { fetchProviderSubtitles } from '../src/utils/subtitleProviders.js';
import { Fetcher } from '../src/utils/Fetcher.js';

const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const fetcher = new Fetcher(console);
const out = await fetchProviderSubtitles(fetcher, { hostUrl: PROD }, {
  imdbId: 'tt32338669', type: 'movie', hostUrl: PROD, syncId: 'task285b-remote-probe',
  primaryLangs: ['en'], secondaryLangs: ['ar'], dual: true, keys: {}, keysDisabled: true,
});
const tracks = out.tracks || [];
console.log('tracks:', tracks.length);
const ar = tracks.find((t) => t.lang === 'ar');
if (!ar) { console.log('FAIL: no ar track'); process.exit(1); }
console.log('materializing:', ar.label, '→', ar.url.slice(0, 110), '…');
const r = await fetch(ar.url);
const body = await r.text();
console.log(`http=${r.status} bytes=${Buffer.byteLength(body)} ct=${r.headers.get('content-type')}`);
const cueOk = /-->/.test(body) && !/^\s*<(!doctype|html)/i.test(body);
console.log('has VTT cues:', cueOk, '| first 120:', JSON.stringify(body.slice(0, 120)));
if (r.status === 200 && cueOk) { console.log('REMOTE MATERIALIZATION: PASS'); process.exit(0); }
console.log('REMOTE MATERIALIZATION: FAIL'); process.exit(1);
