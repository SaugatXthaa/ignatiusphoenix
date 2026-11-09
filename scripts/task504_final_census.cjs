// Final import-filter census — the exact row set the seed will ingest.
const { createClient } = require('@libsql/client');
const fs = require('fs');
const zlib = require('zlib');
const os = require('os');
const path = require('path');

const GZ = process.argv[2] || '/home/z/my-project/upload/antarctica-pd-index.db.gz';
const tmp = path.join(os.tmpdir(), `pdseed-census-${process.pid}.db`);
fs.writeFileSync(tmp, zlib.gunzipSync(fs.readFileSync(GZ)));
const db = createClient({ url: `file:${tmp}` });

const ONE = (sql) => db.execute(sql).then((r) => r.rows[0]);
(async () => {
  const a = await ONE(`SELECT COUNT(*) n, COUNT(DISTINCT imdb_id) titles FROM pd_files
    WHERE file_id NOT LIKE 'rs:%' AND imdb_id IS NOT NULL AND imdb_id != '' AND type IN ('movie','series')`);
  console.log('Class A (bare pd ids, imdb-bound, typed):', JSON.stringify(a));

  const b = await ONE(`SELECT COUNT(*) n, COUNT(DISTINCT imdb_id) titles FROM pd_files
    WHERE file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=0 AND url LIKE '%.r2.dev/%'
      AND imdb_id IS NOT NULL AND imdb_id != '' AND type IN ('movie','series')`);
  console.log('Class B (rs: r2.dev direct, imdb-bound, typed):', JSON.stringify(b));

  const bareType = await db.execute(`SELECT type, COUNT(*) n FROM pd_files WHERE file_id NOT LIKE 'rs:%' GROUP BY type`).then((r) => r.rows);
  console.log('bare ids type split:', JSON.stringify(bareType));

  const r2src = await db.execute(`SELECT COALESCE(NULLIF(source,''),'(null)') s, COUNT(*) n FROM pd_files WHERE file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=0 AND url LIKE '%.r2.dev/%' AND imdb_id IS NOT NULL GROUP BY 1 ORDER BY n DESC LIMIT 6`).then((r) => r.rows);
  console.log('class B source tags:', JSON.stringify(r2src));

  // skipped accounting (one line each)
  const skipped = await ONE(`SELECT
    SUM(CASE WHEN COALESCE(needs_resolution,0) IN (1,2) THEN 1 ELSE 0 END) resolver,
    SUM(CASE WHEN (imdb_id IS NULL OR imdb_id='') THEN 1 ELSE 0 END) unbound,
    SUM(CASE WHEN type IS NULL OR type NOT IN ('movie','series') THEN 1 ELSE 0 END) untyped,
    COUNT(*) total FROM pd_files`);
  console.log('skip accounting:', JSON.stringify(skipped));

  // top titles of class A+B for the verify slate
  const top = await db.execute(`SELECT imdb_id, title, COUNT(*) n, MAX(type) t FROM pd_files
    WHERE ((file_id NOT LIKE 'rs:%') OR (file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=0 AND url LIKE '%.r2.dev/%'))
      AND imdb_id IS NOT NULL AND imdb_id != '' AND type IN ('movie','series')
    GROUP BY imdb_id ORDER BY n DESC LIMIT 14`).then((r) => r.rows);
  console.log('\ntop importable titles (verify slate candidates):');
  for (const r of top) console.log(`  ${r.imdb_id}  ${String(r.title).slice(0, 40).padEnd(40)} rows=${r.n} type=${r.t}`);

  try { db.close(); } catch {}
  try { fs.unlinkSync(tmp); } catch {}
})();
