// Round 3: real episode page -> player rows -> player hop
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const epUrl = 'https://gogoanime.by/sousou-no-frieren-2nd-season-episode-1-english-subbed/';
const ep = await gotScraping({ url: epUrl, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 25000 }, followRedirect: true });
console.log('ep status:', ep.statusCode, 'bytes:', ep.body.length, 'finalUrl:', ep.url, '(home?', ep.url.replace(/\/$/,'')==='https://gogoanime.by', ')');
const rows = [...ep.body.matchAll(/<li[^>]*class="[^"]*player-type-link[^"]*"[^>]*>/g)].map(m => m[0]);
console.log('player-type-link rows:', rows.length);
const rowsSrc = [...ep.body.matchAll(/player-type-link[^>]*data-src="([^"]+)"/g)].map(m => m[1]);
rowsSrc.slice(0,8).forEach(r => console.log('  data-src:', r.slice(0, 140)));
// labels
const labels = [...ep.body.matchAll(/player-type-link[^>]*data-src="[^"]+"[^>]*>([^<]+)</g)].map(m => m[1].trim());
console.log('labels:', labels);
// data attrs on rows
const attrs = [...new Set([...ep.body.matchAll(/<li[^>]+player-type-link/g)].map(m => m[0]))].slice(0,2);
attrs.forEach(a => console.log('row html:', a.slice(0,200)));
if (!rows.length) {
  console.log('body zones:', (ep.body.match(/class="[^"]*(?:play|player|mctw|server)[^"]*"/gi)||[]).slice(0,10));
  console.log('text head:', ep.body.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').slice(0,400));
}
