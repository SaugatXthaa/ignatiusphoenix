import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = (url) => gotScraping({ url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, headers: { 'User-Agent': UA }, throwHttpErrors: false, timeout: { request: 20000 } });
// find an episode page from the anime listing
const h = await g('https://www.animenosub.to/');
const hb = String(h.body || '');
const ep = [...hb.matchAll(/href="(https:\/\/animenosub\.to\/[a-z0-9-]+-episode-\d+\/?)"/g)].map(m => m[1])[0];
console.log('episode page:', ep);
if (ep) {
  const e = await g(ep);
  const eb = String(e.body || '');
  console.log('status:', e.statusCode, 'len:', eb.length);
  const iframes = [...eb.matchAll(/<iframe[^>]+src="([^"]+)"/g)].map(m => m[1]);
  console.log('iframes:', [...new Set(iframes)].slice(0, 5));
  const emb = [...eb.matchAll(/["'](https?:\/\/[^"']{15,110}(?:embed|player|stream|cloud|wish|taku)[^"']{0,40})["']/gi)].map(m => m[1]);
  console.log('embed hints:', [...new Set(emb)].slice(0, 8));
  // download links?
  const dl = [...eb.matchAll(/href="([^"]*(?:download|dl)[^"]*)"/gi)].map(m => m[1]);
  console.log('download hints:', [...new Set(dl)].slice(0, 5));
}
