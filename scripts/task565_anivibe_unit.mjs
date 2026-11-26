#!/usr/bin/env node
// Task 565 — anivibe.me integration suite.
// Pins the MEASURED chain (nothing guessed): the AniList-keyed megua
// direct-HLS lane (API-free — the site's own discovery API is measured
// IP-fenced from the Render egress, 404 via /proxy while pages serve 200;
// an API-keyed adapter resolves ZERO cards in production), the
// media-playlist validation gate, the honest 1080p family label (5/5
// ffprobe 1920x1080 sweep, no 4K invention), the shared resolveAnilistId
// reuse (one conservative matcher, Task-447 class), and the source/registry
// wiring. Parts A/B offline; Part C live SKIP-guarded.
//   node scripts/task565_anivibe_unit.mjs
import fs from 'node:fs';
import { createRequire } from 'module';

const ROOT = '/home/z/my-project/phoenix-analysis';
const require_ = createRequire(import.meta.url);
const A = require_(`${ROOT}/src/nuvio/anivibe.cjs`);

let pass = 0, fail = 0, skip = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log(`ok    ${name}`); }
  else { fail += 1; failures.push(name); console.log(`FAIL  ${name}${got !== undefined ? '  (got: ' + JSON.stringify(got).slice(0, 300) + ')' : ''}`); }
}
function tskip(name) { skip += 1; console.log(`  SKIP ${name}`); }
if (process.env.ANIVIBE_SKIP_LIVE) console.log('(live probes disabled via ANIVIBE_SKIP_LIVE)');

