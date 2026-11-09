// Task 504 — the vendor-seed floor battery (the instrument the VERSION
// comment references as task504_seed_unit). Covers, against the REAL vendor
// file (src/vendor/antarctica/pd-index.db.gz) and a REAL local SQL tier
// (sqlPool r13 file: E2E precedent):
//   1. translation vectors — seedLocateSeasonEpisode / seedTranslateOnePace
//      vs the forward law absoluteEpisodeOf (abs(S,E) = offs[S] + E): S1,
//      S2, season boundaries, cross-season clamp (incl. the S1 clamp path),
//      beyond-table drops, invalid inputs.
//   2. kill switch — ANTARCTICA_SEED_DB=0 → zero work, zero file IO.
//   3. the real seed — staged count = 1,736 honest rows (of 1,776 importable
//      candidates; 40 unbindable-series rows dropped pre-ingest).
//   4. idempotence guard — second boot call returns 0 (0.9× src-count law).
//   5. flush-drain regression — the 1,736-row burst MUST fully reach the SQL
//      tier (the pre-Task-504 bug stalled everything past the first 200 rows
//      until some later ingest).
//   6. store honesty — src='seed-db' everywhere, content_id never null, zero
//      workers.dev urls (the probed-dead class), zero resolver-backed rows.
//   7. serving queries on the seeded store — One Pace translated seasons
//      (S22E3 = absolute 1091, S1E1), data-driven series/movie vectors, and
//      the negative class (season beyond the table, movie-as-series).
//   8. guard restore — after deleting the One Pace rows (a TTL-expiry
//      surrogate), the next boot call re-seeds them.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const PASS = []; const FAIL = [];
const t = (name, fn) => Promise.resolve()
  .then(fn)
  .then(() => { PASS.push(name); console.log(`  PASS ${name}`); })
  .catch((e) => { FAIL.push(`${name}: ${e.message}`); console.log(`  FAIL ${name}: ${e.message}`); });

const TMPDB = path.join(os.tmpdir(), `task504-seed-unit-${process.pid}.db`);
process.env.DATABASE_URL = `file://${TMPDB}`; // three slashes — sqlPool's dialect gate (r13 file: law)
delete process.env.ANTARCTICA_SEED_DB;

const { seedFromVendorDb, seedLocateSeasonEpisode, seedTranslateOnePace, query, stats } =
  require('../src/utils/antarcticaIndex.cjs');
const { createClient } = require('@libsql/client');
const offsets = require('../src/vendor/antarctica/onepace-catalog.json').tmdb.seasonOffsets;
const offs = (s) => Number(offsets[String(s)]);

