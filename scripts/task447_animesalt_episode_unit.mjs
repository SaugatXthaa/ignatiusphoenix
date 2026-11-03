#!/usr/bin/env node
// Task 447 — animesalt episode-map (neighbor absolute-episode rung) + all-servers suite.
// Pins the two measured fixes: (1) TMDB↔site season drift on long-running anime
// (site S20 = TMDB S21 Wano 892–1088, site S21 = TMDB S22 Egghead 1089–1155) —
// resolveEpisodeUrl scans ADJACENT seasons' ajax lists for the SAME absolute
// episode number, guarded E ≥ 100 + single-candidate; (2) megaplay sub+dub rows
// ship ALONGSIDE the ravok card (owner: "make it return all servers and
// providers") and as the honest remaining servers when the ravok chain fails.
// Part A/B static pins always run; Part C/D live pins SKIP (never false-fail)
// when the site is unreachable from the sandbox.
import fs from 'node:fs';
import { createRequire } from 'module';

const ROOT = '/home/z/my-project/phoenix-analysis';
const require_ = createRequire(import.meta.url);

let pass = 0, fail = 0, skip = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) pass += 1;
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); }
}
function tskip(name) { skip += 1; console.log(`  SKIP ${name}`); }

// ── Part A: provider static pins ─────────────────────────────────────────────
{
  const src = fs.readFileSync(`${ROOT}/src/nuvio/animesalt.cjs`, 'utf8');
  t('A1 neighbor rung exists (absolute-episode comment)', src.includes('Absolute-episode neighbor rung'), 'marker');
  t('A2 guard E >= 100 pins', /if \(episode >= 100\) \{/.test(src), 'episode>=100');
  t('A3 offsets bounded [-1,1,-2,2]', src.includes('for (const off of [-1, 1, -2, 2])'), 'offsets');
  t('A4 single-candidate uniqueness (found.length === 1)', src.includes('if (found.length === 1) return found[0];'), 'unique');
  t('A5 season-list cache map declared', src.includes('const _seasonListCache = new Map()'), 'cache');
  t('A6 seasonList caches only non-empty lists', src.includes('if (links.size) cacheSet(_seasonListCache, ck, links);'), 'no-empty-cache');
  t('A7 neighbor uses seasonList (shared cache)', (src.match(/await seasonList\(postId, ns, seriesUrl\)/g) || []).length === 1, 'seasonList(ns)');
  t('A8 completeness rung rides seasonList too', src.includes('const more = await seasonList(postId, season, seriesUrl);'), 'rung2');
  t('A9 megaplay rows built once from srv', src.includes('const megaplayRows = srv.megaplay.slice(0, 2).map'), 'rows');
  t('A10 megaplay ships ALONGSIDE ravok (cache path)', src.includes('if (stream) return [stream, ...megaplayRows];'), 'with-cache');
  t('A11 megaplay ships ALONGSIDE ravok (fresh path)', src.includes('return [result, ...megaplayRows];'), 'with-fresh');
  t('A12 ravok-fail falls back to megaplay rows', /if \(!resolved\) \{[\s\S]*?if \(megaplayRows\.length\) return megaplayRows;/m.test(src), 'fail-fallback');
  t('A13 constructed-URL rung still last (unchanged)', src.lastIndexOf('Last rung: torofilm episode posts') > src.lastIndexOf('Absolute-episode neighbor rung'), 'order');
  t('A14 caches export carries _seasonListCache', src.includes('caches: { _pageCache, _signCache, _seasonListCache }'), 'export');
  t('A15 sub/dub labels preserved', src.includes("'Megaplay Dub' : 'Megaplay Sub'"), 'labels');

  const wrap = fs.readFileSync(`${ROOT}/src/source/AnimeSalt.js`, 'utf8');
  t('A16 wrapper partitions megaplay rows by _label', wrap.includes("_label.startsWith('Megaplay')"), 'partition');
  t('A17 wrapper emits megaplay RAW rows (URL meta)', wrap.includes('url: new URL(e.url)'), 'raw');
  t('A18 wrapper comment updated to alongside posture', wrap.includes('ALONGSIDE ravok'), 'comment');

  const idx = fs.readFileSync(`${ROOT}/src/index.js`, 'utf8');
  t('A19 VERSION bumped to 1.9.238', idx.includes("const VERSION = '1.9.238';"), 'version');
}

// ── Part B: module shape (offline) ───────────────────────────────────────────
let provider = null;
try { provider = require_(`${ROOT}/src/nuvio/animesalt.cjs`); } catch (e) { t('B1 provider loads', false, e?.message); }
if (provider) {
  t('B1 provider loads', true, '');
  t('B2 seasonList exported', typeof provider.seasonList === 'function', typeof provider.seasonList);
  t('B3 _seasonListCache exposed', provider.caches?._seasonListCache instanceof Map, String(provider.caches?._seasonListCache));
  t('B4 resolveEpisodeUrl exported', typeof provider.resolveEpisodeUrl === 'function', '');
}

// ── Part C: live episode-map pins (SKIP on egress failure) ───────────────────
// Reachability rides the PROVIDER's own transport (got_scraping_helper) —
// plain undici fetch is TLS-challenged by the site's CDN (measured 403 vs
// helper 200), so a fetch-based probe would skip-pin a healthy site.
const { httpGet: probeGet } = require_(`${ROOT}/src/nuvio/got_scraping_helper.cjs`);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function reachable() {
  try {
    const h = await probeGet('https://animesalt.cx/series/one-piece/', { headers: { 'User-Agent': UA }, timeoutMs: 15000 });
    return typeof h === 'string' && h.length > 500;
  } catch { return false; }
}
if (provider && typeof provider.resolveEpisodeUrl === 'function') {
  const up = await reachable();
  if (!up) {
    tskip('C live episode-map pins (site unreachable from sandbox egress)');
  } else {
    const OP = 'https://animesalt.cx/series/one-piece/';
    const u22 = await provider.resolveEpisodeUrl(OP, 22, 1105); // TMDB S22 (Egghead) → site S21
    t('C1 TMDB 22:1105 → site 21x1105 (neighbor rung)', /\/episode\/one-piece-21x1105\//.test(String(u22)), u22);
    const u21 = await provider.resolveEpisodeUrl(OP, 21, 896);  // TMDB S21 (Wano) → site S20
    t('C2 TMDB 21:896 → site 20x896 (neighbor rung)', /\/episode\/one-piece-20x896\//.test(String(u21)), u21);
    const u11 = await provider.resolveEpisodeUrl(OP, 1, 1);     // exact hit unchanged
    t('C3 TMDB 1:1 → exact 1x1 (regression)', /\/episode\/one-piece-1x1\//.test(String(u11)), u11);
    const uMiss = await provider.resolveEpisodeUrl(OP, 21, 99999); // no neighbor carries it
    t('C4 TMDB 21:99999 → honest null', uMiss === null || uMiss === undefined, uMiss);
    const uRel = await provider.resolveEpisodeUrl(OP, 3, 7);    // E < 100 → guard: no neighbor scan
    t('C5 E<100 miss stays honest null (guard)', uRel === null || uRel === undefined, uRel);
    const cached = provider.caches._seasonListCache;
    t('C6 season-list cache warmed (binge cost: one fetch)', cached && cached.size >= 1, cached && cached.size);
  }
}

// ── Part D: live getStreams all-servers pins (SKIP on egress failure) ────────
if (provider && typeof provider.getStreams === 'function') {
  const up = await reachable();
  if (!up) {
    tskip('D live getStreams all-servers pins (site unreachable)');
  } else {
    const rows = await provider.getStreams({
      tmdbId: '37854', mediaType: 'series', season: 22, episode: 1105,
      title: 'One Piece', year: 1999,
    });
    t('D1 Egghead 1105 rows ≥ 2 (ravok + megaplay)', Array.isArray(rows) && rows.length >= 2, rows && rows.length);
    const ravok = (rows || []).find((r) => typeof r.url === 'string' && r.url.includes('/cdn/hls/'));
    t('D2 ravok card present (signed master)', !!ravok, ravok && ravok.url);
    t('D3 ravok card carries audioTracks', !!ravok && Array.isArray(ravok.audioTracks) && ravok.audioTracks.length >= 3, ravok && ravok.audioTracks);
    const mpSub = (rows || []).find((r) => r._label === 'Megaplay Sub');
    const mpDub = (rows || []).find((r) => r._label === 'Megaplay Dub');
    t('D4 Megaplay Sub row emitted alongside', !!mpSub, mpSub && mpSub.url);
    t('D5 Megaplay Dub row emitted alongside', !!mpDub, mpDub && mpDub.url);
  }
}

console.log(`\ntask447_animesalt_episode_unit: ${pass} pass, ${fail} fail, ${skip} skip`);
if (failures.length) {
  console.log('FAILURES:');
  for (const f of failures) console.log(`  - ${f.name}: ${f.got}`);
  process.exit(1);
}
process.exit(0);