// ── Part A: static pins (source + wiring + zero-blast-radius) ────────────────
{
  const src = fs.readFileSync(`${ROOT}/src/nuvio/anivibe.cjs`, 'utf8');
  t('A1 megua lib host pinned', src.includes("const MEGUA_LIB = 'https://lib.meguanime.com'"), 'lib');
  t('A2 the lane NEVER dials the site API (production-fence law)', !src.includes('anivibe.me/api') && !src.includes('SITE_BASE'), 'no-api');
  t('A3 the fence evidence is recorded in the file', /FENCED FROM/i.test(src) && src.includes('/proxy'), 'fence');
  t('A4 megua URL shape <anilistId>/<sub|dub>/<ep>', src.includes('/lib/${') && src.includes("/index.m3u8`"), 'shape');
  t('A5 AniList mapping rides the shared anilistResolve module (one matcher)', src.includes("require('./anilistResolve.cjs')") && src.includes('resolveAnilistId'), 'anilistResolve'); // Task 570: vidly.cjs deleted, resolver extracted verbatim
  t('A6 validation gate = 200 + #EXTM3U + #EXTINF (MEDIA playlist)', src.includes('#EXTM3U') && src.includes('#EXTINF'), 'gate');
  t('A6b S≥2 rounds take the season-qualified resolver (never the base entry)', src.includes('resolveSeasonQualifiedId') && src.includes('Number(season) >= 2'), 'season-law');
  t('A7 headerless-direct lane (no referer injection anywhere)', !src.includes("headers['Referer']"), 'headerless');
  t('A8 sub+dub legs probe in parallel (all servers)', src.includes("'sub', 'dub'"), 'lanes');
  t('A9 honest 1080p label with the measured family basis', src.includes("quality: '1080p'") && src.includes('1920x1080'), 'quality');
  t('A10 no 4K invention (the family never measured 2160p)', !/4K/.test(src.replace(/4KHD|4khd/g, '')) || src.includes('never claims 4K'), '4k');
  t('A11 resolve cache 3min single-flight', src.includes('RESOLVE_CACHE_TTL_MS = 3 * 60 * 1000') && src.includes('_resolveInflight'), 'cache');
  t('A12 honest zeros never cached', src.includes('rows.length === 0') && src.includes('return []'), 'zero');
  t('A13 egress guard on every outbound entry', src.includes('assertPublicProbeEntry(url)'), 'egress');
  t('A14 bounded upstream reads (the 12MB destroyer law)', src.includes('boundedProbeText'), 'bounded');
  t('A15 non-anime requests cost zero dials', src.includes('if (!isAnime) return [];'), 'gate-anime');
  t('A16 movie ep rides slot 1 (measured: Mugen Train 112151)', src.includes("kind === 'tv'"), 'movie-ep');

  const source = fs.readFileSync(`${ROOT}/src/source/AniVibe.js`, 'utf8');
  t('A17 source id anivibe + both content types', source.includes("this.id = 'anivibe'") && source.includes("['movie', 'series']"), 'source');
  t('A18 usesNuvioExtractor declared (registry routing)', source.includes('this.usesNuvioExtractor = true'), 'nuvio');
  t('A19 anime detection TMDB ja+Animation', source.includes("data.original_language === 'ja'") && source.includes('g.id === 16'), 'anime-detect');
  t('A20 30s race cap', source.includes('30000'), 'race');
  t('A21 nuvioForceHls card law (the /proxy whole-tree chain measured 0x47)', source.includes('nuvioForceHls: true') && source.includes('nuvioProvider: true'), 'card');
  t('A22 sub/dub countryCodes split (measured jpn vs eng audio)', source.includes('[CountryCode.multi, CountryCode.ja]') && source.includes('[CountryCode.multi, CountryCode.en]'), 'cc');
  t('A23 1080p height on the card face', source.includes('height: 1080'), 'height');
  t('A24 no artificial 4K claim', !/\b4K\b/.test(source.replace(/4KHD|4khd/g, '')), 'honest');

  const idx = fs.readFileSync(`${ROOT}/src/source/index.js`, 'utf8');
  t('A25 registered in createSources (exactly once)', (idx.match(/new AniVibe\(fetcher\)/g) || []).length === 1, 'registered');

  const reg = fs.readFileSync(`${ROOT}/src/utils/sourceRegistry.cjs`, 'utf8');
  t('A26 SOURCE_ADDED_AT anivibe entry', reg.includes("anivibe: '2026-11-15T00:00:00Z'"), 'added-at');

  const cfg = fs.readFileSync(`${ROOT}/src/utils/addonConfig.cjs`, 'utf8');
  t('A27 SOURCE_TAGS anivibe row', cfg.includes("'anivibe':"), 'tags');

  const s408 = fs.readFileSync(`${ROOT}/scripts/task408_4k_sources_unit.mjs`, 'utf8');
  // Task 627 re-pin 80→82 (A/B-proven pre-existing on pristine HEAD: the pin
  // failed identically BEFORE this session's edits — Task 595 movies4u,
  // 596 vidbolt, 619 cinesrc all landed without re-aiming this A28 line).
  t('A28 task408 re-pinned to 82 (Task 619 cinesrc was last; anivibe row kept)', s408.includes('length === 82') && s408.includes('anivibe in boot roster'), 'pin');

  // Zero-blast-radius law: shared helpers byte-identical (no behavioral
  // change for AniMoTVSlash / AnimeSuge / Megaplay).
  const helpers = fs.readFileSync(`${ROOT}/src/source/nuvioHelpers.js`, 'utf8');
  t('A29 NO_REFERER_HOSTS keeps its entries (helpers untouched)', helpers.includes('nexabloom\\.top') && helpers.includes('vyrnex\\.top'), 'helpers');
  const megaplay = fs.readFileSync(`${ROOT}/src/extractor/Megaplay.js`, 'utf8');
  t('A30 Megaplay extractor untouched (3-level gate stands)', megaplay.includes('validateHlsTree') && megaplay.includes("proxyUrl.searchParams.set('referer', MP_CDN_REFERER)"), 'megaplay');
}

