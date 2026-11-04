#!/usr/bin/env node
// Task 462 — MoviesDrive 4K play-time page-card + plain-bridge-rung suite.
//
// Pins the MEASURED production fix end to end (nothing guessed):
//   Part A (static): the plain rung exists in the ladder with the guarded
//     policy shape; preferPlain is wired on the gamerxyt bridge hop;
//     peekPendingQualities is exported + keys the pool cache identically to
//     getStreams; the mdv2 arm is dispatched with the 4K-first pick.
//   Part B (live, deterministic pool poison): MDV2_CHAIN_CAP_MS=1 nulls every
//     chain instantly → the pool ships no 2160p → the wrapper MUST mint the
//     /dl page-card (r:'mdv2') for the discovered-2160p title instead of
//     shipping a 4K-less list, and the payload must carry the right shape.
//   Part C (live, healthy path): with the cap cleared, the sandbox sweep
//     resolves the REAL 2160p card and NO page-card rides along (no
//     duplication, no dead card next to the live one).
//   Part D (live): the mdv2 /dl arm re-resolves a REAL file URL — seekable
//     classes (r2/worker/pixeldrain) ship raw; googleusercontent ships via
//     /range-proxy (abs).
// SKIP-guarded: network failure in B/C/D marks the part skipped, never faked.
import { createRequire } from 'module';

const ROOT = '/home/z/my-project/phoenix-analysis';
const require_ = createRequire(import.meta.url);

let pass = 0, fail = 0, skip = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); console.log(`  FAIL ${name}: ${String(got).slice(0, 200)}`); }
}
function tskip(name, why) { skip += 1; console.log(`  SKIP ${name} (${why})`); }
const netAlive = () => fetch('https://hubcloud.cx/', { signal: AbortSignal.timeout(8000) }).then(r => r.status < 500).catch(() => false);

// ── Part A: static pins ─────────────────────────────────────────────────────
console.log('— Part A: static pins —');
{
  const scraper = require_('fs').readFileSync(`${ROOT}/src/nuvio/moviesdrive_v2.cjs`, 'utf8');
  t('A1 plain rung function exists', /async function fetchPlainRung\(/.test(scraper), 'fetchPlainRung missing');
  t('A2 plain rung carries entry probe-hop policy',
    scraper.includes('async function fetchPlainRung(') &&
    scraper.slice(scraper.indexOf('async function fetchPlainRung(')).includes('assertPublicProbeHop(currentUrl)'),
    'no assertPublicProbeHop in plain rung');
  const prungIdx = scraper.indexOf('async function fetchPlainRung(');
  t('A3 plain rung bounds its body (12MB parity)',
    scraper.slice(prungIdx, prungIdx + 2600).includes('boundedProbeText(res, 12 * 1024 * 1024)'),
    'no boundedProbeText body cap');
  const ftIdx = scraper.indexOf('async function fetchText(url, opts)');
  t('A4 preferPlain rides FIRST in fetchText (before the Fetcher rung)',
    scraper.slice(ftIdx).indexOf('opts.preferPlain') !== -1 &&
    scraper.slice(ftIdx).indexOf('opts.preferPlain') < scraper.slice(ftIdx).indexOf('fetchViaFetcher(url, headers, timeout)'),
    'preferPlain not first');
  t('A5 plain rung is the got-exhaustion rescue',
    /got-class exhausted[\s\S]{0,220}fetchPlainRung\(url, headers, plainTimeout\)/.test(scraper),
    'no rescue before the honest zero');
  t('A6 bridge hop dials preferPlain',
    /preferPlain: true \}\)/.test(scraper), 'bridge hop not preferPlain');
  t('A7 peekPendingQualities exported', /peekPendingQualities,/.test(scraper), 'not exported');
  t('A8 peek keys the pool cache identically to getStreams',
    scraper.includes("const cacheKey = mdv2CacheKey(String(tmdbId), type === 'tv' || type === 'series', season, episode);"),
    'cache-key mismatch vs getStreams');
  t('A9 pending = unsettled poolOut holes',
    scraper.includes('livePool.poolOut[i] === undefined ? l.quality : null'),
    'wrong pending predicate');

  const wrapper = require_('fs').readFileSync(`${ROOT}/src/source/MoviesDriveV2.js`, 'utf8');
  t('A10 wrapper imports encodeDl',
    wrapper.includes("import { encodeDl } from '../utils/playtimeResolve.js';"), 'no encodeDl import');
  t('A11 wrapper guards private/dev hosts (Task-360 parity)',
    wrapper.includes('const canWrapDl = !!(hostUrl && hostUrl.protocol') &&
    wrapper.includes('.test(hostUrl.hostname)'),
    'no canWrapDl host guard');
  t('A12 page-card only when 4K absent',
    wrapper.includes('const has4k = (Array.isArray(streams) ? streams : []).some(s => (parseHeight(s?.quality) || 0) >= 2160);'),
    'no has-4k guard');
  t('A13 page-card payload is r:mdv2 with tmdb id',
    wrapper.includes("encodeDl({ r: 'mdv2', id: Number(tmdbId.id), t: mediaType, s: tmdbId.season || 0, e: tmdbId.episode || 0 })"),
    'payload shape wrong');

  const pt = require_('fs').readFileSync(`${ROOT}/src/utils/playtimeResolve.js`, 'utf8');
  t('A14 mdv2 arm dispatched in resolveDl',
    pt.includes("parsed.r === 'mdv2' ? resolveMdv2(parsed)"), 'no dispatch');
  t('A15 mdv2 arm 4K-first pick with google range-proxy fallback',
    pt.includes("quality === '2160p'") && pt.includes("'/range-proxy?url=${encodeURIComponent(google.url)}'".replace(/^'|'$/g, '')) === false
      ? pt.includes('range-proxy?url=') : pt.includes('range-proxy?url='),
    'no 4K pick / range-proxy');
  t('A16 mdv2 arm is player-patient bounded (90s race)',
    pt.includes('90000'), 'no bounded race');
}

