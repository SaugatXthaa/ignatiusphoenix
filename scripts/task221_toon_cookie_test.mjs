// Task 221: toonworld redirect resolution with cookie jar + referer chain
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const jar = new CookieJar();
const g = async (url, referer) => {
  const r = await gotScraping({
    url,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
    cookieJar: jar,
    throwHttpErrors: false,
    timeout: { request: 25000 },
    followRedirect: true,
  });
  return { status: r.statusCode, body: String(r.body || ''), finalUrl: r.url };
};

// fresh flow with cookies: episode page first
const ep = await g('https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1', 'https://toonworld4all.me/');
console.log('episode page:', ep.status, ep.body.length);
const labelled = [...ep.body.matchAll(/<h4[^>]*>([^<]+)<\/h4>[\s\S]{0,200}?href="(\/redirect\/[a-f0-9]{20,})"/g)];
labelled.slice(0, 8).forEach(m => console.log('  ', m[1].trim(), '→', m[2].slice(0, 45)));

// resolve each host's redirect IMMEDIATELY with the same jar
const seen = new Set();
for (const [_, host, path] of labelled) {
  if (seen.has(host)) continue;
  seen.add(host);
  try {
    const l = await g('https://archive.toonworld4all.me' + path, 'https://archive.toonworld4all.me/episode/frieren-beyond-journeys-end-2x1');
    const isLanding = !l.finalUrl.includes('/redirect/');
    console.log(`  ${host}: ${l.status} landing=${isLanding} ${isLanding ? l.finalUrl : l.body.slice(0, 60)}`);
  } catch (e) { console.log(`  ${host}: ERR`, e.message.slice(0, 60)); }
  if (seen.size >= 4) break;
}
