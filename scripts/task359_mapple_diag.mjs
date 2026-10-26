// Task 359 mapple gate diagnostic — probe the token chain from the sandbox.
import { gotScraping } from 'got-scraping';

const BASE = 'https://mapple.fun';
const MBILE_UA = 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';
const hh = { 'User-Agent': MBILE_UA, 'Content-Type': 'application/json', Accept: 'application/json', Referer: `${BASE}/`, Origin: BASE };

async function post(path, body) {
  const r = await gotScraping({
    url: `${BASE}${path}`, method: 'POST', headers: hh, json: body,
    timeout: { request: 15000 }, retry: { limit: 0 }, throwHttpErrors: false,
    headerGeneratorOptions: { browsers: [{ name: 'chrome' }], devices: ['mobile'], locales: ['en-US'] },
  });
  return { status: r.statusCode, body: typeof r.body === 'string' ? r.body.slice(0, 300) : JSON.stringify(r.body).slice(0, 300) };
}

console.log('1. request-token:', JSON.stringify(await post('/api/request-token', {})));
const rt = await post('/api/request-token', {});
let token = null;
try { token = JSON.parse(rt.body)?.token; } catch {}
if (token) {
  console.log('2. playback-init with token:', JSON.stringify(await post('/api/playback-init', { mediaId: 27205, mediaType: 'movie', requestToken: token })));
} else {
  console.log('2. skipped (no token from step 1)');
  // try the turnstile-shaped shape anyway
  console.log('2b. playback-init bare:', JSON.stringify(await post('/api/playback-init', { mediaId: 27205, mediaType: 'movie' })));
}