// ── 1. translation vectors ──
await t('locate: S1 vectors (offset-less season)', () => {
  assert.deepStrictEqual(seedLocateSeasonEpisode(offsets, 1), { season: 1, episode: 1 });
  assert.deepStrictEqual(seedLocateSeasonEpisode(offsets, 60), { season: 1, episode: 60 });
  // boundary law: abs == offs[S] belongs to the PREVIOUS season's last episode
  assert.deepStrictEqual(seedLocateSeasonEpisode(offsets, 61), { season: 1, episode: 61 });
});
await t('locate: S2/S3 boundaries', () => {
  assert.deepStrictEqual(seedLocateSeasonEpisode(offsets, 62), { season: 2, episode: 1 });
  assert.deepStrictEqual(seedLocateSeasonEpisode(offsets, 77), { season: 2, episode: 16 });
  assert.deepStrictEqual(seedLocateSeasonEpisode(offsets, 78), { season: 3, episode: 1 });
});
await t('locate: S22E3 = absolute 1091 (forward-law pin)', () => {
  // forward: absoluteEpisodeOf(seed, 22, 3) = offs[22] + 3 = 1088 + 3 = 1091
  assert.deepStrictEqual(seedLocateSeasonEpisode(offsets, 1091), { season: 22, episode: 3 });
  assert.deepStrictEqual(seedLocateSeasonEpisode(offsets, 1090), { season: 22, episode: 2 });
});
await t('locate: beyond-table → null (never mistranslate)', () => {
  // season === last offset key (23) → no next offset → unboundable → null
  assert.strictEqual(seedLocateSeasonEpisode(offsets, offs(23) + 1), null);
  assert.strictEqual(seedLocateSeasonEpisode(offsets, 5000), null);
  assert.strictEqual(seedLocateSeasonEpisode(offsets, NaN), null);
  assert.strictEqual(seedLocateSeasonEpisode(offsets, 0), null);
  assert.strictEqual(seedLocateSeasonEpisode(offsets, -5), null);
});
await t('translate: single-episode rows', () => {
  assert.deepStrictEqual(seedTranslateOnePace(offsets, 1091, null), { season: 22, episode: 3, episodeEnd: 3 });
  assert.deepStrictEqual(seedTranslateOnePace(offsets, 1091, 1091), { season: 22, episode: 3, episodeEnd: 3 });
  assert.deepStrictEqual(seedTranslateOnePace(offsets, 5, null), { season: 1, episode: 5, episodeEnd: 5 });
});
await t('translate: within-season range keeps its season', () => {
  // S22 range abs 1089..1091 → E1..E3
  assert.deepStrictEqual(seedTranslateOnePace(offsets, 1089, 1091), { season: 22, episode: 1, episodeEnd: 3 });
});
await t('translate: cross-season range clamps to the START season count', () => {
  // boundary pin: abs(S,E) = offs[S] + E → S4E1 = 91+1 = 92, S4E2 = 93
  assert.deepStrictEqual(seedTranslateOnePace(offsets, 92, 92), { season: 4, episode: 1, episodeEnd: 1 });
  // start S4E2 (abs 93), end deep in a later season → clamp to S4's count
  // (offs[5] − offs[4] = 130 − 91 = 39), never a wrong-season end
  const r = seedTranslateOnePace(offsets, 93, 200);
  assert.strictEqual(r.season, 4);
  assert.strictEqual(r.episode, 2);
  assert.strictEqual(r.episodeEnd, 39);
});
await t('translate: S1 cross-season clamp (the offs["1"]=0 path)', () => {
  // start S1E10 (abs 10), end far beyond → S1 count = offs[2] − offs[1] = 61
  const r = seedTranslateOnePace(offsets, 10, 200);
  assert.strictEqual(r.season, 1);
  assert.strictEqual(r.episode, 10);
  assert.strictEqual(r.episodeEnd, 61);
});
await t('translate: beyond-table start → null (row dropped at import)', () => {
  assert.strictEqual(seedTranslateOnePace(offsets, offs(23) + 3, null), null);
  assert.strictEqual(seedTranslateOnePace(offsets, 0, 10), null);
});

// ── 2. kill switch ──
await t('kill switch: ANTARCTICA_SEED_DB=0 → 0 before any IO', async () => {
  process.env.ANTARCTICA_SEED_DB = '0';
  try { assert.strictEqual(await seedFromVendorDb(), 0); }
  finally { delete process.env.ANTARCTICA_SEED_DB; }
});

// ── 3. the real seed ──
let stagedFirst = 0;
await t('seed: first import stages exactly 1,736 honest rows', async () => {
  stagedFirst = await seedFromVendorDb();
  assert.strictEqual(stagedFirst, 1736);
});

