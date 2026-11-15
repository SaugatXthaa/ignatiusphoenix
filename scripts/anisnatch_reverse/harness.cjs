// AniSnatch v1.4.8 dynamic harness — runs the site's own init.min.js +
// ajax.min.js (their real crypto pipeline) inside a Node vm with a browser
// shim, then drives the API flow end-to-end and dumps raw responses.
//
// Usage: node harness.cjs <command> [args...]
//   init                — api/init bootstrap (prints snatchToken etc.)
//   search <keyword>    — api/search
//   anime <id>          — api/anime
//   eps <id>            — api/loadEPs (needs init)
//   svs <id> <ep>       — api/loadSVs (needs init)

const fs = require('fs');
const vm = require('vm');
const { execFileSync } = require('child_process');
const { URL } = require('url');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const ORIGIN = process.env.ANISNATCH_ORIGIN || 'https://anisnatch.to';
const ASSET_DIR = '/tmp/anisnatch';
const COOKIE_JAR = '/tmp/anisnatch/cookies.txt';

// ---------------------------------------------------------------- https helper (curl-backed: Node TLS fingerprint is CF-challenged)
function req(urlStr, { method = 'GET', headers = {}, body = null } = {}) {
  const hdrTmp = '/tmp/anisnatch/.hdrs';
  const bodyTmp = '/tmp/anisnatch/.body';
  const args = [
    '-sS', '--max-time', '60', '-L', '--max-redirs', '5',
    '-A', UA,
    '-D', hdrTmp,
    '-b', COOKIE_JAR, '-c', COOKIE_JAR,
    '-H', 'Accept: */*',
    '-H', 'Accept-Language: en-US,en;q=0.9',
    '-H', 'Origin: ' + ORIGIN,
    '-H', 'Referer: ' + ORIGIN + '/',
  ];
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === 'user-agent') continue;
    args.push('-H', k + ': ' + v);
  }
  if (body !== null && body !== undefined) args.push('--data-binary', body);
  args.push('--output', bodyTmp, urlStr);
  execFileSync('curl', args, { timeout: 90000, maxBuffer: 64 * 1024 * 1024 });
  const hdrText = fs.readFileSync(hdrTmp, 'utf8');
  const buf = fs.readFileSync(bodyTmp);
  // last status line wins (redirects)
  const statusBlocks = hdrText.split(/\r?\n(?=HTTP\/)/);
  const last = statusBlocks[statusBlocks.length - 1] || hdrText;
  const status = parseInt((last.match(/HTTP\/[\d.]+\s+(\d+)/) || [])[1] || '0', 10);
  const respHeaders = {};
  for (const line of last.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9-]+):\s*(.*)$/);
    if (m) respHeaders[m[1].toLowerCase()] = m[2];
  }
  if (hdrText.match(/cf-mitigated:\s*challenge/i)) throw new Error('cloudflare challenge on ' + urlStr);
  return {
    status,
    headers: respHeaders,
    buffer: buf,
    text: () => buf.toString('utf8'),
  };
}

// ---------------------------------------------------------------- bootstrap page
async function fetchBootPage() {
  const res = await req(ORIGIN + '/', { headers: { Accept: 'text/html' } });
  const html = res.text();
  const token = (html.match(/<meta name="token" content="([^"]+)"/) || [])[1];
  const configToken = (html.match(/configToken = '([^']+)'/) || [])[1];
  const serverTime = (html.match(/serverTime = (\d+)/) || [])[1];
  const version = (html.match(/version = '([^']+)'/) || [])[1];
  const dlServer = (html.match(/dlServer = '([^']+)'/) || [])[1];
  if (!token || !configToken) throw new Error('boot page parse failed');
  return { html, token, configToken, serverTime, version, dlServer };
}

