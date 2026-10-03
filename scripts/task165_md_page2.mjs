// Task 165: full link census of a hubcloud drive page via scraper's own exports
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const mod = require_('/home/z/my-project/phoenix-analysis/src/nuvio/moviesdrive_v2.cjs');
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const results = await mod.searchMoviesdrive('Inception', 10);
const best = results?.[0];
console.log('post:', best?.title, best?.permalink);
const links = await mod.getDownloadLinks(best.permalink, null, null);
console.log(`download links: ${links.length}`);
links.slice(0, 5).forEach(l => console.log(`  q=${l.quality} file=${(l.fileName || l.text || '').slice(0, 50)} url=${(l.url || '').slice(0, 100)}`));

// pick a hubcloud drive link and dump its page
const hc = links.find(l => /hubcloud/.test(l.url || ''));
if (hc) {
  const r = await gotScraping.get(hc.url, { headers: { 'User-Agent': UA }, timeout: { request: 15000 }, throwHttpErrors: false });
  const html = r.body || '';
  console.log(`\n=== drive page ${r.statusCode} len=${html.length} ===`);
  const hrefs = [...new Set((html.match(/https?:\/\/[^"'\s<>]+/g) || []))]
    .filter(u => !/\.(css|js|png|jpg|svg|ico|woff2?)(\?|$)/i.test(u))
    .filter(u => !/cloudflare|googletagmanager|google-analytics|gstatic|jquery|bootstrap/i.test(u));
  hrefs.forEach(u => console.log('  ', u.slice(0, 140)));
  const ids = [...new Set((html.match(/drive\.google\.com\/[^"'\s<>]+|docs\.google\.com\/[^"'\s<>]+|drive\.usercontent\.google\.com\/[^"'\s<>]+|id=[A-Za-z0-9_-]{20,}/g) || []))];
  console.log('google id refs:', ids.slice(0, 6));
}
