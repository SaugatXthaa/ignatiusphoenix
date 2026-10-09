import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const jar = new CookieJar();
const g = async (url, referer, follow = false) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
    cookieJar: jar, throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: follow,
  });
  return { status: r.statusCode, body: String(r.body || ''), headers: r.headers, finalUrl: r.url };
};
const ep = await g('https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1', 'https://toonworld4all.me/');
const labelled = [...ep.body.matchAll(/<h4[^>]*>([^<]+)<\/h4>[\s\S]{0,200}?href="(\/redirect\/[a-f0-9]{20,})"/g)];
const hc = labelled.find(m => /hubcloud/i.test(m[1]));
if (!hc) { console.log('no hubcloud row'); process.exit(0); }
const r = await g('https://archive.toonworld4all.me' + hc[2], 'https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1');
console.log('hubcloud redirect:', r.status, 'len:', r.body.length);
console.log('finalUrl:', r.finalUrl);
const body = r.body;
// what is this page? look for links/meta refresh/js redirect
console.log('title:', (body.match(/<title>([^<]*)<\/title>/) || [])[1]);
const links = [...body.matchAll(/(?:href|src|action)="(https?:\/\/[^"]{10,140})"/g)].map(m => m[1]).filter(u => !/toonworld|wp-|gravatar|emoji|fonts/i.test(u));
console.log('external links:', [...new Set(links)].slice(0, 8).join('\n  '));
const metaRefresh = body.match(/url=([^"'>]+)/i);
console.log('meta refresh:', metaRefresh && metaRefresh[1]);
const jsRedir = [...body.matchAll(/(?:window\.location(?:\.href)?|location\.href)\s*=\s*["']([^"']+)["']/g)].map(m => m[1]);
console.log('js redirect:', jsRedir);
const enc = [...body.matchAll(/(?:atob|decodeURIComponent)\(["']([^"']{20,200})["']/g)].map(m => m[1]);
console.log('encoded blobs:', enc.slice(0, 3));
