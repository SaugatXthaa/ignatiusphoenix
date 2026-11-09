// Live playability probes of sample rows from each importable class.
const { createClient } = require('@libsql/client');
const fs = require('fs');
const zlib = require('zlib');
const os = require('os');
const path = require('path');

async function probe(label, url) {
  try {
    const res = await fetch(url, { method: 'GET', headers: { Range: 'bytes=0-1023', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36' }, signal: AbortSignal.timeout(15000) });
    const ct = res.headers.get('content-type');
    const cr = res.headers.get('content-range');
    const ar = res.headers.get('accept-ranges');
    const buf = Buffer.from(await res.arrayBuffer());
    const magic = buf.slice(0, 12).toString('hex');
    console.log(`${label}: HTTP ${res.status} CT=${ct} CR=${cr ? cr.slice(0, 40) : null} AR=${ar} bytes=${buf.length} magic=${magic}`);
    return res.status;
  } catch (e) { console.log(`${label}: FAILED ${String(e?.message || e).slice(0, 80)}`); return 0; }
}

(async () => {
  // 1. bare pixeldrain id — build our serving url exactly like the index does
  const gzPath = process.argv[2] || '/home/z/my-project/upload/antarctica-pd-index.db.gz';
  const tmp = path.join(os.tmpdir(), `pdseed-probe-${process.pid}.db`);
  fs.writeFileSync(tmp, zlib.gunzipSync(fs.readFileSync(gzPath)));
  const db = createClient({ url: `file:${tmp}` });
  try {
    const bare = await db.execute(`SELECT file_id, imdb_id, name FROM pd_files WHERE file_id NOT LIKE 'rs:%' AND imdb_id IS NOT NULL LIMIT 1`);
    const b = bare.rows[0];
    console.log('bare row:', b.file_id, b.imdb_id, String(b.name).slice(0, 70));
    await probe('bare-pd (pixeldrain.dev api/file)', `https://pixeldrain.dev/api/file/${b.file_id}`);

    const r2 = await db.execute(`SELECT file_id, imdb_id, url, name FROM pd_files WHERE file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=0 AND url LIKE '%r2.dev%' AND imdb_id IS NOT NULL AND imdb_id != '' LIMIT 2`);
    for (const r of r2.rows) {
      console.log('r2 row:', r.imdb_id, String(r.name).slice(0, 60));
      await probe('r2-direct (pub r2.dev)', String(r.url));
    }
    const wk = await db.execute(`SELECT url, name, imdb_id FROM pd_files WHERE file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=0 AND url LIKE '%workers.dev%' LIMIT 2`);
    for (const r of wk.rows) {
      console.log('workers row:', r.imdb_id, String(r.name).slice(0, 60));
      await probe('workers-direct', String(r.url));
    }
    // a fresh upstream row whose source says scraper (the Dark Knight 4KHDHub one)
    const scr = await db.execute(`SELECT file_id, imdb_id, url, name, needs_resolution FROM pd_files WHERE source='scraper:4KHDHub' LIMIT 1`);
    const s = scr.rows[0];
    console.log('scraper row: needs_resolution=', s.needs_resolution, String(s.name).slice(0, 60));
  } finally {
    try { db.close(); } catch {}
    try { fs.unlinkSync(tmp); } catch {}
  }
})();
