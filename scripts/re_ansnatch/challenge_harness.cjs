// anisnatch /video/ challenge harness v4 (Task 573 RE):
//  - watch-page session fidelity: api/init built from /anime/{id}'s own configToken
//  - Chrome-131-complete stub (every property session.js probes, real values)
//  - site's own challenge script builds the POST body (GUID resolved by the site)
//  - replay via curl + got-scraping; re-GET via got-scraping
const { execFile } = require('child_process');
const fs = require('fs');
const vm = require('vm');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anisnatch.cz';
const JAR = __dirname + '/ans_cookies.txt';
const ANIME_ID = Number(process.argv[3] || 52991);
const SRC = process.argv[2] || 'snatch/xWX_ilo0kpKaitrUSL7Jwf7pAFIXbhNS4';
const a = require('/home/z/my-project/phoenix-analysis/src/nuvio/anisnatch.cjs');

function curlRaw(url, args = []) {
  return new Promise((resolve, reject) => {
    execFile('curl', ['-s', '-m', '25', '--proto', '=http,https', '-A', UA, '-b', JAR, '-c', JAR, ...args, '--', url], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout.length) return reject(err);
      resolve(stdout);
    });
  });
}
function curl2(url, tag, args = []) {
  return new Promise((resolve, reject) => {
    const hd = __dirname + '/' + tag + '.hdr', bd = __dirname + '/' + tag + '.body';
    execFile('curl', ['-s', '-m', '25', '--proto', '=http,https', '-A', UA, '-b', JAR, '-c', JAR, '-D', hd, '-o', bd, ...args, '--', url], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }, (err) => {
      if (err) return reject(err);
      resolve({ headers: fs.readFileSync(hd, 'utf8'), body: fs.readFileSync(bd) });
    });
  });
}
const IFRAME_HEADERS = ['-H', 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7', '-H', 'Accept-Language: en-US,en;q=0.9', '-H', 'Sec-Fetch-Dest: iframe', '-H', 'Sec-Fetch-Mode: navigate', '-H', 'Sec-Fetch-Site: same-origin', '-H', 'Sec-Ch-Ua: "Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"', '-H', 'Sec-Ch-Ua-Mobile: ?0', '-H', 'Sec-Ch-Ua-Platform: "Windows"', '--compressed'];
const POST_HEADERS = ['-H', 'Accept: */*', '-H', 'Accept-Language: en-US,en;q=0.9', '-H', 'Sec-Fetch-Dest: empty', '-H', 'Sec-Fetch-Mode: cors', '-H', 'Sec-Fetch-Site: same-origin', '-H', 'Sec-Ch-Ua: "Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"', '-H', 'Sec-Ch-Ua-Mobile: ?0', '-H', 'Sec-Ch-Ua-Platform: "Windows"', '--compressed'];
function checksum(str) { let r = 0; for (let i = 0; i < str.length; i++) r += str.charCodeAt(i); return String(r); }

function elStub() {
  return { innerHTML: '', textContent: '', hidden: true, classList: { add() {}, remove() {} }, addEventListener() {}, setAttribute() {} };
}

// Chrome-131-complete environment: EVERY property the trace showed session.js reading
function buildSandbox(pageUrl, referrer) {
  const navProps = {
    userAgent: UA,
    appVersion: '5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    platform: 'Win32', vendor: 'Google Inc.', vendorSub: '', productSub: '20030107',
    product: 'Gecko', appName: 'Netscape', appCodeName: 'Mozilla',
    language: 'en-US', languages: ['en-US', 'en'],
    hardwareConcurrency: 8, deviceMemory: 8, maxTouchPoints: 0,
    cookieEnabled: true, pdfViewerEnabled: true, onLine: true, webdriver: false,
    mediaDevices: { enumerateDevices: async () => [] },
    serviceWorker: {},
    geolocation: {},
    sendBeacon: () => true,
    // globalPrivacyControl deliberately absent (Chrome does not set it by default)
  };
  const screenProps = {
    width: 1920, height: 1080, availWidth: 1920, availHeight: 1040,
    screenX: 0, screenY: 0, colorDepth: 24, pixelDepth: 24,
    orientation: { type: 'landscape-primary', angle: 0 },
  };
  const winTarget = {
    innerWidth: 772, innerHeight: 432, outerWidth: 1550, outerHeight: 830,
    screenX: 0, screenY: 0,
    devicePixelRatio: 1, onLine: true,
    fetch: function () {}, WebSocket: function () {}, Worker: function () {}, WebAssembly: {},
    ResizeObserver: function () {}, MutationObserver: function () {}, Promise: Promise,
    indexedDB: {}, crypto: require('crypto').webcrypto,
    location: { href: pageUrl, pathname: '/video/' + SRC, reload() {} },
  };
  const docProps = { doctype: { name: 'html' }, characterSet: 'UTF-8', compatMode: 'CSS1Compat', visibilityState: 'visible', hidden: false, name: '', contentType: 'text/html', referrer, getElementById: () => elStub(), querySelector: () => elStub() };
  const sandbox = {
    navigator: new Proxy(navProps, { has: () => true, get: (t, k) => (k in t ? t[k] : undefined) }),
    screen: new Proxy(screenProps, { has: () => true, get: (t, k) => (k in t ? t[k] : undefined) }),
    document: new Proxy(docProps, { has: () => true, get: (t, k) => (k in t ? t[k] : undefined) }),
    matchMedia: (q) => { if (!/^[()\s:a-z-:#]+$/.test(q) || !/\(/.test(q)) throw new TypeError('invalid media query'); return { matches: /hover: hover|pointer: fine/.test(q) ? true : /pointer: coarse|reduced-motion/.test(q) ? false : /dark/.test(q) ? true : false, media: q }; },
    Intl, Date, Math, JSON, Object, Array, String, Number, parseInt, Uint8Array, setTimeout, clearTimeout,
    location: winTarget.location,
  };
  sandbox.window = new Proxy(winTarget, {
    has: (t, k) => (k in t) || (k in sandbox),
    get: (t, k) => { if (k in t) return t[k]; if (k in sandbox) return sandbox[k]; return undefined; },
    set: (t, k, v) => { t[k] = v; return true; },
  });
  sandbox.self = sandbox.window;
  return { sandbox, winTarget };
}

(async () => {
  // 1. baseline cookies
  await curlRaw(BASE + '/home', ['--compressed']);
  // 2. watch page + ITS session config (each render has its own configToken)
  const watch = await curl2(`${BASE}/anime/${ANIME_ID}`, 'w_watch', ['-H', 'Referer: ' + BASE + '/home', '-H', 'Sec-Fetch-Dest: document', '-H', 'Sec-Fetch-Mode: navigate', '-H', 'Sec-Fetch-Site: same-origin', '--compressed']);
  const watchHtml = watch.body.toString('utf8');
  const pick = (re) => { const m = watchHtml.match(re); return m ? m[1] : null; };
  const configToken = pick(/configToken\s*=\s*'([^']+)'/);
  const serverTime = Number(pick(/serverTime\s*=\s*(\d+)/));
  const version = pick(/version\s*=\s*'([^']+)'/) || '1.4.8';
  const metaToken = pick(/<meta name="token" content="([^"]+)"/);
  console.log('watch page:', watchHtml.length, 'B; config?', !!configToken, '; serverTime:', serverTime);
  if (!configToken || !serverTime || !metaToken) { console.log('watch page session extract failed'); process.exit(1); }
  const cfg = a._internals.decodeConfig(configToken, metaToken, version, serverTime);
  const session = { configToken, serverTime, version, metaToken, charset: cfg.key, marker: Buffer.from(cfg.mark), fetchedAt: Date.now(), loadClock: Date.now() / 1000 };
  // 3. api/init under the WATCH page's session, same cookie jar
  async function api(path, obj) {
    const body = a._internals.buildWireBody(JSON.stringify(obj), session);
    const now = Math.floor(Date.now() / 1000 + (session.serverTime - session.loadClock + 60));
    const raw = await curlRaw(`${BASE}/${path}/${now}`, ['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Referer: ' + BASE + '/anime/' + ANIME_ID, '-H', 'Origin: ' + BASE, '--data-binary', body]);
    return a._internals.decryptResponse(raw, checksum(JSON.parse(body).token), session.marker);
  }
  const init = await api('api/init', { token: null });
  const snatchToken = init && init.token;
  console.log('snatchToken:', snatchToken ? snatchToken.slice(0, 16) + '…' : 'NONE ' + JSON.stringify(init).slice(0, 120));
  // 3b. FRESH server roster — /video/ source paths are ephemeral
  let srcPath = SRC;
  if (process.argv[2] !== 'fresh') {
    const svs = await api('api/loadSVs', { id: ANIME_ID, ep: 1, token: snatchToken });
    const sub = svs && svs.server && Array.isArray(svs.server.sub) ? svs.server.sub : [];
    console.log('roster:', svs && svs.server ? Object.keys(svs.server).map(k => k + ':' + svs.server[k].length).join(' ') : JSON.stringify(svs).slice(0, 120));
    if (sub.length && sub[0].source) { srcPath = sub[0].source; console.log('fresh src:', srcPath.slice(0, 60), '(' + sub[0].title + ')'); }
    else if (!process.argv[2]) { console.log('no fresh roster — aborting'); process.exit(1); }
  }
  // 4. challenge page (iframe)
  const watchRef = BASE + '/anime/' + ANIME_ID;
  const page = await curl2(`${BASE}/video/${srcPath}`, 'v_page', ['-H', 'Referer: ' + watchRef, ...IFRAME_HEADERS]);
  const html = page.body.toString('utf8');
  if (!/Wait a moment/.test(html)) { console.log('NOT a challenge page:', html.slice(0, 300)); process.exit(0); }
  const sjRef = (html.match(/session\.js\?[^"']*/) || [''])[0];
  const scripts = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const inline = scripts.map(s => s.trim()).sort((x, y) => y.length - x.length)[0];
  // 5. session.js VM (Chrome-complete stub) + the site's own challenge script
  const sj = await curl2(`${BASE}/assets/script/${sjRef}`, 'v_sj', ['--compressed']);
  const { sandbox, winTarget } = buildSandbox(BASE + '/video/' + SRC, watchRef);
  const parentStub = { snatchToken, getAnimeId: () => ANIME_ID, isMobile: () => false, getFullscreenData: () => false };
  sandbox.parent = parentStub; sandbox.top = parentStub;
  vm.createContext(sandbox);
  try { vm.runInContext(sj.body.toString('utf8'), sandbox, { timeout: 5000 }); } catch (e) { console.log('session.js VM error:', e.message); }
  const snatchName = winTarget.__snatch;
  const snatch = (typeof snatchName === 'string' && winTarget[snatchName]) ? winTarget[snatchName] : snatchName;
  console.log('snatch fields:', snatch && typeof snatch === 'object' ? Object.keys(snatch).length : 'BAD');
  let captured = null;
  sandbox.fetch = async (url, opts) => { captured = { url: String(url), opts: JSON.parse(JSON.stringify(opts)) }; return { ok: true, status: 200, json: async () => ({ success: true }) }; };
  try { vm.runInContext(inline, sandbox, { timeout: 5000 }); } catch (e) { console.log('challenge VM error:', e.message); }
  for (let i = 0; i < 50 && !captured; i++) await new Promise(r => setTimeout(r, 100));
  if (!captured) { console.log('NO fetch captured'); process.exit(1); }
  const parsed = JSON.parse(captured.opts.body);
  console.log('payload: challenge', parsed.challenge.slice(0, 12), '; token?', !!parsed.extra.token, '; frame', JSON.stringify(parsed.extra.frame));
  fs.writeFileSync(__dirname + '/last_post.json', captured.opts.body);
  // 6. replay: got-scraping FIRST (the adapter's transport), then a curl leg for contrast
  const gs = await require('/home/z/my-project/phoenix-analysis/src/nuvio/got_scraping_helper.cjs').loadGotScraping();
  let gotPass = false;
  if (gs) {
    const res = await gs({ url: `${BASE}${captured.url}`, method: 'POST', body: captured.opts.body, headers: { 'Content-Type': 'application/json', 'Referer': BASE + '/video/' + srcPath, 'Origin': BASE }, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] }, timeout: { request: 20000 }, retry: { limit: 0 }, throwHttpErrors: false });
    console.log('POST[got]:', res.statusCode, String(res.body).slice(0, 200));
    if (res.statusCode === 200 && /"success":\s*true/.test(String(res.body))) {
      gotPass = true;
      const res2 = await gs({ url: `${BASE}/video/${srcPath}`, headers: { 'Referer': watchRef }, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] }, timeout: { request: 20000 }, retry: { limit: 0 }, throwHttpErrors: false });
      const html2 = String(res2.body);
      console.log('re-GET[got]:', html2.length, 'B; challenge again?', /Wait a moment/.test(html2), '; has source blob?', /const source/.test(html2), '; NOT FOUND?', /VIDEO NOT FOUND/.test(html2));
      fs.writeFileSync(__dirname + '/last_video2.html', html2);
      if (!/Wait a moment/.test(html2)) console.log(html2.slice(0, 700));
      // second re-GET after a beat (TTL probe)
      await new Promise(r => setTimeout(r, 1500));
      const res3 = await gs({ url: `${BASE}/video/${srcPath}`, headers: { 'Referer': watchRef }, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] }, timeout: { request: 20000 }, retry: { limit: 0 }, throwHttpErrors: false });
      const html3 = String(res3.body);
      console.log('re-GET2[got]:', html3.length, 'B; challenge?', /Wait a moment/.test(html3), '; source blob?', /const source/.test(html3), '; NOT FOUND?', /VIDEO NOT FOUND/.test(html3));
      if (/const source/.test(html3)) fs.writeFileSync(__dirname + '/player_page.html', html3);
    }
  }
  if (!gotPass) {
    const post = await curl2(`${BASE}${captured.url}`, 'v_post', ['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Referer: ' + BASE + '/video/' + srcPath, '-H', 'Origin: ' + BASE, ...POST_HEADERS, '--data-binary', captured.opts.body]);
    console.log('POST[curl]:', post.headers.split('\r\n')[0], post.body.toString('utf8').slice(0, 200));
    const page2 = await curl2(`${BASE}/video/${srcPath}`, 'v_page2', ['-H', 'Referer: ' + watchRef, ...IFRAME_HEADERS]);
    const html2 = page2.body.toString('utf8');
    console.log('re-GET[curl]:', html2.length, 'B; challenge again?', /Wait a moment/.test(html2), '; has source blob?', /const source/.test(html2));
  }
  process.exit(0);
})().catch(e => { console.error('HARNESS FAIL:', e.message); process.exit(1); });
