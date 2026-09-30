// Unit test: parsePostPage against saved HTML files
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const fs = await import('fs');
const mod = require_('/home/z/my-project/phoenix-analysis/src/nuvio/movielinkbd.cjs');

const dir = '/home/z/my-project/phoenix-analysis/scripts/test_mlb/';

// 1. Movie page: I Am Number Four (3 boxes: 480P/720P/1080P)
const movieHtml = fs.readFileSync(dir + 'post_iamnumberfour.html', 'utf8');
const movie = mod.parsePostPage(movieHtml);
console.log('=== IAN4 (movie) ===');
console.log('boxes:', movie.movieBoxes.map(b => `${b.quality}|${b.size}`));
console.log('tmdb:', movie.tmdb, 'duration:', movie.duration);
if (movie.movieBoxes.length !== 3) { console.error('FAIL: expected 3 boxes'); process.exit(1); }

// 2. Series page: GoT 2011 (Season 01, Ep packs + single eps 1-10)
const gotHtml = fs.readFileSync(dir + 'got_page.html', 'utf8');
const got = mod.parsePostPage(gotHtml);
console.log('=== GoT 2011 (series) ===');
for (const s of got.seasons) {
  console.log(`season ${s.num} (${s.name}): ${s.rows.length} rows`);
  for (const r of s.rows.slice(0, 4)) {
    console.log(`  [${r.isPack ? 'PACK' : 'ep  '}] ${r.epTitle} lang="${r.lang}" pills=${r.pills.map(p => p.label).join(',')}`);
  }
}
const s1 = got.seasons.find(s => s.num === 1);
const e1 = s1?.rows.find(r => !r.isPack && /Episode\s*0*1\b/i.test(r.epTitle));
if (!e1) { console.error('FAIL: Season 01 Episode 01 not found'); process.exit(1); }
if (e1.pills.length !== 3) { console.error('FAIL: E1 expected 3 pills, got ' + e1.pills.length); process.exit(1); }

// 3. Multi-season page: squid.html (Season 01)
const squidHtml = fs.readFileSync(dir + 'squid.html', 'utf8');
const squid = mod.parsePostPage(squidHtml);
console.log('=== Squid Game S1 ===');
console.log('seasons:', squid.seasons.map(s => `${s.num}:${s.rows.length}rows`).join(' '));
const sq1 = squid.seasons.find(s => s.num === 1);
const sqe1 = sq1?.rows.find(r => !r.isPack && /Episode\s*0*1\b/i.test(r.epTitle));
console.log('E1 pills:', sqe1?.pills.map(p => `${p.label}@${p.url.slice(-12)}`).join(' '));
if (!sqe1 || sqe1.pills.length !== 3) { console.error('FAIL: Squid E1 pills'); process.exit(1); }

// 4. Season search: rankCandidates for GoT
const posts = [
  { id: 1931, title: 'Game of Thrones (2014)', link: 'a' },
  { id: 1930, title: 'Game of Thrones (2013)', link: 'b' },
  { id: 1929, title: 'Game of Thrones (2012)', link: 'c' },
  { id: 1928, title: 'Game of Thrones (2011)', link: 'd' },
  { id: 1201, title: 'A Knight of the Seven Kingdoms (2026)', link: 'e' },
];
const ranked = mod.rankCandidates(posts, { title: 'Game of Thrones', year: '2011' }, true);
console.log('=== ranking (GoT, TV) ===');
console.log(ranked.map(r => `${r.title}:${r.score}`).join(' | '));
if (ranked.length !== 4) { console.error('FAIL: ranking kept knight post'); process.exit(1); }

console.log('\nALL PARSE TESTS PASS');
