// Task 504 — vendor pd-index SCHEMA + BINDING profile (the instrument the
// VERSION comment references). Complements task504_final_census.cjs (import
// classes) + task504_probe_classes.cjs (live playability probes):
//   1. the resolver split (needs_resolution 1 vs 2) — the deliberate non-import
//   2. the workers.dev direct rows — probed-dead class
//   3. the series-binding breakdown of the importable classes with the EXACT
//      seed translation law (seedLocateSeasonEpisode from the store module):
//      One Pace translatable / One Pace beyond-table / absolute-space others /
//      episode-less / honest season-bound
//   4. the projected staged count (junk-name law applied to vendor names)
const { createClient } = require('@libsql/client');
const fs = require('fs');
const zlib = require('zlib');
const os = require('os');
const path = require('path');
const antarcticaParse = require('../src/utils/antarcticaParse.cjs');

const GZ = process.argv[2] || '/home/z/my-project/upload/antarctica-pd-index.db.gz';
const tmp = path.join(os.tmpdir(), `pdseed-profile-${process.pid}.db`);
fs.writeFileSync(tmp, zlib.gunzipSync(fs.readFileSync(GZ)));
const db = createClient({ url: `file:${tmp}` });
const ONE = (sql) => db.execute(sql).then((r) => r.rows[0]);

const offsets = require('../src/vendor/antarctica/onepace-catalog.json').tmdb.seasonOffsets;
const { seedLocateSeasonEpisode } = require('../src/utils/antarcticaIndex.cjs');

(async () => {
  console.log('schema:', JSON.stringify((await db.execute(`SELECT sql FROM sqlite_master WHERE name='pd_files'`)).rows[0]?.sql?.slice(0, 400)));

  const rs = await ONE(`SELECT
    SUM(CASE WHEN COALESCE(needs_resolution,0)=1 THEN 1 ELSE 0 END) res1,
    SUM(CASE WHEN COALESCE(needs_resolution,0)=2 THEN 1 ELSE 0 END) res2,
    SUM(CASE WHEN COALESCE(needs_resolution,0)=0 THEN 1 ELSE 0 END) res0
    FROM pd_files WHERE file_id LIKE 'rs:%'`);
  console.log('rs: rows needs_resolution split:', JSON.stringify(rs));

  const wk = await ONE(`SELECT COUNT(*) n FROM pd_files WHERE file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=0 AND url LIKE '%workers.dev%'`);
  console.log('workers.dev direct rows:', wk.n);

  // the importable classes, split by binding honesty (the seed's own loop law)
  const IMP = `((file_id NOT LIKE 'rs:%') OR (file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=0 AND url LIKE '%.r2.dev/%'))
      AND imdb_id IS NOT NULL AND imdb_id != '' AND type IN ('movie','series')`;
  const bind = await db.execute(`SELECT file_id, imdb_id, type, season, episode, episode_end, name, size, quality, languages
      FROM pd_files WHERE ${IMP}`).then((r) => r.rows);
  let oneTranslatable = 0, oneBeyond = 0, absOthers = 0, episodeLess = 0, seasonBound = 0, movies = 0;
  let junkNames = 0, projectedStaged = 0;
  const dupKeys = new Set();
  for (const r of bind) {
    if (String(r.type) === 'movie') { movies++; }
    else {
      const season = r.season != null && Number.isFinite(Number(r.season)) ? Number(r.season) : null;
      const episode = r.episode != null && Number.isFinite(Number(r.episode)) ? Number(r.episode) : null;
      if (season == null && episode != null && String(r.imdb_id) === 'tt0388629') {
        const se = seedLocateSeasonEpisode(offsets, Number(episode));
        if (se) oneTranslatable++; else oneBeyond++;
      } else if (season == null && episode != null) absOthers++;
      else if (episode == null) episodeLess++;
      else seasonBound++;
    }
    // projected staged: the seed's row → ingestRows laws (junk name, id law)
    const isRs = String(r.file_id || '').startsWith('rs:');
    const name = r.name || null;
    if (name && antarcticaParse.isJunkStreamName(name)) { junkNames++; continue; }
    const fid = isRs ? 'rs:profile' : String(r.file_id || '');
    if (!/^[A-Za-z0-9:]{4,40}$/.test(fid)) continue;
    projectedStaged++;
    dupKeys.add(`${fid}|${r.imdb_id}`);
  }
  console.log(`binding profile: movies=${movies} seasonBound=${seasonBound} onePaceTranslatable=${oneTranslatable} onePaceBeyondTable=${oneBeyond} absSpaceOthers=${absOthers} episodeLess=${episodeLess}`);
  console.log(`projected staged=${projectedStaged} (junkNames=${junkNames}) of importable=${bind.length}`);
  console.log(`distinct (id|content) keys=${dupKeys.size}`);

  try { db.close(); } catch {}
  try { fs.unlinkSync(tmp); } catch {}
})();
