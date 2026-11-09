// Task 504 — decisive vectors for the refinement fix:
// 1. what parseSeasonEpisodeFromName returns for the REAL vendor names
//    covering abs 1091 (S22E3)
// 2. does the name's first [One Pace][NNN] bracket number correlate with the
//    store binding (episode..episode_end) across ALL One Pace rows?
const { createClient } = require('@libsql/client');
const fs = require('fs');
const zlib = require('zlib');
const os = require('os');
const path = require('path');
const parse = require('../src/utils/antarcticaParse.cjs');

const tmp = path.join(os.tmpdir(), `vec-${process.pid}.db`);
fs.writeFileSync(tmp, zlib.gunzipSync(fs.readFileSync('src/vendor/antarctica/pd-index.db.gz')));
const db = createClient({ url: `file:${tmp}` });
const BRACKET = /\[\s*(\d{1,4})\s*(?:,\s*(\d{1,4})\s*)?\]/;

(async () => {
  // TRUE covering set for abs 1091
  const rows = await db.execute(`SELECT file_id, name, quality, episode, episode_end FROM pd_files
    WHERE imdb_id='tt0388629' AND episode IS NOT NULL AND episode <= 1091 AND COALESCE(episode_end, episode) >= 1091`).then((r) => r.rows);
  console.log(`TRUE covering set for abs 1091 (S22E3): ${rows.length} rows`);
  for (const r of rows.slice(0, 6)) {
    const se = parse.parseSeasonEpisodeFromName(String(r.name || ''));
    const m = BRACKET.exec(String(r.name || ''));
    console.log(`  store=[${r.episode}..${r.episode_end}] parse=${JSON.stringify(se)} bracket=${m ? m.slice(1).join('|') : 'none'} | ${String(r.name).slice(0, 70)}`);
  }
  // bracket↔binding correlation across ALL bound One Pace rows
  const all = await db.execute(`SELECT name, episode, episode_end FROM pd_files
    WHERE imdb_id='tt0388629' AND episode IS NOT NULL`).then((r) => r.rows);
  let bracketEq = 0, bracketInRange = 0, noBracket = 0, bracketOff = 0, total = 0;
  for (const r of all) {
    total++;
    const m = BRACKET.exec(String(r.name || ''));
    if (!m) { noBracket++; continue; }
    const b1 = Number(m[1]);
    const b2 = m[2] != null ? Number(m[2]) : null;
    const lo = Math.min(b1, b2 != null ? b2 : b1);
    const hi = Math.max(b1, b2 != null ? b2 : b1);
    const epLo = Number(r.episode);
    const epHi = r.episode_end != null ? Number(r.episode_end) : epLo;
    if (b1 === epLo && (b2 == null || b2 === epHi)) bracketEq++;
    else if (lo <= epLo && epHi <= hi) bracketInRange++;
    else bracketOff++;
  }
  console.log(`\nbracket↔binding over ${total} bound One Pace rows: exact=${bracketEq} contains=${bracketInRange} offset=${bracketOff} noBracket=${noBracket}`);
  try { db.close(); } catch {}
  try { fs.unlinkSync(tmp); } catch {}
})();
