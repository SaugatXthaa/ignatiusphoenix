// Instrument what session.js actually READS from window/navigator/screen/document
// (Task 573 RE): every property access logged, so the Chrome stub can be made
// byte-plausible instead of guessed.
const fs = require('fs');
const vm = require('vm');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sjBody = fs.readFileSync(__dirname + '/last_session.js', 'utf8');

function tracer(name) {
  const reads = new Map();
  const target = {};
  return { reads, proxy: new Proxy(target, {
    has: () => true,
    get: (t, k) => { if (typeof k === 'string') reads.set(k, t[k]); return t[k]; },
    set: (t, k, v) => { t[k] = v; return true; },
  }), target, name };
}
const nav = tracer('navigator'), scr = tracer('screen'), doc = tracer('document'), win = tracer('window');
const matchMediaQueries = [];
const sandbox = {
  navigator: nav.proxy, screen: scr.proxy, document: doc.proxy,
  matchMedia: (q) => { matchMediaQueries.push(q); return { matches: false, media: q }; },
  Intl, Date, Math, JSON, Object, Array, String, Number, parseInt, Uint8Array, setTimeout, clearTimeout,
  location: { href: 'https://anisnatch.cz/video/x', pathname: '/video/x' },
  crypto: require('crypto').webcrypto,
  Promise,
};
sandbox.window = win.proxy;
sandbox.self = win.proxy; sandbox.top = win.proxy; sandbox.parent = win.proxy; sandbox.globalThis = win.proxy;
vm.createContext(sandbox);
try { vm.runInContext(sjBody, sandbox, { timeout: 5000 }); } catch (e) { console.log('VM ERR:', e.message); }
const fp = win.target.__snatch && typeof win.target.__snatch === 'string' ? win.target[win.target.__snatch] : win.target.__snatch;
console.log('fp fields:', fp ? Object.keys(fp).length : 0);
console.log('\n=== navigator reads (value at read time) ===');
for (const [k, v] of nav.reads) console.log(`navigator.${k} = ${JSON.stringify(v === undefined ? '<MISSING>' : v)}`);
console.log('\n=== screen reads ===');
for (const [k, v] of scr.reads) console.log(`screen.${k} = ${JSON.stringify(v === undefined ? '<MISSING>' : v)}`);
console.log('\n=== document reads ===');
for (const [k, v] of doc.reads) console.log(`document.${k} = ${JSON.stringify(v === undefined ? '<MISSING>' : v)}`);
console.log('\n=== window reads ===');
for (const [k, v] of win.reads) console.log(`window.${k} = ${typeof v === 'function' && v.name === '' ? '<captured fn>' : JSON.stringify(v === undefined ? '<MISSING>' : String(v))}`);
console.log('\n=== matchMedia queries ===', JSON.stringify(matchMediaQueries));
