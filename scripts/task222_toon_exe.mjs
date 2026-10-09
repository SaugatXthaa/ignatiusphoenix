import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const jar = new CookieJar();
const g = async (url, referer, method = 'GET', form) => {
  const r = await gotScraping({
    url, method, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
    cookieJar: jar, throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
    ...(form ? { form } : {}),
  });
  return { status: r.statusCode, body: String(r.body || ''), finalUrl: r.url };
};
// fetch interstitial to get fresh destination
await g('https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1', 'https://toonworld4all.me/');
const props = await g('https://archive.toonworld4all.me/redirect/52e5468d12b5e694b3df8e42d4d414558b4e9c687cf947d39910ee6f72ebd9337859289b993be69b4f151a78f5e7a01293ee02aadffda5646bf5cbf0bab950b374a10928893e8bf33505522a6ccc5e1ceec533', 'https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1');
const dest = String(props.body).match(/"destination":"(https:[^"]+)"/);
if (!dest) { console.log('no destination'); process.exit(0); }
console.log('destination:', dest[1]);
const ex = await g(dest[1], 'https://archive.toonworld4all.me/');
console.log('exe.io:', ex.status, ex.body.length, 'final:', ex.finalUrl.slice(0, 90));
console.log('title:', (ex.body.match(/<title>([^<]*)<\/title>/) || [])[1]);
// solvability signals: form action, _token, captcha
const form = ex.body.match(/<form[^>]*action="([^"]*)"[^>]*>/);
console.log('form action:', form && form[1]);
const token = ex.body.match(/name="_token"\s+value="([^"]+)"/) || ex.body.match(/name="_Token"\s+value="([^"]+)"/);
console.log('_token:', token ? token[1].slice(0, 25) : null);
const captcha = /recaptcha|turnstile|hcaptcha|cf-challenge|g-recaptcha/i.test(ex.body);
console.log('captcha present:', captcha);
const rand = ex.body.match(/name="rand"\s+value="([^"]+)"/);
console.log('rand:', rand && rand[1]);
// hidden inputs
const hidden = [...ex.body.matchAll(/<input[^>]*type="hidden"[^>]*>/g)].map(m => m[0].replace(/\s+/g, ' ').slice(0, 130));
console.log('hidden inputs:', hidden.slice(0, 6));
