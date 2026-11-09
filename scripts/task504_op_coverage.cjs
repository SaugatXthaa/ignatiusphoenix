// Task 504 — One Pace absolute-episode pack coverage (test-vector selection):
// which absolute episodes the 1,370 translatable rows cover (as pack ranges).
const { createClient } = require('@libsql/client');
const fs = require('fs');
const zlib = require('zlib');
const os = require('os');
const path = require('path');

const tmp = path.join(os.tmpdir(), `opcov-${process.pid}.db`);
fs.writeFileSync(tmp, zlib.gunzipSync(fs.readFileSync('/home/z/my-project/upload/antarctica-pd-index.db.gz')));
const db = createClient({ url: `file:${tmp}` });

(async () => {
  const rows = await db.execute(`SELECT episode, episode_end, COUNT(*) n FROM pd_files
    WHERE imdb_id='tt0388629' AND type IN ('series','movie') AND episode IS NOT NULL
    GROUP BY episode, episode_end`).then((r) => r.rows);
  let minS = null, maxE = null, covered = 0;
  const ranges = [];
  for (const r of rows) {
    const s = Number(r.episode);
    const e = r.episode_end != null ? Number(r.episode_end) : s;
    ranges.push([s, e, r.n]);
    if (minS == null || s < minS) minS = s;
    if (maxE == null || e > maxE) maxE = e;
    covered += r.n;
  }
  const covers = (abs) => ranges.some(([s, e]) => s <= abs && abs <= e);
  console.log(`translatable pack rows: ${covered}, abs span: ${minS}..${maxE}`);
  for (const probe of [1, 2, 61, 62, 77, 78, 100, 500, 1091, 1088, 1155]) {
    console.log(`  abs ${probe}: ${covers(probe) ? 'COVERED' : 'not covered'}`);
  }
  // sample pack row shapes
  const sample = await db.execute(`SELECT episode, episode_end, name, quality, languages, size FROM pd_files
    WHERE imdb_id='tt0388629' AND episode IS NOT NULL ORDER BY episode LIMIT 5`).then((r) => r.rows);
  for (const s of sample) console.log('  pack:', s.episode, '-', s.episode_end, '|', String(s.name || '').slice(0, 60), '| q:', s.quality, '| lang:', s.languages, '| size:', s.size);
  try { db.close(); } catch {}
  try { fs.unlinkSync(tmp); } catch {}
})();
