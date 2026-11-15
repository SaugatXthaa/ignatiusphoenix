// AniSnatch /video session-gate: FULL flow per run.
//   1. GET /video/<source>            -> gate page (fresh render + fresh session.js nonce)
//   2. extract inline script + session.js URL from that exact page
//   3. download session.js (same cookie jar)
//   4. run gate script + session.js in a Chrome-sim vm, intercept fetch -> exact body
//   5. POST /video/<ts> with the captured body
//   6. GET /video/<source>            -> AniPlayer page (on success)
//
// Usage: node session_probe.cjs <sourcePath> [outFile]

const fs = require('fs');
const vm = require('vm');
const { execFileSync } = require('child_process');
const { webcrypto } = require('crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const CHROME_UA_FULL = UA;
const ORIGIN = 'https://anisnatch.to';
const COOKIE_JAR = '/tmp/anisnatch/cookies.txt';
const HDR = '/tmp/anisnatch/.hdrs';

const sourcePath = process.argv[2];
const outFile = process.argv[3] || '/tmp/anisnatch/player_page.html';
if (!sourcePath) { console.error('usage: node session_probe.cjs <source> [out]'); process.exit(1); }

function curl(urlStr, { method = 'GET', headers = {}, body = null } = {}) {
  const bodyTmp = '/tmp/anisnatch/.body2';
  const args = [
    '-sS', '--max-time', '60', '-L', '--max-redirs', '5',
    '-A', UA, '-D', HDR,
    '-b', COOKIE_JAR, '-c', COOKIE_JAR,
    '-H', 'Accept: */*',
    '-H', 'Accept-Language: en-US,en;q=0.9',
    '-H', 'Origin: ' + ORIGIN,
    '-H', 'Referer: ' + ORIGIN + '/',
  ];
  for (const [k, v] of Object.entries(headers)) args.push('-H', k + ': ' + v);
  if (body !== null) args.push('--data-binary', body);
  if (method === 'POST') args.push('-X', 'POST');
  args.push('--output', bodyTmp, urlStr);
  execFileSync('curl', args, { timeout: 90000, maxBuffer: 64 * 1024 * 1024 });
  const hdrText = fs.readFileSync(HDR, 'utf8');
  const blocks = hdrText.split(/\r?\n(?=HTTP\/)/);
  const last = blocks[blocks.length - 1] || hdrText;
  const status = parseInt((last.match(/HTTP\/[\d.]+\s+(\d+)/) || [])[1] || '0', 10);
  return { status, buf: fs.readFileSync(bodyTmp) };
}

function el() {
  return {
    classList: { add() {}, remove() {}, toggle() {} },
    style: {}, textContent: '', innerHTML: '',
    addEventListener() {}, setAttribute() {}, disabled: false,
  };
}

const snatchToken = fs.existsSync('/tmp/anisnatch/snatch_token.txt')
  ? fs.readFileSync('/tmp/anisnatch/snatch_token.txt', 'utf8').trim() : null;
const ANIME_ID = parseInt(process.env.ANIME_ID || '52991', 10);
const REFERER = ORIGIN + '/watch/' + ANIME_ID + '?ep=1';

// ------------------------------------------------- chrome-sim sandbox factory
function makeSandbox(freshJsUrl) {
  const matchMedia = (q) => {
    q = String(q || '');
    let matches = false;
    if (q.includes('prefers-reduced-motion')) matches = false;
    else if (q.includes('pointer: coarse')) matches = false;
    else if (q.includes('hover: hover')) matches = true;
    else if (q.includes('prefers-color-scheme: dark')) matches = false;
    else if (q.includes('prefers-color-scheme: light')) matches = true;
    return { matches, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} };
  };
  const sandbox = {
    console,
    innerWidth: 1920, innerHeight: 1040, outerWidth: 1920, outerHeight: 1040,
    screenX: 0, screenY: 0, devicePixelRatio: 1,
    XMLHttpRequest: function () { this.open = () => {}; this.send = () => {}; this.setRequestHeader = () => {}; },
    WebSocket: function () {}, MutationObserver: function () { this.observe = () => {}; this.disconnect = () => {}; },
    ResizeObserver: function () { this.observe = () => {}; this.disconnect = () => {}; },
    Worker: function () { this.postMessage = () => {}; },
    indexedDB: {}, crypto: webcrypto,
    getAnimeId: () => ANIME_ID,
    snatchToken,
    getFullscreenData: () => false,
    location: { href: ORIGIN + '/watch/' + ANIME_ID + '?ep=1', pathname: '/watch/' + ANIME_ID, search: '?ep=1', hash: '', origin: ORIGIN, reload() {} },
    history: { pushState() {}, replaceState() {}, back() {} },
    localStorage: { _s: {}, getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } },
    sessionStorage: { _s: {}, getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } },
    navigator: {
      userAgent: CHROME_UA_FULL, appCodeName: 'Mozilla', appName: 'Netscape',
      appVersion: '5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      platform: 'Win32', product: 'Gecko', productSub: '20030107',
      vendor: 'Google Inc.', vendorSub: '',
      language: 'en-US', languages: ['en-US', 'en'],
      cookieEnabled: true, onLine: true, webdriver: false,
      pdfViewerEnabled: true, deviceMemory: 8, hardwareConcurrency: 16,
      maxTouchPoints: 0, globalPrivacyControl: undefined,
      geolocation: {}, mediaDevices: {}, serviceWorker: {},
      sendBeacon() {},
    },
    screen: {
      width: 1920, height: 1080, availWidth: 1920, availHeight: 1040,
      colorDepth: 24, pixelDepth: 24, orientation: { angle: 0, type: 'landscape-primary', addEventListener() {} },
    },
    document: {
      referrer: REFERER,
      hidden: false, visibilityState: 'visible',
      characterSet: 'UTF-8', charset: 'UTF-8',
      contentType: 'text/html', compatMode: 'CSS1Compat',
      doctype: { name: 'html' },
      documentElement: { clientWidth: 1920, clientHeight: 1040 },
      getElementById: () => el(),
      getElementsByClassName: () => [],
      createElement: () => el(),
      querySelector: () => el(),
      querySelectorAll: () => [],
      addEventListener() {},
      body: { appendChild() {} }, head: { appendChild() {} },
    },
    matchMedia,
    Intl,
    Date, Math, JSON, String, Number, Array, Object, Promise, Error, RegExp, parseInt, parseFloat, isNaN,
    Uint8Array, TextDecoder,
    setTimeout, clearTimeout,
    fetch: null, // set below
  };
  let captured = null;
  sandbox.fetch = (url, opts) => {
    captured = { url, opts };
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ success: true }) });
  };
  sandbox.window = sandbox;
  sandbox.parent = sandbox;            // watch page window
  sandbox.top = { getFullscreenData: () => false };  // browser top != player iframe
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  return { sandbox, capture: () => captured };
}

