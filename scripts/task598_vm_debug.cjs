// Task 598 — debug the VM challenge capture: record ALL fetch calls.
const fs = require('fs');
const path = require('path');
const nodeVM = require('vm');

const BASE = 'https://anisnatch.cz';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Mirrors runChallengeInVM's sandbox, but records every fetch call.
function runDebug(sjBody, inlineScript, { snatchToken = null, animeId = 0 } = {}) {
  const _els = new Map();
  const elStub = (id) => { if (!_els.has(id)) _els.set(id, { id, innerHTML: '', textContent: '', hidden: true, classList: { add() { }, remove() { }, contains: () => false }, addEventListener() { }, setAttribute() { }, style: {}, getContext: (t) => ctxStub(), toDataURL: () => dataURI, width: 300, height: 150 }); return _els.get(id); };
  const ctxStub = () => new Proxy({ measureText: () => ({ width: 10 }), getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }), createLinearGradient: () => ({ addColorStop() { } }), createRadialGradient: () => ({ addColorStop() { } }), createPattern: () => ({}), canvas: null }, { get: (t, k) => (k in t ? t[k] : (typeof k === 'string' ? () => { } : undefined)), set: () => true });
  const dataURI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

  const navProps = { userAgent: UA, appVersion: '5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', platform: 'Win32', vendor: 'Google Inc.', vendorSub: '', productSub: '20030107', product: 'Gecko', appName: 'Netscape', appCodeName: 'Mozilla', language: 'en-US', languages: ['en-US', 'en'], hardwareConcurrency: 8, deviceMemory: 8, maxTouchPoints: 0, cookieEnabled: true, pdfViewerEnabled: true, onLine: true, webdriver: false, mediaDevices: {}, serviceWorker: {}, geolocation: {}, sendBeacon: () => true };
  const screenProps = { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, screenX: 0, screenY: 0, colorDepth: 24, pixelDepth: 24, orientation: { type: 'landscape-primary', angle: 0 } };
  const listeners = {}; const addL = (t, f) => { (listeners[t] = listeners[t] || []).push(f); }; const winTarget = { innerWidth: 772, innerHeight: 432, outerWidth: 1550, outerHeight: 830, screenX: 0, screenY: 0, devicePixelRatio: 1, onLine: true, fetch: () => { }, WebSocket: function () { }, Worker: function () { }, WebAssembly: {}, ResizeObserver: function () { }, MutationObserver: function () { }, Promise, indexedDB: {}, crypto: require('crypto').webcrypto, location: { href: BASE + '/video/', pathname: '/video/', reload() { } }, addEventListener: addL, removeEventListener: () => { }, dispatchEvent: () => true, postMessage: () => { }, requestAnimationFrame: (f) => setTimeout(() => f(Date.now()), 16), getComputedStyle: () => new Proxy({ getPropertyValue: () => '' }, { get: (t, k) => (k === 'getPropertyValue' ? t.getPropertyValue : () => '') }), performance: { now: () => Date.now() }, history: { pushState() { }, replaceState() { }, state: null, length: 1 }, Image: function () { this.onload = null; this.onerror = null; Object.defineProperty(this, 'src', { set(v) { this._src = v; setTimeout(() => this.onload && this.onload(), 5); } }); } };
  const docProps = { doctype: { name: 'html' }, characterSet: 'UTF-8', compatMode: 'CSS1Compat', visibilityState: 'visible', hidden: false, name: '', contentType: 'text/html', referrer: BASE + '/home', getElementById: elStub, querySelector: elStub, createElement: elStub };
  const sandbox = {
    navigator: new Proxy(navProps, { has: () => true, get: (t, k) => (k in t ? t[k] : undefined) }),
    screen: new Proxy(screenProps, { has: () => true, get: (t, k) => (k in t ? t[k] : undefined) }),
    document: new Proxy(docProps, { has: () => true, get: (t, k) => (k in t ? t[k] : undefined) }),
    matchMedia: (q) => ({ matches: /hover: hover|pointer: fine/.test(q) ? true : /pointer: coarse|reduced-motion/.test(q) ? false : /dark/.test(q) ? true : false, media: q }),
    Intl, Date, Math, JSON, Object, Array, String, Number, parseInt, Uint8Array, setTimeout, clearTimeout,
    location: winTarget.location,
  };
  sandbox.window = new Proxy(winTarget, { has: (t, k) => (k in t) || (k in sandbox), get: (t, k) => { if (k in t) return t[k]; if (k in sandbox) return sandbox[k]; return undefined; }, set: (t, k, v) => { t[k] = v; return true; } });
  sandbox.self = sandbox.window;
  const parentStub = { snatchToken, getAnimeId: () => animeId, isMobile: () => false, getFullscreenData: () => false };
  sandbox.parent = parentStub;
  sandbox.top = parentStub;
  sandbox.globalThis = sandbox.window;
  sandbox.Image = winTarget.Image;
  const calls = [];
  sandbox.fetch = async (url, opts) => {
    calls.push({ url: String(url), hasOpts: opts !== undefined, method: opts && opts.method, bodyLen: opts && opts.body ? String(opts.body).length : 0 });
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };
  nodeVM.createContext(sandbox);
  const errs = [];
  try { nodeVM.runInContext(sjBody, sandbox, { timeout: 5000 }); } catch (e) { errs.push('sjBody: ' + e.message); }
  const snatchName = winTarget.__snatch;
  console.log('__snatch name:', String(snatchName).slice(0, 40), '| resolved:', typeof (typeof snatchName === 'string' && winTarget[snatchName] ? winTarget[snatchName] : snatchName));
  try { nodeVM.runInContext(inlineScript, sandbox, { timeout: 5000 }); } catch (e) { errs.push('inline: ' + e.message); }
  // dispatch window listeners (load/DOMContentLoaded) like a real browser
  const ev = { type: 'load', target: sandbox.window };
  for (const f of (listeners['load'] || [])) { try { f(ev); } catch (e) { errs.push('load-h: ' + e.message); } }
  for (const f of (listeners['DOMContentLoaded'] || [])) { try { f(ev); } catch (e) { errs.push('dcl-h: ' + e.message); } }
  return { calls, errs, sandbox, els: _els, listeners };
}

(async () => {
  const sj = fs.readFileSync('/tmp/session_new.js', 'utf8');
  const files = fs.readdirSync('/tmp').filter(f => /^anisnatch_inline_[0-9a-f]{8}\.js$/.test(f));
  for (const f of files) {
    const inline = fs.readFileSync('/tmp/' + f, 'utf8');
    const r = runDebug(sj, inline, { snatchToken: 'testtoken', animeId: 52991 });
    await new Promise(res => setTimeout(res, 2500));
    for (const [id, el] of r.els) if (el.textContent || el.innerHTML) console.log('   el[' + id + '] text:', String(el.textContent || el.innerHTML).slice(0, 120));
    const post = r.calls.find(c => c.hasOpts && c.method === 'POST');
    console.log(f.padEnd(36), 'len:', String(inline.length).padStart(6), '| errors:', JSON.stringify(r.errs).slice(0, 90), '| POST:', post ? post.url.slice(0, 30) + ' bodyLen=' + post.bodyLen : 'NONE', '| calls:', r.calls.length);
  }
})();
