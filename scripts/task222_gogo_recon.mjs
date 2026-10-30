import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = (url, hdr = {}) => gotScraping({
  url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  headers: { 'User-Agent': UA, ...hdr }, throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: true,
});
// allanime retry with referer
const al = await g('https://api.allanime.day/api?variables=%7B%22search%22%3A%7B%22allowAdult%22%3Afalse%2C%22query%22%3A%22frieren%22%7D%2C%22limit%22%3A16%7D&extensions=%7B%22persistedQuery%22%3A%7B%22version%22%3A1%2C%22sha256Hash%22%3A%229c7c8e1bcb4c9a53b1a18ba2ca82b3c94be09a7d Pett%22%7D%7D', { Referer: 'https://allanime.day/' });
console.log('allanime retry:', al.statusCode, String(al.body || '').slice(0, 80).replace(/\n/g, ' '));
// gogoanime.by search
const gs = await g('https://gogoanime.by/search.html?keyword=frieren');
const gb = String(gs.body || '');
console.log('\ngogo search:', gs.statusCode, gb.length);
const results = [...gb.matchAll(/href="(https?:\/\/gogoanime\.by\/category\/[^"]+)"/g)].map(m => m[1]);
console.log('categories:', [...new Set(results)].slice(0, 4));
// episode page structure from a category
if (results.length) {
  const cat = await g(results[0]);
  const cb = String(cat.body || '');
  const ep1 = cb.match(/href="(https?:\/\/gogoanime\.by\/[^"]*episode-1[^"]*)"/);
  console.log('ep1 link:', ep1 && ep1[1]);
  // ajax episode list endpoint
  const ajax = cb.match(/(?:ajax|load)[^"']*\.php[^"']*|\/ajax\/[^"']*/i);
  console.log('ajax hint:', ajax && ajax[0]);
  if (ep1) {
    const ep = await g(ep1[1]);
    const eb = String(ep.body || '');
    console.log('\nepisode page:', ep.statusCode, eb.length);
    // embed iframes
    const iframes = [...eb.matchAll(/<iframe[^>]+src="([^"]+)"/g)].map(m => m[1]);
    console.log('iframes:', [...new Set(iframes)].slice(0, 6));
    // embedded server list (gogo uses encrypted ul class="list-server")
    const sv = [...eb.matchAll(/<(?:a|li|div)[^>]*(?:data-[a-z-]+|class)="[^"]*(?:server|vidstreaming|playtaku|goload|embtaku)[^"]*"[^>]*>/gi)].map(m => m[0].slice(0, 100));
    console.log('server hints:', [...new Set(sv)].slice(0, 6));
    const enc = eb.match(/\$\("#vidcounter"\)|crypto|\bloadlink\b|getEmbed|\.php\?/gi);
    console.log('load hints:', enc && [...new Set(enc)].slice(0, 5));
  }
}