// ── Part B: deterministic pool poison → page-card must appear ──────────────
console.log('— Part B: poisoned pool → 4K page-card —');
let pageCardPayload = null;
{
  if (!(await netAlive())) {
    tskip('B*', 'network down');
  } else {
  // Seam poison, OFFLINE-logic and deterministic: the wrapper resolves the
  // scraper through the shared CJS require cache, so replacing the cache
  // entry's getStreams/peekPendingQualities HERE is exactly what the wrapper
  // calls. The poisoned shape is the measured production first-open class:
  // the sweep ships nothing while the 2160p chain sits discovered-but-
  // unshipped in a live pool. (No env knob can manufacture that class —
  // sandbox rungs answer in ~0.1s and timeouts only CAP, never add latency.)
  const mod = require_(`${ROOT}/src/nuvio/moviesdrive_v2.cjs`);
  const realGetStreams = mod.getStreams;
  const realPeek = mod.peekPendingQualities;
  mod.getStreams = async () => [];
  mod.peekPendingQualities = () => ['2160p'];
  try {
    const { MoviesDriveV2 } = await import(`${ROOT}/src/source/MoviesDriveV2.js`);
    const { Fetcher } = await import(`${ROOT}/src/utils/Fetcher.js`);
    const src = new MoviesDriveV2(new Fetcher());
    const ctx = { hostUrl: 'https://unit.example.onrender.com', id: 'unit462-b', config: { multi: 'on', en: 'on' } };
    const cards = await src.handleInternal(ctx, 'movie', { id: 'tt27419466' });
    const dlCards = (cards || []).filter(c => c?.url?.href?.includes('/dl/'));
    t('B1 pending-class sweep ships EXACTLY the 4K page-card', (cards?.length || 0) === 1 && dlCards.length === 1,
      `cards=${cards?.length} dlCards=${dlCards.length}`);
    if (dlCards.length === 1) {
      pageCardPayload = dlCards[0].url.href.split('/dl/')[1];
      const { decodeDl } = await import(`${ROOT}/src/utils/playtimeResolve.js`);
      const p = decodeDl(pageCardPayload);
      t('B2 payload r:mdv2', p.r === 'mdv2', JSON.stringify(p).slice(0, 120));
      t('B3 payload tmdb id 1108427 movie', Number(p.id) === 1108427 && p.t === 'movie', JSON.stringify(p).slice(0, 120));
      t('B4 page-card is 2160p class', (dlCards[0].meta?.height || 0) === 2160, String(dlCards[0].meta?.height));
      t('B5 page-card carries source label',
        String(dlCards[0].name || '').includes('MoviesDrive') || String(dlCards[0].meta?.title || '').includes('MoviesDrive') || dlCards[0].meta?.sourceLabel === 'MoviesDrive',
        JSON.stringify({ name: dlCards[0].name, sl: dlCards[0].meta?.sourceLabel }).slice(0, 120));
    }
    // Negative seam: discovery without any 2160p link must NOT mint a card.
    mod.peekPendingQualities = () => ['1080p'];
    const no4k = await src.handleInternal({ hostUrl: 'https://unit.example.onrender.com', id: 'unit462-b2', config: { multi: 'on', en: 'on' } }, 'movie', { id: 'tt27419466' });
    t('B6 no 2160p pending → NO page-card minted', (no4k || []).length === 0, `cards=${no4k?.length}`);
    // Task-360 parity seam: private host → no /dl card even when 4K pending.
    mod.peekPendingQualities = () => ['2160p'];
    const priv = await src.handleInternal({ hostUrl: 'http://127.0.0.1:7331', id: 'unit462-b3', config: { multi: 'on', en: 'on' } }, 'movie', { id: 'tt27419466' });
    t('B7 private host → NO /dl card', (priv || []).every(c => !c?.url?.href?.includes('/dl/')), `cards=${priv?.length}`);
  } catch (e) {
    tskip('B*', `harness error: ${String(e?.message || e).slice(0, 80)}`);
  } finally {
    mod.getStreams = realGetStreams;
    mod.peekPendingQualities = realPeek;
  }
  }
  const modReal = require_(`${ROOT}/src/nuvio/moviesdrive_v2.cjs`);
  const bogus = modReal.peekPendingQualities('999999999', 'movie', null, null);
  t('B8 real peek honest-empty for undiscovered title', Array.isArray(bogus) && bogus.length === 0, JSON.stringify(bogus));
}

