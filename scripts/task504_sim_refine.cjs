// Task 504 — simulate the index-lane refinement for the vendor's One Pace
// rows: does parseSeasonEpisode on their names contradict the TRANSLATED
// (season, episode) binding and drop them (the Task-492 refinement law)?
const { createClient } = require('@libsql/client');
const fs = require('fs');
const zlib = require('zlib');
const os = require('os');
const path = require('path');
const parse = require('../src/utils/antarcticaParse.cjs');

const tmp = path.join(os.tmpdir(), `sim-${process.pid}.db`);
fs.writeFileSync(tmp, zlib.gunzipSync(fs.readFileSync('src/vendor/antarctica/pd-index.db.gz')));
const db = createClient({ url: `file:${tmp}` });

const offsets = require('../src/vendor/antarctica/onepace-catalog.json').tmdb.seasonOffsets;
const offs = (s) => Number(offsets[String(s)]);
const locate = (abs) => {
  const keys = Object.keys(offsets).map(Number).filter((s) => s >= 2).sort((a, b) => a - b);
  let season = 1;
  for (const s of keys) { if (offs(s) < abs) season = s; else break; }
  if (season === keys[keys.length - 1]) return null;
  return { season, episode: abs - offs(season) };
};

(async () => {
  // the rows a production S22E3 request would pull (translated season 22, ep 3, abs 1091)
  const rows = await db.execute(`SELECT file_id, name, quality, season, episode, episode_end FROM pd_files
    WHERE imdb_id='tt0388629' AND episode IS NOT NULL AND episode <= 1091 AND (episode_end IS NULL OR episode_end >= 1091)`).then((r) => r.rows);
  console.log(`vendor rows covering abs 1091 (S22E3): ${rows.length}`);
  const se22 = { season: 22, episode: 3 };
  for (const r of rows.slice(0, 10)) {
    const se = parse.parseSeasonEpisodeFromName(String(r.name || ''));
    const keep = !(se.season != null && Number(se.season) !== Number(se22.season))
      && !(Number.isFinite(Number(se22.episode)) && se.episode != null
        && (Number(se22.episode) < se.episode || Number(se22.episode) > (se.episodeEnd != null ? se.episodeEnd : se.episode)));
    console.log(`  ${keep ? 'KEEP' : 'DROP'}  abs=${r.episode} se=${JSON.stringify(se)}  name=${String(r.name).slice(0, 70)}`);
  }
  // the same simulation for S1E1 (abs 1) — the lane that DID deliver
  const rows1 = await db.execute(`SELECT file_id, name, quality FROM pd_files
    WHERE imdb_id='tt0388629' AND episode IS NOT NULL AND episode <= 1 AND (episode_end IS NULL OR episode_end >= 1)`).then((r) => r.rows);
  console.log(`\nvendor rows covering abs 1 (S1E1): ${rows1.length}`);
  for (const r of rows1.slice(0, 8)) {
    const se = parse.parseSeasonEpisodeFromName(String(r.name || ''));
    const keep = !(se.season != null && Number(se.season) !== 1)
      && !(se.episode != null && (1 < se.episode || 1 > (se.episodeEnd != null ? se.episodeEnd : se.episode)));
    console.log(`  ${keep ? 'KEEP' : 'DROP'}  se=${JSON.stringify(se)}  name=${String(r.name).slice(0, 70)}`);
  }
  try { db.close(); } catch {}
  try { fs.unlinkSync(tmp); } catch {}
})();