// ---------------------------------------------------------------- XHR shim
class XHRShim {
  constructor() {
    this.readyState = 0; this.status = 0; this.response = null;
    this.responseText = ''; this.responseType = ''; this.timeout = 0;
    this.onload = null; this.onerror = null; this.ontimeout = null;
    this._headers = {}; this._method = 'GET'; this._url = ''; this._async = true;
    this.onreadystatechange = null;
  }
  open(method, url, async) { this._method = method; this._url = url; this._async = async; }
  setRequestHeader(k, v) { this._headers[k] = v; }
  getResponseHeader(k) {
    const v = this._respHeaders && this._respHeaders[String(k).toLowerCase()];
    return v === undefined ? null : v;
  }
  abort() { if (this._ctrl) this._ctrl.abort(); }
  send(body) {
    try {
      const res = req(this._url, { method: this._method, headers: this._headers, body: body === undefined ? null : body });
      this._respHeaders = res.headers;
      this.status = res.status;
      this.response = res.buffer;
      this.responseText = res.text();
      this.readyState = 4;
      if (this.onload) this.onload();
    } catch (e) {
      this.readyState = 4;
      if (this.onerror) this.onerror(e);
    }
  }
}

// ---------------------------------------------------------------- sandbox
function makeSandbox(boot) {
  const sandbox = {
    console,
    JSON, Math, Date, parseInt, parseFloat, isNaN, encodeURIComponent, decodeURIComponent,
    setTimeout, clearTimeout, setInterval, clearInterval,
    Promise, Uint8Array, Object, Array, String, Number, Error, RegExp, TextDecoder,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    navigator: { onLine: true, userAgent: UA },
    XMLHttpRequest: XHRShim,
    AbortController,
    document: {
      querySelector: (sel) => {
        if (String(sel).includes('meta[name="token"]')) return { content: boot.token };
        return { content: '', style: {}, appendChild() {}, innerHTML: '', addEventListener() {}, attr() {} };
      },
      querySelectorAll: () => [],
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {} }),
      addEventListener() {}, head: { appendChild() {} }, body: { appendChild() {}, innerHTML: '' },
    },
    window: null,
    localStorage: {
      _s: {},
      getItem(k) { return this._s[k] ?? null; },
      setItem(k, v) { this._s[k] = String(v); },
      removeItem(k) { delete this._s[k]; },
    },
    location: { href: ORIGIN + '/', pathname: '/', search: '', hash: '', origin: ORIGIN },
    history: { pushState() {}, replaceState() {}, back() {} },
    addEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  return sandbox;
}

// ---------------------------------------------------------------- context setup
async function makeContext() {
  const boot = await fetchBootPage();
  const ctx = makeSandbox(boot);
  vm.createContext(ctx);

  const pakoSrc = fs.readFileSync(ASSET_DIR + '/pako.min.js', 'utf8');
  const initSrc = fs.readFileSync(ASSET_DIR + '/init.min.js', 'utf8');
  const ajaxSrc = fs.readFileSync(ASSET_DIR + '/ajax.min.js', 'utf8');

  // Feed the page globals exactly as the real page does.
  const pageGlobals = `
    var domain = ${JSON.stringify(ORIGIN + '/')};
    var dlServer = ${JSON.stringify(boot.dlServer)};
    var version = ${JSON.stringify(boot.version)};
    var siteName = 'AniSnatch';
    var configToken = ${JSON.stringify(boot.configToken)};
    var serverTime = ${parseInt(boot.serverTime, 10)};
    var alClientID = 43966;
    var adsConfig = {};
  `;
  vm.runInContext(pageGlobals, ctx);
  vm.runInContext(pakoSrc, ctx, { timeout: 15000 });
  vm.runInContext(initSrc, ctx, { timeout: 15000 });

  const cfg = vm.runInContext('JSON.stringify(window.AniSnatchConfig)', ctx);
  console.error('[harness] AniSnatchConfig =', cfg);

  vm.runInContext(ajaxSrc, ctx, { timeout: 15000 });

  const probe = vm.runInContext('typeof xhrAjax', ctx);
  if (probe !== 'function') throw new Error('xhrAjax not available: ' + probe);
  console.error('[harness] xhrAjax ready; marker/alphabet extracted from configToken');
  return { ctx, boot };
}

