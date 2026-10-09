import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 Chrome/126';
const g = (url, hdr = {}) => gotScraping({ url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, headers: { 'User-Agent': UA, ...hdr }, throwHttpErrors: false, timeout: { request: 15000 } });
// vidnest provider routes (anilist 154587 frieren, ep1)
for (const route of ['hianime', 'zoro', 'animekai', 'gogo', 'anitaku', 'aniwatch', 'pahe', 'animepahe', 'allanime', '9anime', 'animeowl']) {
  try {
    const r = await g(`https://new.vidnest.fun/${route}/anime/154587/1/sub`, { Referer: 'https://vidnest.fun/' });
    const b = String(r.body || '');
    const enc = b.includes('"data"') ? 'DATA-OK' : b.slice(0, 50).replace(/\n/g, ' ');
    console.log(`${route.padEnd(10)} ${r.statusCode} ${String(b.length).padStart(6)}b ${enc}`);
  } catch (e) { console.log(route.padEnd(10), 'ERR', e.message.slice(0, 40)); }
}
// recloud endpoint from cinelite bundle
const r = await g('https://embed.cinelite.wtf/assets/index-KiuHkZyT.js');
const js = String(r.body || '');
const rc = [...js.matchAll(/recloud[^"'`]{0,80}|["'`]https?:\/\/[^"'`]*recloud[^"'`]{0,60}["'`]/gi)].map(m => m[0]);
console.log('\nrecloud mentions:', [...new Set(rc)].slice(0, 6));
const et = js.indexOf('async function ET(');
if (et > 0) {
  const body = js.slice(et, et + 2200);
  const hosts = [...body.matchAll(/https?:\/\/[^"'`\s]+/g)].map(m => m[0]);
  console.log('ET hosts:', [...new Set(hosts)].slice(0, 8));
}
