// Task 222: ToonWorld retry — angles beyond Task 221:
// A) current /redirect behavior w/ full browser emulation (cookie+referer chain)
// B) wp-json post meta embedded fields (raw link data in custom fields)
// C) watch-page iframes (not just /redirect download buttons)
// D) alternate hosts/mirrors
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const jar = new CookieJar();
const g = async (url, referer) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
    cookieJar: jar, throwHttpErrors: false, timeout: { request: 25000 },
    followRedirect: false,
  });
  return { status: r.statusCode, body: String(r.body || ''), headers: r.headers, finalUrl: r.url };
};

// A) episode page → /redirect hash → resolve with same jar + referer
const ep = await g('https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1', 'https://toonworld4all.me/');
console.log('episode page:', ep.status, ep.body.length);
const labelled = [...ep.body.matchAll(/<h4[^>]*>([^<]+)<\/h4>[\s\S]{0,200}?href="(\/redirect\/[a-f0-9]{20,})"/g)];
const seen = new Set();
for (const [_, host, path] of labelled) {
  if (seen.has(host)) continue; seen.add(host);
  const r = await g('https://archive.toonworld4all.me' + path, 'https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1');
  const loc = r.headers.location || '';
  console.log(`  ${host.trim()}: redirect status=${r.status} location=${String(loc).slice(0, 100)}`);
  if (r.status === 302 && loc && /^https?:/.test(loc)) {
    // follow the landing outside
    const l2 = await g(loc, 'https://archive.toonworld4all.me/');
    console.log(`    landing: ${l2.status} ${l2.finalUrl.slice(0, 100)} len=${l2.body.length}`);
    const vc = [...l2.body.matchAll(/https?:\/\/[^\s"'<>]*(?:hubcloud|hubdrive|gdflix|filepress|driveseed|data\.apk[a-z]*|artistapk)[^\s"'<>]*/gi)].map(m => m[0]);
    console.log('    video links:', [...new Set(vc)].slice(0, 4).join(' | ').slice(0, 200));
  }
  if (seen.size >= 4) break;
}

// B) wp-json with meta fields
const wp = await g('https://toonworld4all.me/wp-json/wp/v2/posts?search=frieren&per_page=2&_fields=id,title,link,meta,acf,content');
console.log('\nwp-json meta fields:', wp.status, String(wp.body).slice(0, 200).replace(/\s+/g, ' '));
