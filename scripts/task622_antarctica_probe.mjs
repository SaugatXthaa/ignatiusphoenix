// Task 622 — LANE 1 antarctica root-cause probe (research-only, no src changes).
//
// Replicates the exact upstream chain src/source/Antarctica.js rides for a
// NON-One-Pace movie (Oppenheimer 2023) and probes every upstream it touches:
//   lane 2  self-grown index (Turso antarctica_pd_files — prod-side, evidenced
//           here via the VENDOR SEED db contents + live pixeldrain file state)
//   lane 2b live dir search  GET pixeldrain.com/api/filesystem/{id}?search=
//           (fires only when dirs are armed — measured here)
//   lane 3/4/5 remote JSON indexes / R2 / env lists (env-armed — measured here)
//   lane 1  One Pace seed (n/a for a movie — skipped by code)
//   default library list 5nba5B6M (the only always-on upstream)
//
// Sequential, polite, 12s timeouts, ~2s gaps.
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
const require_ = createRequire(import.meta.url);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function get(url, { ua = UA, timeoutMs = 12000, follow = false, headers = {} } = {}) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': ua, Accept: 'application/json, text/plain, */*', ...headers },
      redirect: follow ? 'follow' : 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text().catch(() => '');
    return { status: res.status, location: res.headers.get('location'), text: text.slice(0, 600), full: text };
  } catch (e) {
    return { status: 0, error: String(e?.message || e).slice(0, 160) };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
console.log('════ ANTARCTICA LANE PROBE (Task 622) ════\n');

// STEP 0 — in-process: what does the lane ACTUALLY search? (liveSearchDirs gate)
console.log('── STEP 0: in-process lane gates (no env armed) ──');
process.env.USERSTORE_DISABLE = '1';
const antarcticaLibrary = require_('../src/utils/antarcticaLibrary.cjs');
const antarcticaIndex = require_('../src/utils/antarcticaIndex.cjs');
console.log('env ANARCTICA keys armed:', Object.keys(process.env).filter(k => /ANTARCTICA/.test(k)));
console.log('liveSearchDirs()      =', JSON.stringify(antarcticaLibrary.liveSearchDirs()));
console.log('liveMinLocal()        =', antarcticaLibrary.liveMinLocal());
console.log('DEFAULT_LIBRARY_LISTS =', JSON.stringify(antarcticaLibrary.DEFAULT_LIBRARY_LISTS));
const liveRecs = await antarcticaLibrary.liveDirSearch({ title: 'Oppenheimer', year: 2023, type: 'movie' });
console.log('liveDirSearch(Oppenheimer) →', liveRecs.length, 'records (silent [] — no dirs armed, gate line 626)');
console.log('index listDirSources()  =', JSON.stringify(await antarcticaIndex.listDirSources(12)));
await sleep(2000);

// STEP 1 — pixeldrain API liveness + default library list (the always-on upstream)
console.log('\n── STEP 1: pixeldrain.com/api liveness ──');
const LIST = '5nba5B6M'; // DEFAULT_LIBRARY_LISTS[0] — "HOTD season 3" 4K pack
const hosts = ['https://pixeldrain.com', 'https://pixeldrain.dev', 'https://cdn.pixeldrain.eu.cc'];
let listFiles = [];
for (const h of hosts) {
  const r = await get(`${h}/api/list/${LIST}`, { follow: false });
  console.log(`GET ${h}/api/list/${LIST} → ${r.status}${r.location ? ` Location: ${r.location}` : ''}${r.error ? ` ERR: ${r.error}` : ''}`);
  if (r.status === 200) {
    try {
      const j = JSON.parse(r.full);
      listFiles = Array.isArray(j.files) ? j.files : [];
      console.log(`   OK json: title="${j.title}" files=${listFiles.length} sample: ${(listFiles[0]?.name || '').slice(0, 70)}`);
    } catch { console.log('   200 but NOT json:', r.text.slice(0, 120)); }
  }
  await sleep(2000);
}

// STEP 2 — file info + stream host for the first list file (download-page step)
console.log('\n── STEP 2: pixeldrain file step (info + stream host) ──');
if (listFiles.length) {
  const fid = listFiles[0].id;
  const info = await get(`https://pixeldrain.com/api/file/${fid}/info`);
  console.log(`GET /api/file/${fid}/info → ${info.status} ${(info.text || '').slice(0, 140)}`);
  await sleep(2000);
  const head = await get(`https://pixeldrain.dev/api/file/${fid}`, { timeoutMs: 15000, headers: { Range: 'bytes=0-0', Accept: '*/*' } });
  console.log(`GET (Range 0-0) https://pixeldrain.dev/api/file/${fid} → ${head.status} ${(head.text || '').slice(0, 80)}`);
  await sleep(2000);
  const head2 = await get(`https://pixeldrain.com/api/file/${fid}`, { timeoutMs: 15000, headers: { Range: 'bytes=0-0', Accept: '*/*' } });
  console.log(`GET (Range 0-0) https://pixeldrain.com/api/file/${fid} → ${head2.status}`);
} else {
  console.log('no list files — skipping file step');
}