// ── 5. flush-drain regression (the 1,736-row burst must fully reach SQL) ──
await t('drain: the whole burst lands in the SQL tier (pre-504 bug stalls at 200)', async () => {
  // the seed staged 1,736 rows inside one debounce window; the first flush
  // writes 200, the Task-504 drain re-arms at 100ms until empty (~3.9s total)
  const deadline = Date.now() + 15000;
  let n = 0;
  while (Date.now() < deadline) {
    const v = createClient({ url: `file://${TMPDB}` });
    try {
      n = Number((await v.execute(`SELECT COUNT(*) n FROM antarctica_pd_files WHERE src='seed-db'`)).rows[0]?.n || 0);
    } finally { try { v.close(); } catch { } }
    if (n === 1736) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  assert.strictEqual(n, 1736);
});
await t('seed: idempotence guard — second boot call is a no-op', async () => {
  // the guard counts SQL-tier rows: it is a BOOT-to-boot law (next boot is
  // hours later, flush long landed). Asserted here AFTER the drain.
  assert.strictEqual(await seedFromVendorDb(), 0);
});

// ── 6. store honesty ──
await t('honesty: src/content_id/url laws on the seeded store', async () => {
  const v = createClient({ url: `file://${TMPDB}` });
  try {
    const bad = await v.execute(`SELECT COUNT(*) n FROM antarctica_pd_files
       WHERE src != 'seed-db' OR content_id IS NULL OR content_id = ''
          OR url LIKE '%workers.dev%' OR (url IS NOT NULL AND file_id NOT LIKE 'rs:%')`).then((r) => r.rows[0].n);
    assert.strictEqual(Number(bad), 0);
    const movies = await v.execute(`SELECT COUNT(*) n FROM antarctica_pd_files WHERE src='seed-db' AND type='movie'`).then((r) => r.rows[0].n);
    assert.strictEqual(Number(movies), 122); // the class-B movie census
    const op = await v.execute(`SELECT COUNT(*) n FROM antarctica_pd_files WHERE src='seed-db' AND content_id='tt0388629'`).then((r) => r.rows[0].n);
    assert.strictEqual(Number(op), 1370); // the translated One Pace rows
    const opUnbound = await v.execute(`SELECT COUNT(*) n FROM antarctica_pd_files WHERE src='seed-db' AND content_id='tt0388629' AND (season IS NULL OR episode IS NULL)`).then((r) => r.rows[0].n);
    assert.strictEqual(Number(opUnbound), 0); // no absolute-space row survived raw
  } finally { try { v.close(); } catch { } }
});

// ── 7. serving queries on the seeded store ──
await t('serve: One Pace translated seasons (S22E3 = abs 1091, S1E1)', async () => {
  const s22 = await query('tt0388629', 'series', 22, 3);
  assert.ok(s22.length >= 1, `S22E3 rows=${s22.length}`);
  assert.ok(s22.every((r) => Number(r.season) === 22 && Number(r.episode) <= 3 && (r.episode_end == null || Number(r.episode_end) >= 3)));
  const s1 = await query('tt0388629', 'series', 1, 1);
  assert.ok(s1.length >= 1, `S1E1 rows=${s1.length}`);
});
await t('serve: data-driven series + movie vectors', async () => {
  const v = createClient({ url: `file://${TMPDB}` });
  try {
    const ser = await v.execute(`SELECT content_id, season, episode FROM antarctica_pd_files
        WHERE src='seed-db' AND type='series' AND content_id != 'tt0388629'
          AND season IS NOT NULL AND episode IS NOT NULL LIMIT 1`).then((r) => r.rows[0]);
    assert.ok(ser, 'no season-bound series row?');
    const rows = await query(ser.content_id, 'series', Number(ser.season), Number(ser.episode));
    assert.ok(rows.length >= 1, `no serve for ${ser.content_id} S${ser.season}E${ser.episode}`);
    const mv = await v.execute(`SELECT content_id FROM antarctica_pd_files
        WHERE src='seed-db' AND type='movie' LIMIT 1`).then((r) => r.rows[0]);
    const mrows = await query(mv.content_id, 'movie');
    assert.ok(mrows.length >= 1, `no movie serve for ${mv.content_id}`);
  } finally { try { v.close(); } catch { } }
});
await t('serve: negative class (beyond-table season, movie-as-series)', async () => {
  assert.strictEqual((await query('tt0388629', 'series', 30, 1)).length, 0);
  const v = createClient({ url: `file://${TMPDB}` });
  try {
    const mv = await v.execute(`SELECT content_id FROM antarctica_pd_files WHERE src='seed-db' AND type='movie' LIMIT 1`).then((r) => r.rows[0]);
    assert.strictEqual((await query(mv.content_id, 'series', 1, 1)).length, 0);
  } finally { try { v.close(); } catch { } }
});

// ── 8. guard restore (TTL-expiry surrogate) ──
await t('guard restore: deleted rows re-seed on the next boot call', async () => {
  const v = createClient({ url: `file://${TMPDB}` });
  try { await v.execute(`DELETE FROM antarctica_pd_files WHERE src='seed-db' AND content_id='tt0388629'`); }
  finally { try { v.close(); } catch { } }
  const staged = await seedFromVendorDb(); // have ≈ 366 < 0.9 × 1776 → re-seed
  assert.strictEqual(staged, 1736);
  const back = await query('tt0388629', 'series', 22, 3);
  assert.ok(back.length >= 1, 'One Pace rows not restored');
});

console.log(`\ntask504_seed_unit: ${PASS.length} pass, ${FAIL.length} fail`);
if (FAIL.length) { console.log(FAIL.map((f) => `  ✗ ${f}`).join('\n')); process.exitCode = 1; }
try { fs.unlinkSync(TMPDB); } catch { }