// ------------------------------------------------- full flow
function run() {
  // 1. fresh gate page
  const g = curl(ORIGIN + '/video/' + sourcePath, { headers: { Referer: REFERER } });
  const page = g.buf.toString('utf8');
  fs.writeFileSync('/tmp/anisnatch/last_gate.html', page);
  const gateTitle = (page.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
  console.error('[probe] gate page title:', gateTitle);
  if (!/Wait a moment|session/i.test(gateTitle) && /AniPlayer|player/i.test(gateTitle)) {
    // no gate — already verified
    fs.writeFileSync(outFile, page);
    console.error('[probe] NO GATE — player page served directly ->', outFile);
    console.log(JSON.stringify({ gated: false, status: g.status }, null, 2));
    return;
  }

  // 2. extract inline scripts + session.js url
  const inlineScripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const sessionJsUrl = (page.match(/<script[^>]*src="([^"]*session\.js[^"]*)"/) || [])[1];
  console.error('[probe] inline scripts:', inlineScripts.length, 'session.js:', sessionJsUrl);

  // 3. download session.js fresh
  const sjUrl = sessionJsUrl ? ORIGIN + sessionJsUrl : ORIGIN + '/assets/script/session.js';
  const sj = curl(sjUrl, { headers: { Referer: ORIGIN + '/video/' + sourcePath } });
  const sessionSrc = sj.buf.toString('utf8');
  console.error('[probe] session.js size', sessionSrc.length);

  // 4. run in chrome-sim
  const gateScript = inlineScripts.filter(s => s.includes('__snatch') || s.includes('/video/')).join('\n;\n');
  const { sandbox, capture } = makeSandbox(sjUrl);
  try { vm.runInContext(sessionSrc, sandbox, { timeout: 15000 }); }
  catch (e) { console.error('[probe] session.js threw:', e.message); }
  try { vm.runInContext(gateScript, sandbox, { timeout: 15000 }); }
  catch (e) { console.error('[probe] gate script threw:', e.message); }

  setTimeout(() => {
    const cap = capture();
    if (!cap) { console.error('[probe] fetch not captured'); process.exit(2); }
    const body = cap.opts.body;
    console.error('[probe] POST ->', ORIGIN + '/video/' + Date.now());
    // 5. verification POST
    const r1 = curl(ORIGIN + '/video/' + Date.now(), { method: 'POST', headers: { 'Content-Type': 'application/json', Referer: ORIGIN + '/video/' + sourcePath }, body });
    const r1txt = r1.buf.toString('utf8');
    console.error('[probe] verify response:', r1txt.slice(0, 200));
    // 6. player page fetch (regardless, to observe state)
    const r2 = curl(ORIGIN + '/video/' + sourcePath, { headers: { Referer: REFERER } });
    const page2 = r2.buf.toString('utf8');
    fs.writeFileSync(outFile, page2);
    const title2 = (page2.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
    console.error('[probe] player page status', r2.status, 'size', page2.length, 'title:', title2);
    console.log(JSON.stringify({ gated: title2.includes('moment'), verify: JSON.parse(r1txt || '{}'), title2, size: page2.length }, null, 2));
  }, 150);
}

run();
