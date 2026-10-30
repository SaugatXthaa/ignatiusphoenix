import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
async function t(label, url, referer, jar) {
  try {
    const r = await gotScraping({
      url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
      ...(jar ? { cookieJar: jar } : {}),
      throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: true,
    });
    const body = String(r.body || '');
    console.log(`${label}: ${r.statusCode} len=${body.length} final=${String(r.url).slice(0, 70)}`);
    if (body.length < 100) console.log('   body:', JSON.stringify(body));
    else console.log('   title:', (body.match(/<title>([^<]*)<\/title>/) || [])[1]);
    return body;
  } catch (e) { console.log(`${label}: ERR`, e.message.slice(0, 60)); return ''; }
}
// 1) bare
await t('bare', 'https://hubcloud.ist/video/8y5qbwde8qjgzz9');
// 2) with full cookie chain: episode → interstitial (hubcloud row) → direct
const jar = new CookieJar();
const g2 = async (url, referer) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
    cookieJar: jar, throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: false,
  });
  return String(r.body || '');
};
await g2('https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1', 'https://toonworld4all.me/');
const props = await g2('https://archive.toonworld4all.me/redirect/52e5468d12b5e694b3df8e42d4d414558b4e9c687cf947d39910ee6f72ebd9337859289b993be69b4f151a78f5e7a01293ee02aadffda5646bf5cbf0bab950b374a10928893e8bf33505522a6ccc5e1ceec533', 'https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1');
const m = props.match(/"link":\s*{[^}]*"domain":\s*"([^"]+)",\s*"hidden":\s*"([^"]+)"/);
console.log('props link:', m && `${m[1]}${m[2]}`);
if (m) await t('chained direct', m[1] + m[2], 'https://archive.toonworld4all.me/');
// 3) check the redirect hash pattern: fresh hash each page load? reload episode page → compare
const ep2 = await g2('https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1', 'https://toonworld4all.me/');
const hashes = [...ep2.matchAll(/\/redirect\/([a-f0-9]{40,})/g)].map(x => x[1].slice(0, 16));
console.log('hash sample (2nd load):', hashes.slice(0, 3));
