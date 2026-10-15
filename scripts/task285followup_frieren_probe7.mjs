import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const get = async (u) => gotScraping({ url: u, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 } });

// dub slug candidates + the megaavid row extraction on the S1E1 page
const cands = [
  'https://gogoanime.by/sousou-no-frieren-english-dubbed/',
  'https://gogoanime.by/series/sousou-no-frieren-english-dubbed/',
  'https://gogoanime.by/series/frieren-beyond-journeys-end-dub/',
];
for (const u of cands) {
  const r = await get(u).catch(e => ({ statusCode: 0, body: '' }));
  console.log(`${u.slice(21,60)}: HTTP ${r.statusCode} len=${(r.body||'').length}`);
  await new Promise(r2 => setTimeout(r2, 2000));
}
// What does the 142277b S1E1 page actually contain around megavid?
const r = await get('https://gogoanime.by/sousou-no-frieren-online-episode-1-english-subbed/');
if (r.statusCode === 200) {
  const idx = r.body.indexOf('megavid');
  console.log('--- context around megavid ---');
  console.log(r.body.slice(Math.max(0, idx - 300), idx + 400).replace(/\s+/g, ' ').slice(0, 700));
  const listed = [...r.body.matchAll(/<a[^>]*href="https:\/\/gogoanime\.by\/([^"]*episode-\d+[^"]*)"/g)].map(m => m[1]).slice(0, 10);
  console.log('episode links on page:', JSON.stringify(listed));
}
