// Task 165: dump ALL links on a moviesdrive → hubcloud drive page (URL-class census)
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const g = async (url, opts = {}) => {
  const r = await gotScraping.get(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html,*/*', ...(opts.headers || {}) },
    timeout: { request: 15000 }, throwHttpErrors: false, followRedirect: opts.follow ?? true,
  });
  return { status: r.statusCode, body: r.body || '', url: r.url };
};

// 1. movie page → hubcloud drive links
const SITE = 'https://new3.moviesdrive.christmas';
const search = await g(`${SITE}/search.php?searchword=Inception&sword_list[]=Inception`);
// fall back: typesense-style may differ; scrape any hubcloud drive link
let html = search.body;
let links = [...new Set((html.match(/https:\/\/hubcloud\.[a-z]+\/drive\/[A-Za-z0-9_]+/g) || []))];
if (!links.length) {
  // try the site's search JSON backend
  const js = await g(`${SITE}/search.php?query=Inception`).catch(() => null);
  links = [...new Set(((js?.body || '').match(/https:\/\/hubcloud\.[a-z]+\/drive\/[A-Za-z0-9_]+/g) || []))];
}
console.log(`drive links found: ${links.length}`);
links.slice(0, 3).forEach(l => console.log('  ', l));

// 2. dump the first (or the 4K one — try each until one 200s) drive page's link census
for (const dl of links.slice(0, 2)) {
  const page = await g(dl);
  console.log(`\n=== ${dl} → ${page.status} len=${page.body.length} ===`);
  const hrefs = [...new Set((page.body.match(/https?:\/\/[^"'\s<>]+/g) || []))]
    .filter(u => !/\.(css|js|png|jpg|svg|ico|woff2?)(\?|$)/i.test(u))
    .filter(u => !/hubcloud\.[a-z]+\/(assets|static)|cloudflare|googletagmanager|google-analytics|jquery/.test(u));
  hrefs.forEach(u => console.log('  ', u.slice(0, 130)));
  // buttons text
  const btns = (page.body.match(/<a[^>]+href="[^"]+"[^>]*>[^<]{2,40}<\/a>/g) || []).slice(0, 12);
  btns.forEach(b => console.log('  BTN:', b.replace(/\s+/g, ' ').slice(0, 140)));
}
