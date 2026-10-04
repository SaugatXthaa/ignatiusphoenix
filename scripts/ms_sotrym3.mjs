// Universal Proxy DOM stub so the obfuscated bundle loads; then call SoTrym
import fs from 'fs';
import vm from 'vm';
const bundle = fs.readFileSync('/tmp/ms_core_bundle.js', 'utf8');
const page = fs.readFileSync('/tmp/ms_abyss_YZd0QwdT.html', 'utf8');
const datasM = page.match(/const datas = "([^"]+)"/);
const raw64 = Buffer.from(datasM[1], 'base64');
const data = JSON.parse(raw64.toString('utf8'), { });

// make 'media' survive as latin1→binary string (it's binary in a JS string)
const latin = raw64.toString('latin1');
const data2 = JSON.parse(Buffer.from(datasM[1], 'base64').toString('utf8'));
data2.media = Buffer.from(datasM[1], 'base64').toString('latin1').length ? data2.media : data2.media;

const universalProxy = new Proxy(function () {}, {
  get: (t, k) => {
    if (k === Symbol.toPrimitive) return () => '';
    if (k === 'toString') return () => '';
    if (k === 'length') return 0;
    return universalProxy;
  },
  apply: () => universalProxy,
  construct: () => universalProxy,
});

const captured = { setup: [] };
const sandbox = {
  document: universalProxy, window: null, navigator: universalProxy, location: { hostname: 'abyssplayer.com', href: 'https://abyssplayer.com/Y_Zd0QwdT', pathname: '/Y_Zd0QwdT', protocol: 'https:' },
  console: { log: () => {}, warn: () => {}, error: () => {}, info: () => {}, debug: () => {} },
  setTimeout: () => 0, setInterval: () => 0, clearTimeout: () => {}, clearInterval: () => {},
  fetch: async (u) => { console.log('fetch →', String(u).slice(0, 140)); return { ok: true, status: 200, json: async () => ({}), text: async () => '' }; },
  XMLHttpRequest: universalProxy,
  jwplayer: () => ({ setup: (cfg) => { captured.setup.push(cfg); console.log('JWSETUP:', JSON.stringify(cfg).slice(0, 500)); }, on: () => {}, play: () => {}, remove: () => {}, getState: () => 'idle', getCurrentTime: () => 0 }),
  atob: (s) => Buffer.from(s, 'base64').toString('binary'), btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  CryptoJS: undefined,
};
sandbox.sessionStorage = universalProxy; sandbox.localStorage = universalProxy; sandbox.history = universalProxy; sandbox.screen = universalProxy; sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox; sandbox.top = sandbox; sandbox.parent = sandbox;
vm.createContext(sandbox);
try { vm.runInContext(bundle, sandbox, { timeout: 20000 }); console.log('bundle OK. SoTrym:', typeof sandbox.SoTrym); }
catch (e) { console.log('eval err:', e.message.slice(0, 250)); }
const so = sandbox.SoTrym || sandbox.window?.SoTrym;
if (typeof so === 'function') {
  try {
    so(data2);
    await new Promise(r => setTimeout(r, 4000));
    captured.setup.forEach((c, i) => console.log(`setup[${i}]:`, JSON.stringify(c).slice(0, 600)));
    if (!captured.setup.length) console.log('no setup call — likely fetch-based; check logs above');
  } catch (e) { console.log('SoTrym call err:', e.message.slice(0, 300)); }
}
