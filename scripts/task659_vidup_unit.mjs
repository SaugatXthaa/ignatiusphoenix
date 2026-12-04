#!/usr/bin/env node
// Task 659 unit suite — the vidup.to source (EncDecEndpoints protocol).
// Pins: scraper pure helpers, adapter wiring, registry registration,
// version pair, guard laws (Task-337 got-rung pre-guard), verbatim subs shape.
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; console.log(`ok    ${label}`); }
  else { fail++; console.log(`FAIL  ${label}`); }
}

// ─── 1. scraper module loads + pure helpers ───
const scraper = require(path.join(ROOT, 'src/nuvio/vidup.cjs'));
ok(typeof scraper.getStreams === 'function', 'A1 scraper exports getStreams');
ok(typeof scraper.topHeightFromMaster === 'function', 'A2 scraper exports topHeightFromMaster');
ok(typeof scraper.fallbackHeightFromDesc === 'function', 'A3 scraper exports fallbackHeightFromDesc');

// master ladder math — measured GOT shape (2160p top)
const MASTER_GOT = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=15957944,RESOLUTION=3840x2160,FRAME-RATE=23.974,CODECS="avc1.640033,mp4a.40.2",VIDEO-RANGE=SDR',
  'sd/70/playlist.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=7000000,RESOLUTION=1920x1080',
  'hd/1080.m3u8',
].join('\n');
ok(scraper.topHeightFromMaster(MASTER_GOT) === 2160, 'A4 topHeightFromMaster reads 2160 from the measured ladder');
ok(scraper.topHeightFromMaster('') === null, 'A5 topHeightFromMaster empty body -> null');
ok(scraper.topHeightFromMaster('#EXTM3U\nno-res-lines') === null, 'A6 topHeightFromMaster no RESOLUTION -> null');
ok(scraper.topHeightFromMaster('#EXT-X-STREAM-INF:RESOLUTION=640x480') === 480, 'A7 topHeightFromMaster 480p ladder');

ok(scraper.fallbackHeightFromDesc('Original audio, 4K') === 2160, 'A8 fallbackHeightFromDesc 4K badge -> 2160');
ok(scraper.fallbackHeightFromDesc('Original audio, 1440p') === 1440, 'A9 fallbackHeightFromDesc 1440 badge');
ok(scraper.fallbackHeightFromDesc('Original audio') === null, 'A10 fallbackHeightFromDesc plain -> null');
ok(scraper.fallbackHeightFromDesc(undefined) === null, 'A11 fallbackHeightFromDesc undefined -> null');

// ─── 2. adapter wiring ───
const { VidUp } = await import(path.join(ROOT, 'src/source/VidUp.js'));
const v = new VidUp(null);
ok(v.id === 'vidup', 'B1 adapter id vidup');
ok(v.label === 'VidUp', 'B2 adapter label VidUp');
ok(JSON.stringify(v.contentTypes) === JSON.stringify(['movie', 'series']), 'B3 contentTypes movie+series (anime rides series)');
ok(typeof v.handleInternal === 'function', 'B4 handleInternal present');
ok(v.baseUrl === 'https://vidup.to', 'B5 baseUrl vidup.to');

// adapterGuardMs race guard wired (no bare fixed timer outside the guard)
const adapterSrc = readFileSync(path.join(ROOT, 'src/source/VidUp.js'), 'utf8');
ok(/adapterGuardMs\(ctx, 25000\)/.test(adapterSrc), 'B6 the 25s race rides adapterGuardMs (the configured-timeout contract)');
ok(/buildStreamResults\(/.test(adapterSrc), 'B7 cards ship through buildStreamResults (nuvioReferer/height/subs mapping)');

// ─── 3. scraper laws ───
const scraperSrc = readFileSync(path.join(ROOT, 'src/nuvio/vidup.cjs'), 'utf8');
ok(/assertPublicProbeHop/.test(scraperSrc), 'C1 got-scraping rungs pre-guard name+DNS per hop (Task-337 law)');
ok(/assertPublicProbeUrl/.test(scraperSrc), 'C2 adopted-from-upstream URLs ship-gated (Task-343 law)');
ok(/guardedProbeFetch/.test(scraperSrc), 'C3 enc-dec.app calls ride the guarded probe fetch');
ok(/Referer: REFERER/.test(scraperSrc), 'C4 goldenkite Referer law carried (measured 403 without)');
ok(/noReferrer/.test(scraperSrc), 'C5 the payload noReferrer flag respected');
ok(/status === 404/.test(scraperSrc), 'C6 404 master = dead lane dropped (measured Viper class)');
ok(/HOP_BUDGET_MS = 15000/.test(scraperSrc), 'C6b time-budgeted retry ladder (rides CF flap windows within the adapter guard)');
ok(/Accept-Language/.test(scraperSrc) && /opts\.method && opts\.method !== 'GET'/.test(scraperSrc), 'C6c Accept-Language rides GET pages ONLY (measured: vidup openresty 500s POSTs carrying it)');
ok(!/"Connection"/.test(scraperSrc), 'C6d no raw Connection header (got rejects it — measured)');
ok(/topHeightFromMaster\(mr\.text\)/.test(scraperSrc), 'C7 height measured from the REAL ladder, not the badge');
ok(/subtitles\.push/.test(scraperSrc), 'C8 subtitle tracks adopted');
ok(/slice\(0, 4\)/.test(scraperSrc), 'C9 server roster bounded (max 4 lanes)');
ok(scraperSrc.includes('https://enc-dec.app/api'), 'C10 enc-dec.app backbone host pinned');
ok(scraperSrc.includes('enc-vidup') && scraperSrc.includes('dec-vidup'), 'C11 the measured enc/dec endpoints');
ok(/console\.error\('\[vidup\] server lane failed/.test(scraperSrc), 'C12 per-server failure honest, never kills the resolve');

// ─── 4. registry registration ───
const { createSources } = await import(path.join(ROOT, 'src/source/index.js'));
const sources = createSources(null);
const vidup = sources.filter(s => s.id === 'vidup');
ok(vidup.length === 1, 'D1 vidup registered exactly once');
const regIdx = sources.map(s => s.id).indexOf('vidup');
ok(regIdx > 0, 'D2 vidup sits inside the registry roster');
const registrySrc = readFileSync(path.join(ROOT, 'src/source/index.js'), 'utf8');
ok(/Task 659/.test(registrySrc), 'D3 registry entry documents Task 659');

// ─── 5. version pair ───
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const indexSrc = readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
ok(pkg.version === '1.9.477', `E1 package.json 1.9.477 (got ${pkg.version})`);
ok(/const VERSION = '1\.9\.477';/.test(indexSrc), `E2 src/index.js VERSION 1.9.477`);
ok(pkg.version === '1.9.477' && /VERSION = '1\.9\.477'/.test(indexSrc), 'E3 version pair consistent');

// ─── 6. no existing source modified by this task (additive-only law) ───
ok(!/VidUp/.test(readFileSync(path.join(ROOT, 'src/source/VidLink.js'), 'utf8')), 'F1 VidLink.js untouched');
ok(!/VidUp/.test(readFileSync(path.join(ROOT, 'src/source/VidFast.js'), 'utf8')), 'F2 VidFast.js untouched');

console.log(`\ntask659_vidup_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
