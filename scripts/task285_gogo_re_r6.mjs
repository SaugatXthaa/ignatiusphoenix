import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const probe = async (url, label) => {
  try {
    const r = await gotScraping({ url, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 }, followRedirect: true });
    const home = r.url.replace(/\/$/, '') === 'https://gogoanime.by';
    const rows = [...r.body.matchAll(/player-type-link[^>]*data-src=/g)].length;
    console.log(`[${label}] ${r.statusCode} home=${home} rows=${rows} final=${r.url.slice(0, 90)}`);
    return r;
  } catch (e) { console.log(`[${label}] FAIL ${e.message?.slice(0, 70)}`); }
};
await probe('https://gogoanime.by/sousou-no-frieren-episode-1-english-subbed/', 'S1-ep1 (sousou-no-frieren prefix)');
await probe('https://gogoanime.by/series/sousou-no-frieren-online/', 'S1 series page');
