// Unit test v2: parseContentPage against saved HTML files
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const fs = await import('fs');
const mod = require_('/home/z/my-project/phoenix-analysis/src/nuvio/movielinkbd.cjs');
const fsMod = await import('fs');
const readFile = p => fs.readFileSync(p, 'utf8');

// 1. Movie page (Kattalan): 4 sources incl 2160p Best Quality
const movieHtml = readFile('/tmp/mlb_movie.html');
const movie = mod.parseContentPage(movieHtml);
console.log('=== Kattalan (movie) ===');
console.log('title:', movie.title, '| contentType:', movie.contentType, '| eps:', movie.episodes.length);
const mvSrcs = movie.episodes[0].sources;
for (const s of mvSrcs) console.log(`  ${mod.nameQuality(s.name).padEnd(6)} best=${s.isBest} audio=[${s.audioLanguages}] subs=${s.subtitles.length} ${s.name.slice(0, 65)}`);
const has2160 = mvSrcs.some(s => mod.nameQuality(s.name) === '2160p');
if (!has2160) { console.error('FAIL: 2160p not detected'); process.exit(1); }
const sizeMap = mod.extractSizeMap(movieHtml);
console.log('sizeMap:', [...sizeMap.entries()]);

// 2. Drama page (Flex x Cop S02): 12 episodes, Korean audio
const dramaHtml = readFile('/tmp/mlb_drama.html');
const drama = mod.parseContentPage(dramaHtml);
console.log('\n=== Flex x Cop (series) ===');
console.log('title:', drama.title, '| eps:', drama.episodes.length);
const e1 = drama.episodes.find(e => e.number === 1 || /0*1\b/.test(e.label || ''));
console.log('E1 sources:', e1.sources.map(s => `${mod.nameQuality(s.name)}|${s.name.match(/S(\d+)E(\d+)/i)?.[0]}`));
const s01e01 = e1.sources.find(s => /S02E01/i.test(s.name));
if (!s01e01) { console.error('FAIL: S02E01 not found'); process.exit(1); }
console.log('titleSeason(post title "Flex x Cop Season 2..."):', mod.titleSeason('Flex x Cop  Season 2 [Ep01-12 Added] - Hindi Not Available (2026)'));

// 3. Anime page (Dr Stone S04): episode labels "1".."6" + "Episode 7"+
const animeHtml = readFile('/tmp/mlb_anime.html');
const anime = mod.parseContentPage(animeHtml);
console.log('\n=== Dr Stone (anime) ===');
console.log('eps:', anime.episodes.length, '| audioLangs set:', [...new Set(anime.episodes.flatMap(e => e.sources.flatMap(s => s.audioLanguages)))]);
const d7 = anime.episodes.find(e => e.number === 7);
console.log('ep7:', d7.sources.map(s => `${mod.nameQuality(s.name)}|${s.name.match(/S(\d+)E(\d+)/i)?.[0]}`));
// verify episode-1 match via filename even though number=null
const d1 = anime.episodes.find(e => e.number == null && /^1$/.test(e.label));
console.log('ep (label "1") sources:', d1.sources.map(s => `${mod.nameQuality(s.name)}|${s.name.match(/S(\d+)E(\d+)/i)?.[0]}`));

// 4. Search parsing (saved search page)
const sqHtml = readFile('/tmp/mlb_sq.html');
const results = [];
const seen = new Set();
const re = /<a[^>]*href="(\/(?:movie|series|anime|drama)\/mKs_[^"#?]+)"[^>]*>([\s\S]*?)<\/a>/g;
let m;
while ((m = re.exec(sqHtml))) {
  if (seen.has(m[1])) continue;
  seen.add(m[1]);
  const text = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (text) results.push({ path: m[1], title: text });
}
console.log('\n=== search "squid game" parsed ===');
for (const r of results.slice(0, 6)) console.log(`  ${r.path.slice(-22).padEnd(24)} ${r.title.slice(0, 60)}`);
const ranked = mod.rankCandidates(results.map(r => ({ ...r, path: 'https://x' + r.path })), { title: 'Squid Game', year: '2021' });
console.log('ranked top:', ranked[0]?.title);

console.log('\nALL PARSE TESTS PASS');
