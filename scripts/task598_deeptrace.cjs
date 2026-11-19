// Task 598 — deep-trace ONE big challenge variant.
const fs = require('fs');
const nodeVM = require('vm');
const BASE = 'https://anisnatch.cz';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const inline = fs.readFileSync('/tmp/anisnatch_inline_traced.js', 'utf8');
const sj = fs.readFileSync('/tmp/session_new.js', 'utf8');

const log = [];
const P = (m) => log.push(m);

const elStub = (id) => {
  const el = {
    id, innerHTML: '', textContent: '', hidden: true, style: {},
    _textSet(v) { P(`el[${id}].text = ${String(v).slice(0, 80)}`); el.textContent = v; },
    classList: { add: (c) => P(`el[${id}].classList.add(${c})`), remove: (c) => P(`el[${id}].classList.remove(${c})`), contains: () => false },
    setAttribute: () => { },
    getContext: () => new Proxy({ measureText: () => ({ width: 10 }), getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }), createLinearGradient: () => ({ addColorStop() { } }), createRadialGradient: () => ({ addColorStop() { } }) }, { get: (t, k) => (k in t ? t[k] : () => { }), set: () => true }),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 150 }),
    _handlers: {},
    addEventListener: function (t, f) { P(`el[${id}].on(${t})`); (this._handlers[t] = this._handlers[t] || []).push(f); },
    dispatch: function (t, ev) { for (const f of (this._handlers[t] || [])) { try { f(ev); } catch (e) { P(`el[${id}] ${t}-handler err: ${e.message}`); } } },
    toDataURL: () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    width: 300, height: 150,
  };
  Object.defineProperty(el, 'textContent', { get() { return el._tc || ''; }, set(v) { el._textSet(v); el._tc = v; } });
  Object.defineProperty(el, 'hidden', { get() { return el._h; }, set(v) { P(`el[${id}].hidden=${v}`); el._h = v; } });
  return el;
};
const els = new Map();
const getEl = (id) => { if (!els.has(id)) els.set(id, elStub(id)); return els.get(id); };

const navProps = { userAgent: UA, appVersion: '5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', platform: 'Win32', vendor: 'Google Inc.', vendorSub: '', productSub: '20030107', product: 'Gecko', appName: 'Netscape', appCodeName: 'Mozilla', language: 'en-US', languages: ['en-US', 'en'], hardwareConcurrency: 8, deviceMemory: 8, maxTouchPoints: 0, cookieEnabled: true, pdfViewerEnabled: true, onLine: true, webdriver: false, mediaDevices: {}, serviceWorker: {}, geolocation: {}, sendBeacon: () => true };
const screenProps = { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, screenX: 0, screenY: 0, colorDepth: 24, pixelDepth: 24, orientation: { type: 'landscape-primary', angle: 0 } };
const listeners = {};
const winTarget = {
  innerWidth: 772, innerHeight: 432, outerWidth: 1550, outerHeight: 830, screenX: 0, screenY: 0, devicePixelRatio: 1, onLine: true,
  fetch: () => { }, WebSocket: function () { }, Worker: function () { }, WebAssembly: {}, ResizeObserver: function () { }, MutationObserver: function () { }, Promise, indexedDB: {},
  crypto: require('crypto').webcrypto,
  location: { href: BASE + '/video/', pathname: '/video/', reload: () => P('location.reload()') },
  addEventListener: (t, f) => { P(`window.on(${t})`); (listeners[t] = listeners[t] || []).push(f); },
  removeEventListener: () => { }, dispatchEvent: () => true, postMessage: () => { },
  requestAnimationFrame: (f) => setTimeout(() => f(Date.now()), 16),
  Image: function () { this.onload = null; this.onerror = null; Object.defineProperty(this, 'src', { set(v) { this._src = v; setTimeout(() => this.onload && this.onload(), 2); } }); },
};
const docProps = { doctype: { name: 'html' }, characterSet: 'UTF-8', compatMode: 'CSS1Compat', visibilityState: 'visible', hidden: false, name: '', contentType: 'text/html', referrer: BASE + '/home', getElementById: getEl, querySelector: getEl, createElement: getEl };
const sandbox = {
  navigator: new Proxy(navProps, { has: () => true, get: (t, k) => (k in t ? t[k] : undefined) }),
  screen: new Proxy(screenProps, { has: () => true, get: (t, k) => (k in t ? t[k] : undefined) }),
  document: new Proxy(docProps, { has: () => true, get: (t, k) => (k in t ? t[k] : undefined) }),
  matchMedia: (q) => ({ matches: /hover: hover|pointer: fine/.test(q) ? true : /pointer: coarse|reduced-motion/.test(q) ? false : /dark/.test(q) ? true : false, media: q }),
  Intl, Date, Math, JSON, Object, Array, String, Number, parseInt, Uint8Array, Uint8ClampedArray, setTimeout, clearTimeout,
  location: winTarget.location,
  console: { log: (...a) => P('vm.console: ' + a.join(' ').slice(0, 100)), error: (...a) => P('vm.console: ' + a.join(' ').slice(0, 100)) },
};
sandbox.window = new Proxy(winTarget, { has: (t, k) => (k in t) || (k in sandbox), get: (t, k) => { if (k in t) return t[k]; if (k in sandbox) return sandbox[k]; return undefined; }, set: (t, k, v) => { t[k] = v; return true; } });
sandbox.self = sandbox.window;
const parentStub = { snatchToken: 'testtoken', getAnimeId: () => 52991, isMobile: () => false, getFullscreenData: () => false };
sandbox.parent = parentStub;
sandbox.top = parentStub;
sandbox.globalThis = sandbox.window;
sandbox.Image = winTarget.Image;
sandbox.fetch = async (url, opts) => { P(`FETCH url=${String(url).slice(0, 40)} method=${opts && opts.method} bodyLen=${opts && opts.body ? String(opts.body).length : 0}`); return { ok: true, status: 200, json: async () => ({ success: true }) }; };
nodeVM.createContext(sandbox);

P('--- run session.js ---');
nodeVM.runInContext(sj, sandbox, { timeout: 5000 });
P('--- run inline (sync) ---');
try { nodeVM.runInContext(inline, sandbox, { timeout: 5000 }); } catch (e) { P('inline SYNC ERROR: ' + e.message + ' @ ' + String(e.stack || '').split('\n')[1] || ''); }
P('--- dispatch window load ---');
for (const f of (listeners['load'] || [])) { try { f({ type: 'load', target: sandbox.window }); } catch (e) { P('load-h err: ' + e.message); } }
P('--- load dispatched, waiting timers ---');
setTimeout(() => {
  const canvasEl = els.get('canvas');
  if (!canvasEl) { P('NO canvas el'); return; }
  P('placedItems visible? dispatching click at 60,140');
  canvasEl.dispatch('click', { clientX: 60, clientY: 140, target: canvasEl });
  P('--- click dispatched, waiting POST ---');
}, 800);
process.on('uncaughtException', (e) => { console.log('UNCAUGHT: ' + e.message); });
process.on('unhandledRejection', (e) => { console.log('UNHANDLED: ' + (e && e.message || e)); });
setTimeout(() => {
  P('--- after 3s wait ---');
  for (const l of log) console.log('  ' + l);
  process.exit(0);
}, 3500);
