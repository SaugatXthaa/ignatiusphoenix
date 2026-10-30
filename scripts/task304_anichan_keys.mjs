// anichan key-state RE — run the heal scan manually and report the site's
// current key material vs the module's seed.
import { gotScraping } from '/home/z/my-project/phoenix-analysis/node_modules/got-scraping/dist/index.js';

const BASE = 'https://anichan.to';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const home = await gotScraping.get(`${BASE}/`, {
  headers: { 'User-Agent': UA, Accept: 'text/html' },
  timeout: { request: 12000 }, throwHttpErrors: false, http2: false,
});
console.log('home:', home.statusCode, String(home.body).length, 'B');
const chunks = [...new Set([...String(home.body).matchAll(/\/(?:_next\/static\/[a-z0-9-]+\/)chunks\/[a-z0-9-]+\.js/gi)]
  .map((m) => `${BASE}${m[0]}`))].slice(0, 16);
console.log('chunks:', chunks.length);

let watchChunk = null;
for (const url of chunks) {
  const res = await gotScraping.get(url, { headers: { 'User-Agent': UA }, timeout: { request: 12000 }, throwHttpErrors: false, http2: false });
  if (res.statusCode !== 200) continue;
  const js = String(res.body);
  if (js.includes('anichan_ws_exp')) {
    console.log('WATCH CHUNK:', url, `(${js.length}B)`);
    watchChunk = js;
    break;
  }
}

if (!watchChunk) {
  console.log('NO anichan_ws_exp marker in the homepage chunks — the watch page is a separate route now. Trying /watch/...');
  // try the watch page for Solo Leveling
  const watch = await gotScraping.get(`${BASE}/watch/127532`, {
    headers: { 'User-Agent': UA, Accept: 'text/html' }, timeout: { request: 12000 }, throwHttpErrors: false, http2: false,
  });
  console.log('watch page:', watch.statusCode, String(watch.body).length, 'B');
  const chunks2 = [...new Set([...String(watch.body).matchAll(/\/(?:_next\/static\/[a-z0-9-]+\/)chunks\/[a-z0-9-]+\.js/gi)]
    .map((m) => `${BASE}${m[0]}`))].slice(0, 24);
  console.log('watch chunks:', chunks2.length);
  for (const url of chunks2) {
    const res = await gotScraping.get(url, { headers: { 'User-Agent': UA }, timeout: { request: 12000 }, throwHttpErrors: false, http2: false });
    if (res.statusCode !== 200) continue;
    const js = String(res.body);
    if (js.includes('anichan_ws_exp') || js.includes('X-Wk')) {
      console.log('MARKER CHUNK:', url, `(${js.length}B) has_ws_exp=${js.includes('anichan_ws_exp')}`);
      watchChunk = js;
      break;
    }
  }
}

if (watchChunk) {
  // X-Wk const
  const xwkRef = watchChunk.match(/["']X-Wk["']\s*[:}]\s*(\w+)/) || watchChunk.match(/["']X-Wk["'][^\w]{0,4}(\w+)/);
  console.log('\nX-Wk ref:', xwkRef ? xwkRef[1] : 'NONE');
  if (xwkRef) {
    const nm = xwkRef[1].replace(/[:}]/g, '');
    const v = watchChunk.match(new RegExp('\\b' + nm.replace(/[$]/g, '\\$') + '\\s*=\\s*"([0-9a-f]{6,16})"'));
    console.log('X-Wk value:', v ? v[1] : 'const not found');
  }
  const pairRef = watchChunk.match(/=G\((\w+)\)\s*,\s*\w+=G\((\w+)\)/);
  console.log('k/b pair refs:', pairRef ? `${pairRef[1]},${pairRef[2]}` : 'NONE — chunk structure changed');
  // dump X-Wk neighborhood for structure drift
  const i = watchChunk.indexOf('X-Wk');
  if (i !== -1) console.log('\nX-Wk context:', watchChunk.slice(Math.max(0, i - 150), i + 200).replace(/\n/g, ' '));
  const g = watchChunk.indexOf('=G(');
  if (g !== -1) console.log('\nG() context:', watchChunk.slice(Math.max(0, g - 150), g + 250).replace(/\n/g, ' '));
}
process.exit(0);
