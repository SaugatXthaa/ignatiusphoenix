// Task 504 dig — the 290 unaccounted res0 rs: rows + the One Pace episode-less split.
const { createClient } = require('@libsql/client');
const fs = require('fs');
const zlib = require('zlib');
const os = require('os');
const path = require('path');

const tmp = path.join(os.tmpdir(), `dig-${process.pid}.db`);
fs.writeFileSync(tmp, zlib.gunzipSync(fs.readFileSync('/home/z/my-project/upload/antarctica-pd-index.db.gz')));
const db = createClient({ url: `file:${tmp}` });

(async () => {
  const hosts = await db.execute(`SELECT
      CASE
        WHEN url LIKE '%r2.dev/%' THEN 'r2.dev'
        WHEN url LIKE '%workers.dev%' THEN 'workers.dev'
        ELSE 'other'
      END host, COUNT(*) n
    FROM pd_files WHERE file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=0 GROUP BY 1`).then((r) => r.rows);
  console.log('res0 host split:', JSON.stringify(hosts));

  const other = await db.execute(`SELECT url, imdb_id, name, source FROM pd_files
    WHERE file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=0
      AND url NOT LIKE '%r2.dev/%' AND url NOT LIKE '%workers.dev%' LIMIT 6`).then((r) => r.rows);
  for (const o of other) console.log('  other:', String(o.url).slice(0, 80), '| imdb:', o.imdb_id, '| src:', o.source, '|', String(o.name || '').slice(0, 40));

  const wkAll = await db.execute(`SELECT COUNT(*) n FROM pd_files WHERE file_id LIKE 'rs:%' AND url LIKE '%workers.dev%'`).then((r) => r.rows[0]);
  console.log('workers.dev ALL rows (any needs_resolution):', wkAll.n);

  const op = await db.execute(`SELECT
      SUM(CASE WHEN episode IS NULL THEN 1 ELSE 0 END) epLess,
      SUM(CASE WHEN episode IS NOT NULL THEN 1 ELSE 0 END) epBound
    FROM pd_files WHERE imdb_id='tt0388629' AND type IN ('series','movie')`).then((r) => r.rows[0]);
  console.log('One Pace tt0388629 rows: episode-less=', op.epLess, 'episode-bound=', op.epBound);

  // distinct urls among Class B (ingestRows dedupe check)
  const dup = await db.execute(`SELECT COUNT(*) n, COUNT(DISTINCT url) du FROM pd_files
    WHERE file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=0 AND url LIKE '%.r2.dev/%'
      AND imdb_id IS NOT NULL AND imdb_id != '' AND type IN ('movie','series')`).then((r) => r.rows[0]);
  console.log('Class B rows=', dup.n, 'distinct urls=', dup.du);

  // what 'other' hosts exist among res0 at all
  const othersAll = await db.execute(`SELECT url FROM pd_files
    WHERE file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=0
      AND url NOT LIKE '%r2.dev/%' AND url NOT LIKE '%workers.dev%'`).then((r) => r.rows);
  const hostCount = new Map();
  for (const r of othersAll) {
    try { const h = new URL(r.url).host; hostCount.set(h, (hostCount.get(h) || 0) + 1); }
    catch { hostCount.set('(bad-url)', (hostCount.get('(bad-url)') || 0) + 1); }
  }
  console.log('other-host rows total:', othersAll.length, 'hosts:', JSON.stringify([...hostCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)));

  try { db.close(); } catch {}
  try { fs.unlinkSync(tmp); } catch {}
})();