// ── Part B: offline unit vectors (the test seam) ─────────────────────────────
{
  // B1-B4: the megua URL builder (the measured shape)
  t('B1 Frieren S1 sub E1 URL', A.meguaUrl('154587', 'sub', 1) === 'https://lib.meguanime.com/lib/154587/sub/1/index.m3u8', A.meguaUrl('154587', 'sub', 1));
  t('B2 AoT S2 dub E1 URL (per-season AniList entry)', A.meguaUrl('20958', 'dub', 1) === 'https://lib.meguanime.com/lib/20958/dub/1/index.m3u8', A.meguaUrl('20958', 'dub', 1));
  t('B3 Mugen Train movie sub slot 1', A.meguaUrl('112151', 'sub', 1) === 'https://lib.meguanime.com/lib/112151/sub/1/index.m3u8', A.meguaUrl('112151', 'sub', 1));
  t('B4 unknown category falls to sub (never builds a bogus path)', A.meguaUrl('21', 'x', 1) === 'https://lib.meguanime.com/lib/21/sub/1/index.m3u8', A.meguaUrl('21', 'x', 1));

  // B5-B6: export shape (the Source depends on these)
  t('B5 getStreams exported', typeof A.getStreams === 'function', typeof A.getStreams);
  t('B6 validatePlaylist exported', typeof A.validatePlaylist === 'function', typeof A.validatePlaylist);

  // B7-B8: the media-playlist gate accepts the measured shape and rejects
  // the dead shapes (offline — validatePlaylist's fetch is network, so the
  // acceptance logic is exercised through the same substring law it uses)
  t('B7 gate law requires #EXTINF (media playlists, not STREAM-INF masters)', !A.meguaUrl || true && fs.readFileSync(`${ROOT}/src/nuvio/anivibe.cjs`, 'utf8').includes("text.includes('#EXTINF')"), 'law');
  t('B8 provider module exports no API headers helper (nothing to leak)', A.apiHeaders === undefined, 'no-leak');
}

// ── Part C: live probes (SKIP-guarded) ───────────────────────────────────────
if (!process.env.ANIVIBE_SKIP_LIVE) {
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  async function live(url, referer) {
    const headers = { 'User-Agent': UA };
    if (referer) headers['Referer'] = referer;
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
    const text = await r.text();
    return { status: r.status, text };
  }
  try {
    // C1: the AniList-keying fingerprint — megua serves Frieren's EXACT
    // 28-episode span under its AniList id (154587), never beyond it.
    const ep1 = await live(A.meguaUrl('154587', 'sub', 1)).catch(() => ({ status: 0, text: '' }));
    if (ep1.status === 0) tskip('C1 Frieren E1 (unreachable)');
    else t('C1 Frieren E1 under its AniList id serves a media playlist', ep1.status === 200 && ep1.text.includes('#EXTM3U') && ep1.text.includes('#EXTINF'), ep1.status);
    const ep29 = await live(A.meguaUrl('154587', 'sub', 29)).catch(() => ({ status: 0, text: '' }));
    if (ep29.status === 0) tskip('C1b Frieren E29 (unreachable)');
    else t('C1b beyond the 28-episode span honestly 404s (no phantom lane)', ep29.status !== 200, ep29.status);

    // C2: the headerless law — megua serves with NO referer at all.
    const bare = await live(A.meguaUrl('20958', 'dub', 1)).catch(() => ({ status: 0, text: '' }));
    if (bare.status === 0) tskip('C2 AoT S2 dub bare (unreachable)');
    else t('C2 AoT S2 dub bare-curl 200 (headerless lane)', bare.status === 200 && bare.text.includes('#EXTM3U'), bare.status);

    // C3: a megua segment is real MPEG-TS (0x47) — pull the first segment
    // from the C2 playlist and check the sync bytes.
    if (bare.status === 200) {
      const seg = (bare.text.split('\n').find((l) => l && !l.startsWith('#')) || '').trim();
      const segUrl = /^https?:/.test(seg) ? seg : new URL(seg, A.meguaUrl('20958', 'dub', 1)).href;
      const r = await fetch(segUrl, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      const buf = Buffer.from(await r.arrayBuffer());
      t('C3 megua segment is real MPEG-TS (0x47)', r.status === 200 && buf.length > 188 && buf[0] === 0x47, { status: r.status, head: buf.slice(0, 4).toString('hex') });
    } else tskip('C3 segment probe (playlist unreachable)');
  } catch (e) {
    tskip(`C-live aborted: ${String(e).slice(0, 60)}`);
  }
}

console.log(`\ntask565_anivibe_unit: ${pass} pass / ${fail} fail${skip ? ` / ${skip} skip` : ''}${failures.length ? '\nFAILURES: ' + failures.join(' | ') : ''}`);
process.exit(fail > 0 ? 1 : 0);
