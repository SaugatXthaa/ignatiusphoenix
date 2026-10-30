import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const step = async (name, fn) => { try { const r = await fn(); console.log(name, '→', r); } catch (e) { console.log(name, 'ERR', String(e.message||e).slice(0,120)); } };

// 1) search frieren
const sr = await gotScraping({ url: 'https://gogoanime.by/?s=frieren', headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 } });
const slugs = [...sr.body.matchAll(/href="https:\/\/gogoanime\.by\/series\/([^"\/]+)\/?"/g)].map(m=>m[1]);
console.log('search hits:', [...new Set(slugs)].filter(s=>/frieren|sousou/i.test(s)).join(', ') || '(none frieren)');

// 2) probe each frieren-ish slug: home? episode-1 page?
for (const slug of [...new Set(slugs)].filter(s=>/frieren|sousou/i.test(s)).slice(0,8)) {
  const r = await gotScraping({ url: `https://gogoanime.by/series/${slug}/`, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 }, followRedirect: false });
  const ep1 = await gotScraping({ url: `https://gogoanime.by/${slug}-episode-1/`, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 }, followRedirect: false });
  const status = r.statusCode, est = ep1.statusCode;
  const loc1 = ep1.headers.location || '';
  const eps = [...r.body.matchAll(/-(\d+)-english-subbed/g)].map(m=>+m[1]);
  console.log(`${slug}: series=${status} ep1=${est}${loc1?` → ${loc1.slice(0,60)}`:''} eps=[${eps.length?`${Math.min(...eps)}-${Math.max(...eps)} n=${eps.length}`:''}]`);
}