// STEP 3 — filesystem search contract (lane 2b's upstream), dummy id + real id?
console.log('\n── STEP 3: pixeldrain filesystem ?search= contract (lane 2b upstream) ──');
const dummy = await get('https://pixeldrain.com/api/filesystem/deadBeef00?search=oppenheimer');
console.log(`GET /api/filesystem/deadBeef00?search=oppenheimer → ${dummy.status} ${dummy.text.slice(0, 160)}`);
await sleep(2000);
// The lane 2b dir-set law: env dirs + index-mined lib-dir:/live-dir: sources.
// Both measured empty in STEP 0 → the lane never sends a single request.

// STEP 4 — the VENDOR SEED db (Task 504): does the index even hold Oppenheimer?
console.log('\n── STEP 4: vendor pd-index.db — Oppenheimer / recent-4K rows ──');
const gzPath = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src', 'vendor', 'antarctica', 'pd-index.db.gz');
const tmp = path.join(os.tmpdir(), `task622-seed-${process.pid}.db`);
fs.writeFileSync(tmp, zlib.gunzipSync(fs.readFileSync(gzPath)));
const { createClient } = require_('@libsql/client');
const db = createClient({ url: `file:${tmp}` });
const q = async (sql, args = []) => (await db.execute({ sql, args })).rows;

const total = await q('SELECT COUNT(*) n FROM pd_files');
console.log('vendor pd_files rows total:', total[0].n);
const classA = await q("SELECT COUNT(*) n FROM pd_files WHERE file_id NOT LIKE 'rs:%' AND imdb_id IS NOT NULL AND imdb_id != '' AND type IN ('movie','series')");
const rs1 = await q("SELECT COUNT(*) n FROM pd_files WHERE file_id LIKE 'rs:%' AND COALESCE(needs_resolution,0)=1");
console.log(`direct file-id rows (class A candidates): ${classA[0].n} | rs: resolver rows (needs_res=1): ${rs1[0].n} (never imported)`);

// Oppenheimer 2023 = tt15398776 (TMDB 872585)
const opp = await q("SELECT file_id, url, imdb_id, type, season, episode, title, name, size, quality, needs_resolution FROM pd_files WHERE imdb_id LIKE '%15398776%' LIMIT 12");
console.log(`\nOppenheimer (tt15398776) rows: ${opp.length}`);
for (const r of opp) console.log('  ', JSON.stringify(r).slice(0, 220));

// recent 4K title — House of the Dragon tt11198330 (the built-in default list binding)
const hotd = await q("SELECT file_id, url, imdb_id, type, season, episode, name, quality, size, needs_resolution FROM pd_files WHERE imdb_id LIKE '%11198330%' LIMIT 12");
console.log(`\nHOTD (tt11198330) rows: ${hotd.length}`);
for (const r of hotd) console.log('  ', JSON.stringify(r).slice(0, 220));

// what recent-4K MOVIES the seed carries as DIRECT file ids (the probe-worthy class)
const direct4k = await q("SELECT imdb_id, title, name, quality, size FROM pd_files WHERE file_id NOT LIKE 'rs:%' AND type='movie' AND (quality LIKE '%2160%' OR name LIKE '%2160%' OR name LIKE '%4K%' OR name LIKE '%4k%') AND imdb_id IS NOT NULL AND imdb_id != '' LIMIT 15");
console.log(`\nseed DIRECT 2160p/4K movie rows (sample ${direct4k.length}):`);
for (const r of direct4k) console.log('  ', JSON.stringify(r).slice(0, 200));

// Oppenheimer under ANY imdb binding?
const oppAny = await q("SELECT COUNT(*) n FROM pd_files WHERE (title LIKE '%ppenheimer%' OR name LIKE '%ppenheimer%')");
console.log('\nrows whose title/name mention Oppenheimer (any class):', oppAny[0].n);
const oppAnyRows = await q("SELECT file_id, url, imdb_id, needs_resolution, name FROM pd_files WHERE (title LIKE '%ppenheimer%' OR name LIKE '%ppenheimer%') LIMIT 6");
for (const r of oppAnyRows) console.log('  ', JSON.stringify(r).slice(0, 220));
try { db.close(); } catch { }
try { fs.unlinkSync(tmp); } catch { }

// STEP 5 — live state of the seed's direct Oppenheimer files (if any)
console.log('\n── STEP 5: live pixeldrain state of any Oppenheimer direct ids ──');
const oppDirect = opp.filter(r => !String(r.file_id || '').startsWith('rs:')).slice(0, 3);
if (!oppDirect.length) {
  console.log('NO direct pixeldrain ids for Oppenheimer in the seed — the index lane has NOTHING to serve for this title (rs: resolver rows are deliberately not imported: Task-491/492 verdict).');
} else {
  for (const r of oppDirect) {
    const info = await get(`https://pixeldrain.com/api/file/${r.file_id}/info`);
    console.log(`GET /api/file/${r.file_id}/info → ${info.status} ${info.text.slice(0, 100)}`);
    await sleep(2000);
  }
}

console.log('\n════ done ════');
process.exit(0);
