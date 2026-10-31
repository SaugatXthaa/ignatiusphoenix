#!/usr/bin/env node
// scripts/task419_tenies_unit.mjs
// Task 419 unit pins for the tenies source (src/nuvio/tenies.cjs + src/source/Tenies.js).
// All fixtures are REAL upstream strings measured 2026-10-31 from
// videodb.cloud embed pages (Inception tmdb 27205 movie player, Squid Game
// tmdb 93405 S1 serial player) — see worklog Task 419.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const p = require_('../src/nuvio/tenies.cjs');

let pass = 0, fail = 0;
function ok(cond, tag) {
  if (cond) { pass++; console.log(`  ok ${tag}`); }
  else { fail++; console.log(`FAIL ${tag}`); }
}

// ── REAL fixture: Inception movie file value (unescaped from the embed JSON) ──
const INCEPTION_FILE = '[SD]{Русский}https://cdn3-videodb.online/mp4/movies/12_22/Inception_2010/Inception_2010_RUS_HD.mp4;{Грузинский}https://cdn3-videodb.online/mp4/dubbed/release/Inception_2010/Inception_2010_GEO_SD.mp4;{Английский}https://cdn3-videodb.online/mp4/movies/12_22/Inception_2010/Inception_2010_ENG_HD.mp4;,[HD]{Русский}https://cdn3-videodb.online/mp4/movies/12_22/Inception_2010/Inception_2010_RUS_HD.mp4;{Грузинский}https://cdn3-videodb.online/mp4/dubbed/release/Inception_2010/Inception_2010_GEO_HD.mp4;{Английский}https://cdn3-videodb.online/mp4/movies/12_22/Inception_2010/Inception_2010_ENG_HD.mp4;,[4K]{Русский}https://cdn3-videodb.online/mp4/movies/12_22/Inception_2010/Inception_2010_RUS_HD.mp4;{Грузинский}https://cdn3-videodb.online/mp4/dubbed/release/Inception_2010/Inception_2010_GEO_SD.mp4;{Английский}https://cdn3-videodb.online/mp4/movies/12_22/Inception_2010/Inception_2010_ENG_HD.mp4;';
// ── REAL fixture: Squid Game S1E1 file value (serial) ──
const SG_EP1_FILE = '[SD]{Грузинский}https://cdn3-videodb.online/mp4/serials/09_21/Squid_Game_2021_SE1/Squid_Game_2021_SE1_EP1_GEO__SD.mp4;{Английский}https://cdn3-videodb.online/mp4/serials/09_21/Squid_Game_2021_SE1/Squid_Game_2021_SE1_EP1_ENG__SD.mp4;,[HD]{Грузинский}https://cdn3-videodb.online/mp4/serials/09_21/Squid_Game_2021_SE1/Squid_Game_2021_SE1_EP1_GEO__HD.mp4;{Английский}https://cdn3-videodb.online/mp4/serials/09_21/Squid_Game_2021_SE1/Squid_Game_2021_SE1_EP1_ENG__HD.mp4;';
const SG_EP2_FILE = SG_EP1_FILE.replaceAll('EP1', 'EP2');

console.log('parseFileString:');
{
  const rows = p.parseFileString(INCEPTION_FILE);
  ok(rows.length === 9, `9 (url,lang,bucket) entries from the real movie fixture — 3 buckets × 3 items, matches raw HTML (got ${rows.length})`);
  ok(rows.filter(r => r.lang === 'Russian').length === 3, 'Грузинский→Russian mapping across buckets');
  ok(rows.filter(r => r.lang === 'Georgian').length === 3, 'Грузинский→Georgian mapping');
  ok(rows.filter(r => r.lang === 'English').length === 3, 'Английский→English mapping');
  ok(rows.every(r => r.url.startsWith('https://cdn3-videodb.online/')), 'all urls on cdn3-videodb.online');
  ok(new Set(rows.map(r => r.bucket)).size === 3, 'buckets SD/HD/4K captured');
  ok(p.parseFileString('').length === 0 && p.parseFileString(null) === undefined ? false : p.parseFileString('').length === 0, 'empty string → []');
  ok(p.parseFileString('garbage [SD]{X}not-a-url;').length === 0, 'non-url item dropped');
}

console.log('qualityFor (filename marker first; measured 4K-bucket rule):');
{
  ok(p.qualityFor('https://cdn3-videodb.online/x/Film_4K.mp4', 'HD') === '4K', 'filename _4K wins even under an HD bucket');
  ok(p.qualityFor('https://cdn3-videodb.online/x/Film_2160.mp4', 'SD') === '4K', 'filename 2160 wins');
  ok(p.qualityFor('https://cdn3-videodb.online/x/Inception_2010_ENG_HD.mp4', '4K') === 'HD', 'MEASURED RULE: 4K bucket + *_HD.mp4 file → HD (no fabricated 4K)');
  ok(p.qualityFor('https://cdn3-videodb.online/x/Inception_2010_ENG_HD.mp4', 'SD') === 'HD', 'filename HD beats SD bucket');
  ok(p.qualityFor('https://cdn3-videodb.online/x/Inception_2010_GEO_SD.mp4', 'SD') === 'SD', 'filename SD + SD bucket → SD');
  ok(p.qualityFor('https://cdn3-videodb.online/x/Dune_Part_Two_2024_ENG.mp4', 'HD') === 'HD', 'markerless file under HD bucket → bucket label');
  ok(p.qualityFor('https://cdn3-videodb.online/x/Film.mp4', '4K') === 'HD', 'markerless file under 4K bucket → HD (never 4K without filename proof)');
  ok(p.qualityFor('https://cdn3-videodb.online/x/Film.mp4', '') === 'Auto', 'no bucket no marker → Auto');
}

