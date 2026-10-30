import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url) => {
  const r = await gotScraping({ url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, headers: { 'User-Agent': UA }, throwHttpErrors: false, timeout: { request: 25000 } });
  return String(r.body || '');
};
// latest episode archive pages
const arch = await g('https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1');
// count rows: labelled h4 + redirect vs direct links
const rows = [...arch.matchAll(/<h4[^>]*>([^<]+)<\/h4>/g)].map(m => m[1].trim());
const redirects = (arch.match(/\/redirect\//g) || []).length;
const direct = [...arch.matchAll(/href="(https?:\/\/(?!archive\.toonworld|toonworld|exe\.io)[^"]*(?:hubcloud|hubdrive|gdflix|driveseed|filepress|workers\.dev|gofile|buzz)[^"]*)"/gi)].map(m => m[1]);
console.log('rows:', rows.join(', '));
console.log('redirect links:', redirects, '| direct links:', [...new Set(direct)].slice(0, 5));
// a second, older episode + a movie post for comparison
const eps = [...arch.matchAll(/href="(https:\/\/archive\.toonworld4all\.me\/episode\/[a-z0-9-]+)"/g)].map(m => m[1]);
console.log('other episodes found:', eps.length, eps.slice(0, 3));
for (const e of eps.slice(1, 3)) {
  const b = await g(e);
  const red = (b.match(/\/redirect\//g) || []).length;
  const d2 = [...b.matchAll(/href="(https?:\/\/(?!archive|toonworld|exe)[^"]*(?:hubcloud|gdflix|driveseed|gofile)[^"]*)"/gi)].map(m => m[1]);
  console.log(`${e.split('/').pop()}: redirects=${red} direct=${[...new Set(d2)].length}`);
}
