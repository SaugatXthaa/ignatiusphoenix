#!/usr/bin/env node
// Task 526 — Antarctica live-dir 4K probe: run the REAL liveDirSearch for a
// title and print what each dir returned, what matched, and the quality
// spread — to locate where 4K rows are lost (if upstream carries them).
// Read-only diagnostic.

const TITLE = process.argv[2] || 'Moana';
const YEAR = process.argv[3] || '2026';

const lib = await import('../src/utils/antarcticaLibrary.cjs');
const mod = lib.default || lib;

const dirs = mod.liveSearchDirs();
console.log('live search dirs:', dirs.length, dirs);
if (!dirs.length) { console.log('NO DIRS CONFIGURED — nothing to probe'); process.exit(0); }

for (const dirId of dirs) {
  const hits = await mod.searchPixeldrainDir(dirId, TITLE, 1000);
  console.log(`\n=== dir ${dirId}: raw hits=${Array.isArray(hits) ? hits.length : 'null'}`);
  if (!Array.isArray(hits)) continue;
  for (const h of hits.slice(0, 40)) {
    const name = typeof h === 'string' ? h.split('/').filter(Boolean).pop() : (h.name || h.path);
    const size = h && typeof h === 'object' ? h.file_size : null;
    const is4k = /2160p|4k|\buhd\b/i.test(String(name));
    console.log(`  ${is4k ? '***4K*** ' : '        '}${String(name).slice(0, 110)}${size ? `  [${(size / 1e9).toFixed(2)}GB]` : ''}`);
  }
}

const recs = await mod.liveDirSearch({ title: TITLE, year: Number(YEAR) || null, type: 'movie', season: null, episode: null });
console.log(`\n=== liveDirSearch final records: ${recs.length}`);
for (const r of recs) {
  console.log(`  q=${r.quality}  size=${r.size ? (r.size / 1e9).toFixed(2) + 'GB' : '?'}  ${String(r.name).slice(0, 100)}`);
}
