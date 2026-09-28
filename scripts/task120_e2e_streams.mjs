// E2E through the live local server: anisnatch cards + stellar 4K cards
const BASE = 'http://127.0.0.1:7100';

async function getStreams(path) {
  const t0 = Date.now();
  const res = await fetch(BASE + path, { signal: AbortSignal.timeout(120000) });
  const j = await res.json();
  console.log(`${path} → ${res.status}, ${(j.streams || []).length} streams, ${Date.now() - t0}ms`);
  return j.streams || [];
}

function summarize(streams, filter) {
  const list = filter ? streams.filter(filter) : streams;
  for (const s of list.slice(0, 12)) {
    console.log(`  [${s.name?.slice(0, 70)}]`);
    console.log(`    title: ${(s.description || s.title || '').split('\n')[0].slice(0, 90)}`);
  }
  return list;
}

(async () => {
  console.log('=== 1. AniSnatch: JJK S1E1 (tt12343534:1:1) ===');
  const s1 = await getStreams('/stream/series/tt12343534:1:1.json');
  const ani1 = summarize(s1, s => /anisnatch/i.test(s.name || s.title || ''));
  console.log(`  anisnatch cards: ${ani1.length}, sub=${ani1.filter(s => /SUB/.test(s.name)).length}, dub=${ani1.filter(s => /DUB/.test(s.name)).length}, soft=${ani1.filter(s => /SOFT/.test(s.name)).length}`);
  const withSubs = ani1.filter(s => s.subtitles && s.subtitles.length);
  console.log(`  cards with subtitle files: ${withSubs.length} → ${withSubs[0] ? withSubs[0].subtitles.slice(0, 3).map(x => x.lang || x.id).join(', ') : ''}`);

  console.log('\n=== 2. AniSnatch: Naruto S1E1 (tt0877057:1:1) ===');
  const s2 = await getStreams('/stream/series/tt0877057:1:1.json');
  const ani2 = summarize(s2, s => /anisnatch/i.test(s.name || s.title || ''));
  console.log(`  anisnatch cards: ${ani2.length}`);

  console.log('\n=== 3. Stellar 4K: Inception (tt1375666) ===');
  const s3 = await getStreams('/stream/movie/tt1375666.json');
  const stellar = s3.filter(s => /stellar/i.test(s.name || s.title || ''));
  console.log(`  stellar cards: ${stellar.length}`);
  for (const s of stellar) console.log(`  [${s.name}] quality=${s.quality || ''} 4K=${/4K|2160/i.test(s.name + (s.quality || ''))}`);

  console.log('\n=== 4. AniSnatch anime movie: Your Name (tt5311514) ===');
  const s4 = await getStreams('/stream/movie/tt5311514.json');
  const ani4 = summarize(s4, s => /anisnatch/i.test(s.name || s.title || ''));
  console.log(`  anisnatch cards: ${ani4.length}`);
  process.exit(0);
})().catch(e => { console.error('FATAL:', e.stack.split('\n').slice(0, 5).join('\n')); process.exit(1); });
