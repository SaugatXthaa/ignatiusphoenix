// Round 4: JJK wrong-ship forensics
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const probe = async (url, label) => {
  try {
    const r = await gotScraping({ url, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 }, followRedirect: true });
    const home = r.url.replace(/\/$/, '') === 'https://gogoanime.by';
    const rows = [...r.body.matchAll(/player-type-link[^>]*data-src="([^"]+)"/g)].length;
    console.log(`[${label}] ${r.statusCode} bytes=${r.body.length} home=${home} rows=${rows} final=${r.url.slice(0, 90)}`);
    return r;
  } catch (e) { console.log(`[${label}] FAIL ${e.message?.slice(0, 80)}`); return null; }
};
// A: direct TV episode page (the prefix the module SHOULD have used)
await probe('https://gogoanime.by/jujutsu-kaisen-episode-1-english-subbed/', 'direct-TV-ep1');
// B: the movie page it shipped (for contrast)
await probe('https://gogoanime.by/jujutsu-kaisen-shimetsu-kaiyuu-zenpen-episode-1-english-subbed/', 'movie-ep1');
// C: what does the franchise series page list?
const s = await probe('https://gogoanime.by/series/jujutsu-kaisen/', 'series/jujutsu-kaisen');
if (s) {
  const eps = [...new Set([...s.body.matchAll(/href="https:\/\/gogoanime\.by\/([a-z0-9-]+-episode-\d+-english-(?:sub|dub)bed)\/"/gi)].map(m => m[1]))];
  console.log('  own ep links on series page:', eps.length);
  eps.slice(0, 10).forEach(x => console.log('   ', x));
  const titles = [...new Set([...s.body.matchAll(/player-type-link[^>]*>([^<]+)</g)].map(m => m[1].trim()))];
  console.log('  row labels sample:', titles.slice(0, 6));
}
