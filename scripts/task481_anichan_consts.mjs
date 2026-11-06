// Task 481 r2: extract anichan watch-chunk consts (XWK + k/b base64) for seed refresh
const BASE = 'https://anichan.to';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const { gotScraping } = await import('got-scraping');
const home = await gotScraping.get(`${BASE}/`, { headers: { 'User-Agent': UA }, timeout: { request: 12000 }, throwHttpErrors: false, http2: false });
const chunks = [...String(home.body).matchAll(/\/_next\/static\/(?:[a-z0-9-]+\/)?chunks\/[a-z0-9-]+\.js/gi)].map(m => `${BASE}${m[0]}`);
for (const cu of [...new Set(chunks)].slice(0, 16)) {
  const r = await gotScraping.get(cu, { headers: { 'User-Agent': UA }, timeout: { request: 12000 }, throwHttpErrors: false, http2: false });
  if (r.statusCode !== 200) continue;
  const js = String(r.body);
  if (!js.includes('anichan_ws_exp')) continue;
  console.log('chunk:', cu);
  const xwkRef = js.match(/["']X-Wk["']\s*[:}]\s*(\w+)/) || js.match(/["']X-Wk["'][^\w]{0,4}(\w+)/);
  let xwk = null, xwkConst = '';
  if (xwkRef) {
    const nm = xwkRef[1].replace(/[:}]/g, '');
    const v = js.match(new RegExp('\\b' + nm.replace(/[$]/g, '\\$') + '\\s*=\\s*"([0-9a-f]{6,16})"'));
    if (v) { xwk = v[1]; xwkConst = nm; }
  }
  const pr = js.match(/=G\((\w+)\)\s*,\s*\w+=G\((\w+)\)/);
  console.log('XWK:', xwk, '(const', xwkConst + ')');
  if (pr) {
    const vk = js.match(new RegExp('\\b' + pr[1] + '\\s*=\\s*"([A-Za-z0-9+/]{40,50}={0,2})"'));
    const vi = js.match(new RegExp('\\b' + pr[2] + '\\s*=\\s*"([A-Za-z0-9+/]{40,50}={0,2})"'));
    console.log('K const:', pr[1], '=', vk ? vk[1] : 'NOT FOUND');
    console.log('B const:', pr[2], '=', vi ? vi[1] : 'NOT FOUND');
  }
  break;
}
