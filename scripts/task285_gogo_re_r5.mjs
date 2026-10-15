// Round 5: find the real JJK TV series slug + confirm Frieren-class handling
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const search = async (q) => {
  const r = await gotScraping({ url: `https://gogoanime.by/?s=${encodeURIComponent(q)}`, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 } });
  const arts = [...r.body.matchAll(/<article[\s\S]*?<\/article>/g)].map(a => {
    const link = a[0].match(/href="([^"]+)"/)?.[1] || '';
    const title = a[0].match(/title="([^"]+)"/)?.[1] || a[0].match(/alt="([^"]+)"/)?.[1] || '';
    return { link, title };
  });
  console.log(`[?s=${q}] -> ${arts.length} article(s)`);
  arts.slice(0, 8).forEach(a => console.log('   ', a.title.slice(0, 55), '->', a.link.slice(24, 100)));
  return arts;
};
await search('jujutsu');
await search('jujutsu kaisen');
// Also probe a couple of candidate TV slugs directly
const probe = async (slug) => {
  try {
    const r = await gotScraping({ url: `https://gogoanime.by/series/${slug}/`, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 }, followRedirect: true });
    const home = r.url.replace(/\/$/, '') === 'https://gogoanime.by';
    const ownEps = [...new Set([...r.body.matchAll(/href="https:\/\/gogoanime\.by\/([a-z0-9-]+-episode-1-english-subbed)\//g)].map(m => m[1]))];
    console.log(`[series/${slug}] ${r.statusCode} home=${home} ownEp1Links=${ownEps.length} final=${r.url.slice(24, 95)}`);
  } catch (e) { console.log(`[series/${slug}] FAIL ${e.message?.slice(0, 60)}`); }
};
await probe('jujutsu-kaisen-2nd-season');
await probe('jujutsu-kaisen-tv');
