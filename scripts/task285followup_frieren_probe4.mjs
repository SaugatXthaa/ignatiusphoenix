import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const get = async (u) => gotScraping({ url: u, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 }, followRedirect: false });

for (const [tag, u] of [
  ['S1E1', 'https://gogoanime.by/sousou-no-frieren-online-episode-1-english-subbed/'],
  ['S1E2', 'https://gogoanime.by/sousou-no-frieren-online-episode-2-english-subbed/'],
  ['S2E1', 'https://gogoanime.by/sousou-no-frieren-2nd-season-eng-episode-1-english-subbed/'],
]) {
  const r = await get(u);
  const iframes = (r.body.match(/<iframe[^>]*src="([^"]+)"/g) || []).slice(0, 3);
  console.log(`${tag}: HTTP ${r.statusCode}${r.headers.location ? ' → ' + r.headers.location : ''} len=${r.body.length}`);
  if (r.statusCode === 200) for (const f of iframes) console.log('   ', f.replace(/<iframe[^>]*src="/, '').replace('"', ''));
  await new Promise(r2 => setTimeout(r2, 2500));
}
