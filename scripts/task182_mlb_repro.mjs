// Task 182 (rebased) — local reproduction of the movielinkbd pipeline (search → page → blob → jobs)
import { createRequire } from 'node:module';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');
const mlbd = require('/home/z/my-project/phoenix-analysis/src/nuvio/movielinkbd.cjs');

const TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';

async function main() {
  // 1. TMDB info (same as the source)
  const info = await fetch('https://api.themoviedb.org/3/movie/27205?api_key=' + TMDB_API_KEY).then(r => r.json());
  const title = info.title, year = String(info.release_date || '').split('-')[0];
  console.log('TMDB:', title, year);

  // 2. Search via the shipping code
  const posts = await mlbd.searchContent(title, null, null);
  console.log('search results:', posts.length, posts.map(p => p.section + ':' + p.title.slice(0, 50)));

  // 3. Fetch the top post page directly and inspect
  const top = posts[0];
  if (!top) return;
  const res = await fetch(top.path, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' } });
  const html = await res.text();
  console.log('page status:', res.status, 'bytes:', html.length, 'url:', res.url);
  console.log('has mlbdInlinePlayerData:', html.includes('mlbdInlinePlayerData'));
  const parsed = mlbd.parseContentPage(html);
  if (parsed) {
    console.log('parsed title:', parsed.title, 'episodes:', parsed.episodes.length);
    for (const ep of parsed.episodes) {
      console.log('  ep', ep.number, ep.label, 'sources:', ep.sources.length);
      for (const s of ep.sources) console.log('    -', s.name.slice(0, 90), '|', s.url.slice(0, 60));
    }
  } else {
    console.log('PARSE FAILED — dumping first 500 chars of body area:');
    const i = html.indexOf('mlbdInlinePlayerData');
    console.log(html.slice(Math.max(0, i - 200), i + 600));
  }

  // 4. Full getStreams end-to-end
  const streams = await mlbd.getStreams('27205', 'movie', null, null, null);
  console.log('\ngetStreams final count:', streams.length);
  for (const s of streams) console.log('  card:', s.name, '|', s.url.slice(0, 70));
}
main().catch(e => { console.error('FATAL', e); process.exit(1); });
