// Task 504-r2 loose ends:
// 1. the vendor's TRUE covering set for abs 62 (S2E1) — what do the names
//    parse to, and would the reconciliation keep them?
// 2. the vendor's HOTD (tt11198330) bindings — does any row cover S03E01?
const { createClient } = require('@libsql/client');
const fs = require('fs');
const zlib = require('zlib');
const os = require('os');
const path = require('path');
const parse = require('../src/utils/antarcticaParse.cjs');
const { seedLocateSeasonEpisode } = require('../src/utils/antarcticaIndex.cjs');
const offsets = require('../src/vendor/antarctica/onepace-catalog.json').tmdb.seasonOffsets;

const tmp = path.join(os.tmpdir(), `loose-${process.pid}.db`);
fs.writeFileSync(tmp, zlib.gunzipSync(fs.readFileSync('src/vendor/antarctica/pd-index.db.gz')));
const db = createClient({ url: `file:${tmp}` });

(async () => {
  const rows = await db.execute(`SELECT file_id, name, quality, episode, episode_end FROM pd_files
    WHERE imdb_id='tt0388629' AND episode IS NOT NULL AND episode <= 62 AND COALESCE(episode_end, episode) >= 62`).then((r) => r.rows);
  console.log(`TRUE covering set for abs 62 (S2E1): ${rows.length} rows`);
  for (const r of rows) {
    const se = parse.parseSeasonEpisodeFromName(String(r.name || ''));
    const locS = se.episode != null ? seedLocateSeasonEpisode(offsets, Number(se.episode)) : null;
    console.log(`  store=[${r.episode}..${r.episode_end}] parse=${JSON.stringify(se)} parseLoc=${JSON.stringify(locS)} | ${String(r.name).slice(0, 66)}`);
  }
  const hotd = await db.execute(`SELECT type, season, episode, episode_end, name, url IS NOT NULL AS has_url FROM pd_files
    WHERE imdb_id='tt11198330' AND imdb_id != ''`).then((r) => r.rows);
  console.log(`\nHOTD vendor rows: ${hotd.length}`);
  for (const r of hotd) console.log(`  type=${r.type} S${r.season}E${r.episode}-${r.episode_end || '?'} url=${r.has_url} | ${String(r.name).slice(0, 60)}`);
  try { db.close(); } catch {}
  try { fs.unlinkSync(tmp); } catch {}
})();