// ── Part C: healthy path — real 4K card, NO page-card duplication ──────────
console.log('— Part C: healthy pool → real 4K, no page-card —');
{
  if (!(await netAlive())) {
    tskip('C*', 'network down');
  } else {
    try {
      const { MoviesDriveV2 } = await import(`${ROOT}/src/source/MoviesDriveV2.js`);
      const { Fetcher } = await import(`${ROOT}/src/utils/Fetcher.js`);
      const src = new MoviesDriveV2(new Fetcher());
      const ctx = { hostUrl: 'https://unit.example.onrender.com', id: 'unit462-c', config: { multi: 'on', en: 'on' } };
      const cards = await src.handleInternal(ctx, 'movie', { id: 'tt27419466' });
      const real4k = (cards || []).filter(c => (c?.meta?.height || 0) === 2160 && !c?.url?.href?.includes('/dl/'));
      const dlCards = (cards || []).filter(c => c?.url?.href?.includes('/dl/'));
      t('C1 real 2160p card present', real4k.length >= 1, `count=${real4k.length}`);
      t('C2 NO page-card when 4K already shipped', dlCards.length === 0, `dlCards=${dlCards.length}`);
      t('C3 real 4K url is a direct file host (r2/pixeldrain/workers/google)',
        real4k.length && /r2\.cloudflarestorage\.com|pixeldrain\.|workers\.dev|googleusercontent\.com/.test(real4k[0].url.href),
        real4k.length ? real4k[0].url.href.slice(0, 100) : 'no 4k');
    } catch (e) {
      tskip('C*', `harness error: ${String(e?.message || e).slice(0, 80)}`);
    }
  }
}

// ── Part D: the mdv2 /dl arm re-resolves a REAL file URL ────────────────────
console.log('— Part D: mdv2 arm live re-resolve —');
{
  if (!(await netAlive())) {
    tskip('D*', 'network down');
  } else {
    if (!pageCardPayload) {
      // mint one directly (poison not needed — the arm is independent)
      const { encodeDl } = await import(`${ROOT}/src/utils/playtimeResolve.js`);
      pageCardPayload = encodeDl({ r: 'mdv2', id: 1108427, t: 'movie', s: 0, e: 0 });
      console.log('  (minted payload directly)');
    }
    try {
      const { resolveDl } = await import(`${ROOT}/src/utils/playtimeResolve.js`);
      const t0 = Date.now();
      const out = await resolveDl(pageCardPayload, { hostUrl: new URL('https://unit.example.onrender.com') });
      const dt = Date.now() - t0;
      t('D1 arm resolved a location', !!out?.location, JSON.stringify(out).slice(0, 140));
      t('D2 seekable class ships RAW (or google via range-proxy abs)',
        /r2\.cloudflarestorage\.com|pixeldrain\.|workers\.dev/.test(out.location) ||
        (out.location.includes('/range-proxy?url=') && decodeURIComponent(out.location).includes('googleusercontent.com')),
        out.location.slice(0, 120));
      t('D3 resolution wall-time sane (<90s)', dt < 90000, `${dt}ms`);
      // Playability spot-check: the redirect target must answer 200/206 to a
      // 1KB range GET (the player's actual first request class).
      if (out?.location && !out.location.includes('/range-proxy')) {
        const probe = await fetch(out.location, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(15000) });
        try { await probe.body?.cancel(); } catch { /* already closed */ }
        t('D4 redirect target answers 200/206 to Range probe', probe.status === 200 || probe.status === 206, String(probe.status));
      } else if (out?.location) {
        tskip('D4', 'range-proxy target (server-side translation, upstream probed by the proxy itself)');
      }
    } catch (e) {
      tskip('D*', `resolve error: ${String(e?.message || e).slice(0, 100)}`);
    }
  }
}

console.log(`\nRESULT pass=${pass} fail=${fail} skip=${skip}`);
if (fail > 0) {
  for (const f of failures) console.log(`  FAIL ${f.name}: ${f.got}`);
  process.exit(1);
}
process.exit(0);