console.log('parseEmbedHtml (real page shapes):');
{
  const movieHtml = '<script>var player = new VideoDBNativePlayer({\n "default_quality": "480p",\n "file": "' + INCEPTION_FILE.replaceAll('\\/', '/').replaceAll('"', '\\"') + '",\n "subtitle": "",\n}, []);</script>';
  const rows = p.parseEmbedHtml(movieHtml.replace(/https:\/\//g, 'https:\\/\\/'));
  ok(rows.length === 9, 'movie embed: 9 entries parsed through JSON-escaped page bytes (got ' + rows.length + ')');
  const serialHtml = '{"file":"' + SG_EP1_FILE.replace(/"/g, '\\"') + '"},{"file":"' + SG_EP2_FILE.replace(/"/g, '\\"') + '"}';
  const srows = p.parseEmbedHtml(serialHtml);
  ok(srows.length === 8, 'serial embed: both episode file blocks parsed (got ' + srows.length + ')');
  ok(p.parseEmbedHtml('<html>404 not found</html>').length === 0, '404 page body → []');
}

console.log('episodeOf:');
{
  ok(p.episodeOf('https://cdn3-videodb.online/x/Show_SE1_EP7_ENG.mp4') === 7, 'EP7 → 7');
  ok(p.episodeOf('https://cdn3-videodb.online/x/Film.mp4') === null, 'movie file → null');
}

console.log('langLabel:');
{
  ok(p.langLabel('Грузинский') === 'Georgian', 'Georgian');
  ok(p.langLabel('Русский') === 'Russian', 'Russian');
  ok(p.langLabel('SomeOther') === 'SomeOther', 'unknown token passes through unchanged');
  ok(p.langLabel('') === null, 'empty → null');
}

console.log('getStreams e2e (live upstream, Inception tmdb 27205):');
{
  const rows = await p.getStreams({ tmdbId: '27205', mediaType: 'movie' });
  ok(Array.isArray(rows) && rows.length >= 3, `movie rows ≥3 (got ${rows.length})`);
  ok(rows.every(r => /^https:\/\/cdn3-videodb\.online\//.test(r.url)), 'all rows cdn3 direct MP4s');
  ok(rows.some(r => r.audioLang === 'English') && rows.some(r => r.audioLang === 'Georgian'), 'multi-audio English+Georgian cards');
  ok(rows.every(r => r.quality !== '4K'), 'no fabricated 4K on videodb rows');
  ok(rows.every(r => r.name === 'Tenies'), 'server identity Tenies');
}
console.log('getStreams e2e (live serial, Squid Game S1E1 tmdb 93405):');
{
  const rows = await p.getStreams({ tmdbId: '93405', mediaType: 'series', season: 1, episode: 1 });
  ok(Array.isArray(rows) && rows.length >= 2, `S1E1 rows ≥2 (got ${rows.length})`);
  ok(rows.every(r => /EP1/i.test(r.url)), 'only EP1 rows for episode 1 (no season bleed)');
}
console.log('getStreams e2e (live anime, Attack on Titan S1E1 tmdb 1429):');
{
  const rows = await p.getStreams({ tmdbId: '1429', mediaType: 'series', season: 1, episode: 1 });
  ok(Array.isArray(rows) && rows.length >= 1, `anime S1E1 rows ≥1 (got ${rows.length})`);
}
console.log('getStreams honest zero (nonexistent tmdb):');
{
  const rows = await p.getStreams({ tmdbId: '999999999', mediaType: 'movie' });
  ok(Array.isArray(rows) && rows.length === 0, `nonexistent id → honest empty (got ${rows.length})`);
}
console.log('cache behavior (second call served from cache):');
{
  const t0 = Date.now();
  const rows = await p.getStreams({ tmdbId: '27205', mediaType: 'movie' });
  ok(Date.now() - t0 < 250 && rows.length >= 3, `cached second call fast (${Date.now() - t0}ms)`);
}

console.log('ExtractorRegistry claim (Task 419 silent-drop regression pin):');
{
  const { createExtractors, ExtractorRegistry } = await import('../src/extractor/index.js');
  const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  const exts = createExtractors({}, logger);
  const url = new URL('https://cdn3-videodb.online/mp4/movies/12_22/Inception_2010/Inception_2010_ENG_HD.mp4');
  const matching = exts.filter((e) => { try { return e.supports({}, url, {}); } catch { return false; } });
  ok(matching.map((e) => e.id).includes('directstream'), 'DirectStream claims cdn3-videodb.online (was: silent [] drop)');
  const reg = new ExtractorRegistry(logger, exts);
  const out = await reg.handle({ hostUrl: new URL('http://127.0.0.1:7333') }, url, { sourceId: 'tenies' }, true);
  ok(out.length === 1 && String(out[0].format).includes('mp4'), 'registry emits an mp4 card (got ' + out.length + ')');
  ok(out[0]?.label === 'VideoDB', 'per-host server label VideoDB (Task 213 pattern)');
}

console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
