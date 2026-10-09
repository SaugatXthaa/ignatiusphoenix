import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = (url, hdr = {}) => gotScraping({
  url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  headers: { 'User-Agent': UA, ...hdr }, throwHttpErrors: false, timeout: { request: 20000 },
});
// 1) search
const s = await g('https://www.animenosub.to/search?q=frieren&o=asc');
const sb = String(s.body || '');
console.log('search:', s.statusCode, sb.length);
const links = [...sb.matchAll(/href="(https?:\/\/www\.animenosub\.to\/[^"]*anime[^"]*)"/g)].map(m => m[1]);
console.log('anime links:', [...new Set(links)].slice(0, 5).join('\n  '));
// is it a SPA? look for API calls
const apis = [...sb.matchAll(/["'](\/api\/[^"']{3,60}|https?:\/\/api[^"']{3,60})["']/g)].map(m => m[1]);
console.log('api hints:', [...new Set(apis)].slice(0, 8));
// 2) homepage structure
const h = await g('https://www.animenosub.to/');
const hb = String(h.body || '');
const epLinks = [...hb.matchAll(/href="([^"]*(?:episode|watch|\/anime\/)[^"]*)"/g)].map(m => m[1]);
console.log('\nhome link patterns:', [...new Set(epLinks)].slice(0, 8));
