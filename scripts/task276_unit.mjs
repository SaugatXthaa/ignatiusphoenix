// Task 276 — stellar direct+proxyHeaders routing unit
// Contract under test (measured root cause: tinyeagle.top /vdb/ openresty 403s
// ALL datacenter egress — the /proxy wrap can never fetch those segments):
//   1. meta.nuvioDirectWithHeaders=true (set by Stellar.js on Referer-bearing
//      HLS cards) → NuvioExtractor ships the playlist URL DIRECT with
//      requestHeaders{Referer, Origin} — NO /proxy wrap.
//   2. Control (no flag): referer+hls keeps the legacy /proxy wrap with
//      referer= and origin= params — byte-identical pre-Task-276 behavior.
//   3. The flag never changes DL cards (video files without referer ship
//      direct headerless, unchanged).
// Parse the LAST stdout line for the verdict.
import { NuvioExtractor } from '../src/extractor/NuvioExtractor.js';
import { Format } from '../src/types.js';

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log(`  PASS ${label}`); } else { fail++; console.log(`  FAIL ${label}`); } };

const ext = new NuvioExtractor(null, { info: () => {}, warn: () => {}, error: () => {} });
const ctx = { hostUrl: new URL('http://127.0.0.1:7000') };
const playlist = new URL('https://tinyeagle.top/vdb/SomeToken123/index.m3u8');

// ———— 1. flag set → direct + requestHeaders ————
const flagged = await ext.extractInternal(ctx, playlist, {
  sourceId: 'stellar', sourceLabel: 'Stellar',
  nuvioProvider: true,
  nuvioReferer: 'https://stellar.gdn/',
  nuvioOrigin: 'https://stellar.gdn',
  nuvioDirectWithHeaders: true,
});
ok(Array.isArray(flagged) && flagged.length === 1, 'flagged: one card');
ok(flagged[0].url.href === playlist.href, 'flagged: url is the RAW playlist (no /proxy wrap)');
ok(flagged[0].format === Format.hls, 'flagged: format stays hls');
ok(flagged[0].requestHeaders && flagged[0].requestHeaders.Referer === 'https://stellar.gdn/', 'flagged: requestHeaders.Referer');
ok(flagged[0].requestHeaders.Origin === 'https://stellar.gdn', 'flagged: requestHeaders.Origin');

// ———— 2. control (no flag) → legacy /proxy wrap ————
const legacy = await ext.extractInternal(ctx, playlist, {
  sourceId: 'stellar', sourceLabel: 'Stellar',
  nuvioProvider: true,
  nuvioReferer: 'https://stellar.gdn/',
  nuvioOrigin: 'https://stellar.gdn',
});
ok(Array.isArray(legacy) && legacy.length === 1, 'control: one card');
ok(legacy[0].url.pathname === '/proxy', 'control: wrapped in /proxy');
ok(legacy[0].url.searchParams.get('url') === playlist.href, 'control: inner url preserved');
ok(legacy[0].url.searchParams.get('referer') === 'https://stellar.gdn/', 'control: referer param');
ok(legacy[0].url.searchParams.get('origin') === 'https://stellar.gdn', 'control: origin param');
ok(!legacy[0].requestHeaders, 'control: no requestHeaders (unchanged)');

// ———— 3. DL file (mp4, no referer) — unaffected both ways ————
const dl = new URL('https://somecdn.example/movie.mkv');
const dlOut = await ext.extractInternal(ctx, dl, { sourceId: 'stellar', nuvioProvider: true });
ok(dlOut[0].url.href === dl.href && dlOut[0].format === Format.mp4 && !dlOut[0].requestHeaders, 'DL: direct headerless (unchanged)');

// ———— 4. Stellar source sets the flag on Referer-bearing cards (source-level contract) ————
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const stellarSrc = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'source', 'Stellar.js'), 'utf8');
ok(/nuvioDirectWithHeaders = true/.test(stellarSrc), 'Stellar.js: flag assignment present');
ok(/Task 276/.test(stellarSrc), 'Stellar.js: Task 276 evidence comment present');

console.log(`TASK276_UNIT ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
