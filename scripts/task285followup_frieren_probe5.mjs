import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const get = async (u) => gotScraping({ url: u, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 } });

// wide search terms
const terms = ['frieren', 'sousou', 'journeys-end', 'beyond-journeys'];
const slugs = new Set();
for (const t of terms) {
  const r = await get(`https://gogoanime.by/?s=${t}`).catch(() => null);
  if (!r) continue;
  for (const m of r.body.matchAll(/href="https:\/\/gogoanime\.by\/series\/([^"\/]+)\/?"/g)) slugs.add(m[1]);
  await new Promise(r2 => setTimeout(r2, 2000));
}
const frierenSlugs = [...slugs].filter(s => /frieren|sousou/i.test(s));
console.log('frieren slugs found:', frierenSlugs.join(', '));

// for each: series status + ep1 canonical page status
for (const s of frierenSlugs) {
  const sr = await get(`https://gogoanime.by/series/${s}/`).catch(e => ({ statusCode: 0 }));
  const prefix = s.replace(/-online|-eng$/, '');
  const e1 = await get(`https://gogoanime.by/${s}-episode-1-english-subbed/`).catch(e => ({ statusCode: 0 }));
  const eps = [...(sr.body || '').matchAll(new RegExp(`href="https:\\/\\/gogoanime\\.by\\/${s}-episode-(\\d+)-`, 'g'))].map(m => +m[1]);
  console.log(`${s}: series=${sr.statusCode} ep1=${e1.statusCode}${e1.headers?.location ? '→home' : ''} listedEps=[${eps.join(',')}]`);
  await new Promise(r2 => setTimeout(r2, 2000));
}
