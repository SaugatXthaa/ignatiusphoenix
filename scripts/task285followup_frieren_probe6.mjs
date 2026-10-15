import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const get = async (u) => gotScraping({ url: u, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 } });
for (const [tag, u] of [
  ['S1E1', 'https://gogoanime.by/sousou-no-frieren-online-episode-1-english-subbed/'],
  ['S1E28', 'https://gogoanime.by/sousou-no-frieren-online-episode-28-english-subbed/'],
]) {
  const r = await get(u);
  if (r.statusCode !== 200) { console.log(`${tag}: HTTP ${r.statusCode}`); continue; }
  const iframes = [...r.body.matchAll(/<iframe[^>]*src="([^"]+)"/g)].map(m => m[1]);
  const rows = [...r.body.matchAll(/(megaplay|megaavid|megavid|vidmoly|mp4upload|dood)/gi)].map(m => m[1]);
  console.log(`${tag}: HTTP 200 len=${r.body.length} iframes=${JSON.stringify(iframes.slice(0,4))} providerHits=${[...new Set(rows)].join(',')}`);
  await new Promise(r2 => setTimeout(r2, 2500));
}