async function call(ctx, url, payloadObj) {
  const script = `
    (function(){
      return new Promise(function(resolve, reject){
        var r = xhrAjax(${JSON.stringify(url)}, ${JSON.stringify(JSON.stringify(payloadObj))});
        r.promise.then(function(d){ resolve(JSON.stringify({ok:true, data:d})); },
                       function(e){ resolve(JSON.stringify({ok:false, err:String(e && e.message || e)})); });
      });
    })()
  `;
  const out = await vm.runInContext(script, ctx, { timeout: 120000 });
  return JSON.parse(out);
}

// ---------------------------------------------------------------- commands
async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const { ctx } = await makeContext();
  const dump = (label, r) => {
    console.log('===== ' + label + ' =====');
    console.log(JSON.stringify(r, null, 2).slice(0, 12000));
  };

  if (cmd === 'init') {
    dump('api/init', await call(ctx, ORIGIN + '/api/init', { token: null }));
  } else if (cmd === 'init-save') {
    const r = await call(ctx, ORIGIN + '/api/init', { token: null });
    if (r.ok && r.data.success && r.data.token) {
      fs.writeFileSync('/tmp/anisnatch/snatch_token.txt', r.data.token);
      console.error('[harness] saved snatchToken -> /tmp/anisnatch/snatch_token.txt');
    } else {
      console.error('[harness] init failed', JSON.stringify(r).slice(0, 200));
      process.exit(3);
    }
  } else if (cmd === 'search') {
    dump('api/search', await call(ctx, ORIGIN + '/api/search', { keyword: args[0] || 'Frieren', page: 1 }));
  } else if (cmd === 'anime') {
    dump('api/anime', await call(ctx, ORIGIN + '/api/anime', { id: parseInt(args[0], 10), user: null }));
  } else if (cmd === 'eps') {
    const init = await call(ctx, ORIGIN + '/api/init', { token: null });
    const tok = init.ok && init.data.success ? init.data.token : null;
    console.error('[harness] snatchToken =', tok ? tok.slice(0, 8) + '...' : tok);
    dump('api/loadEPs', await call(ctx, ORIGIN + '/api/loadEPs', { id: parseInt(args[0], 10), token: tok }));
  } else if (cmd === 'svs') {
    const init = await call(ctx, ORIGIN + '/api/init', { token: null });
    const tok = init.ok && init.data.success ? init.data.token : null;
    console.error('[harness] snatchToken =', tok ? tok.slice(0, 8) + '...' : tok);
    dump('api/loadSVs', await call(ctx, ORIGIN + '/api/loadSVs', { id: parseInt(args[0], 10), ep: parseInt(args[1] || '1', 10), token: tok }));
  } else if (cmd === 'full') {
    // init -> search -> anime -> loadEPs -> loadSVs, full chain dump
    const chain = {};
    chain.init = await call(ctx, ORIGIN + '/api/init', { token: null });
    const tok = chain.init.ok && chain.init.data.success ? chain.init.data.token : null;
    chain.search = await call(ctx, ORIGIN + '/api/search', { keyword: args[0] || 'Frieren', page: 1 });
    let animeId = null;
    try {
      const d = chain.search.data.data || chain.search.data;
      const arr = Array.isArray(d) ? d : (d.results || d.list || d.anime || []);
      animeId = arr && arr[0] && (arr[0].id ?? arr[0].anime_id ?? arr[0].ani_id) || null;
    } catch (e) { console.error('[harness] id extraction failed:', e.message); }
    console.error('[harness] picked animeId =', animeId);
    if (animeId) {
      chain.anime = await call(ctx, ORIGIN + '/api/anime', { id: animeId, user: null });
      chain.loadEPs = await call(ctx, ORIGIN + '/api/loadEPs', { id: animeId, token: tok });
      chain.loadSVs = await call(ctx, ORIGIN + '/api/loadSVs', { id: animeId, ep: 1, token: tok });
    }
    console.log(JSON.stringify(chain, null, 2));
  } else {
    console.error('unknown command', cmd);
    process.exit(1);
  }
}

main().catch((e) => { console.error('[harness] FATAL', e); process.exit(1); });
