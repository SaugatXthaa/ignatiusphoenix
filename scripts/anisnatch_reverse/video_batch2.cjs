// Definitive per-provider player-page fetcher with REAL gate verification.
// For each provider source: GET page; if gated -> extract that render's inline
// script + session.js, run chrome-sim vm, POST verification, GET again (retry 4x).
// Usage: node video_batch2.cjs <chain.json> <malId> [ep]
// Output: /tmp/anisnatch/players/<key>.html + summary JSON to stdout.

const fs = require('fs');
const vm = require('vm');
const { execFileSync } = require('child_process');
const { webcrypto } = require('crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const ORIGIN = 'https://anisnatch.to';
const COOKIE_JAR = '/tmp/anisnatch/cookies.txt';
const HDR = '/tmp/anisnatch/.hdrs';

const chainPath = process.argv[2];
const malId = process.argv[3];
const ep = process.argv[4] || '1';
if (!chainPath || !malId) { console.error('usage: node video_batch2.cjs <chain.json> <malId> [ep]'); process.exit(1); }

const chain = JSON.parse(fs.readFileSync(chainPath, 'utf8'));
const server = chain.loadSVs.data.server;
const REFERER = ORIGIN + '/watch/' + malId + '?ep=' + ep;

function curl(urlStr, { method = 'GET', headers = {}, body = null } = {}) {
  const bodyTmp = '/tmp/anisnatch/.body2';
  const args = [
    '-sS', '--max-time', '60', '-L', '--max-redirs', '5',
    '-A', UA, '-D', HDR,
    '-b', COOKIE_JAR, '-c', COOKIE_JAR,
    '-H', 'Accept: */*',
    '-H', 'Accept-Language: en-US,en;q=0.9',
    '-H', 'Origin: ' + ORIGIN,
    '-H', 'Referer: ' + REFERER,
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

function makeSandbox() {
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
    WebSocket: function () {}, MutationObserver: function () { this.observe = () => {}; },
    ResizeObserver: function () { this.observe = () => {}; },
    Worker: function () { this.postMessage = () => {}; },
    indexedDB: {}, crypto: webcrypto,
    getAnimeId: () => parseInt(malId, 10),
    snatchToken, getFullscreenData: () => false,
    location: { href: REFERER, pathname: '/watch/' + malId, search: '?ep=' + ep, hash: '', origin: ORIGIN, reload() {} },
    history: { pushState() {}, replaceState() {} },
    localStorage: { _s: {}, getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } },
    sessionStorage: { _s: {}, getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } },
    navigator: {
      userAgent: UA, appCodeName: 'Mozilla', appName: 'Netscape',
      appVersion: '5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      platform: 'Win32', product: 'Gecko', productSub: '20030107',
      vendor: 'Google Inc.', vendorSub: '', language: 'en-US', languages: ['en-US', 'en'],
      cookieEnabled: true, onLine: true, webdriver: false, pdfViewerEnabled: true,
      deviceMemory: 8, hardwareConcurrency: 16, maxTouchPoints: 0,
      geolocation: {}, mediaDevices: {}, serviceWorker: {}, sendBeacon() {},
    },
    screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, colorDepth: 24, pixelDepth: 24, orientation: { angle: 0, type: 'landscape-primary' } },
    document: {
      referrer: REFERER, hidden: false, visibilityState: 'visible',
      characterSet: 'UTF-8', contentType: 'text/html', compatMode: 'CSS1Compat',
      doctype: { name: 'html' },
      documentElement: { clientWidth: 1920, clientHeight: 1040 },
      getElementById: () => el(), getElementsByClassName: () => [], createElement: () => el(),
      querySelector: () => el(), querySelectorAll: () => [], addEventListener() {},
      body: { appendChild() {} }, head: { appendChild() {} },
    },
    matchMedia, Intl,
    Date, Math, JSON, String, Number, Array, Object, Promise, Error, RegExp, parseInt, parseFloat, isNaN,
    Uint8Array, TextDecoder, setTimeout, clearTimeout,
    fetch: null,
  };
  let captured = null;
  sandbox.fetch = (url, opts) => { captured = { url, opts }; return Promise.resolve({ ok: true, status: 200, json: async () => ({ success: true }) }); };
  sandbox.window = sandbox;
  sandbox.parent = sandbox;
  sandbox.top = { getFullscreenData: () => false };
  sandbox.self = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  return { sandbox, capture: () => captured };
}

function verifyGateFor(srcPath) {
  const g = curl(ORIGIN + '/video/' + srcPath, { headers: { Referer: REFERER } });
  const page = g.buf.toString('utf8');
  if (!/Wait a moment/i.test((page.match(/<title>([^<]*)<\/title>/) || [])[1] || '')) return page;
  const inlineScripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const sessionJsUrl = (page.match(/<script[^>]*src="([^"]*session\.js[^"]*)"/) || [])[1];
  if (!sessionJsUrl) return page;
  const sj = curl(sessionJsUrl.startsWith('http') ? sessionJsUrl : ORIGIN + sessionJsUrl, { headers: { Referer: ORIGIN + '/video/' + srcPath } });
  const sessionSrc = sj.buf.toString('utf8');
  const gateScript = inlineScripts.filter(s => s.includes('__snatch') || s.includes('/video/')).join('\n;\n');
  const { sandbox, capture } = makeSandbox();
  try { vm.runInContext(sessionSrc, sandbox, { timeout: 15000 }); } catch (e) {}
  try { vm.runInContext(gateScript, sandbox, { timeout: 15000 }); } catch (e) {}
  return new Promise((resolve) => {
    setTimeout(() => {
      const cap = capture();
      if (!cap) return resolve(page);
      try {
        curl(ORIGIN + '/video/' + Date.now(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: cap.opts.body });
      } catch (e) {}
      const r2 = curl(ORIGIN + '/video/' + srcPath, { headers: { Referer: REFERER } });
      resolve(r2.buf.toString('utf8'));
    }, 120);
  });
}

(async () => {
  fs.mkdirSync('/tmp/anisnatch/players', { recursive: true });
  const summary = [];
  for (const [type, list] of Object.entries(server)) {
    for (const s of list) {
      const key = type + '_' + s.title.replace(/[^a-z0-9]/gi, '');
      const srcPath = s.source;
      let page = '';
      for (let attempt = 0; attempt < 4; attempt++) {
        page = await verifyGateFor(srcPath);
        if (!/Wait a moment/i.test((page.match(/<title>([^<]*)<\/title>/) || [])[1] || '')) break;
      }
      fs.writeFileSync('/tmp/anisnatch/players/' + key + '.html', page);
      const title = (page.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
      const iframe = (page.match(/<iframe[^>]*id="player"[^>]*src="([^"]+)"/) || [])[1]
        || (page.match(/<iframe[^>]*src="([^"]+)"[^>]*id="player"/) || [])[1] || '';
      const globals = [...page.matchAll(/const\s+(\w+)\s*=\s*['"]([^'"]*)['"]/g)].map(m => m[1] + '=' + m[2]).join(',');
      const scripts = [...page.matchAll(/assets\/script\/([a-z0-9_.-]+\.js)/g)].map(m => m[1]).join(',');
      summary.push({ key, title, iframe, globals, scripts, size: page.length });
    }
  }
  console.log(JSON.stringify(summary, null, 1));
})();
