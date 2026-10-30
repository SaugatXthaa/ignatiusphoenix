// Direct evaluation of core.bundle.js to extract the decrypted abyss stream URL
import fs from 'fs';
import vm from 'vm';
const bundle = fs.readFileSync('/tmp/ms_core_bundle.js', 'utf8');
const page = fs.readFileSync('/tmp/ms_abyss_YZd0QwdT.html', 'utf8');
const datasM = page.match(/const datas = "([^"]+)"/);
const data = JSON.parse(Buffer.from(datasM[1], 'base64').toString());
console.log('data:', JSON.stringify(data).slice(0, 220));

let soTrymResult = null;
// minimal DOM/window sandbox
const captured = { files: null, setupCfg: null, sources: [] };
const sandbox = {
  window: {},
  document: {
    getElementById: () => null, createElement: () => ({ style: {}, appendChild: () => {}, setAttribute: () => {}, addEventListener: () => {} }),
    body: { appendChild: () => {} }, head: { appendChild: () => {} }, addEventListener: () => {}, querySelector: () => null, querySelectorAll: () => [],
    cookie: '', write: () => {},
  },
  navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
  location: { hostname: 'abyssplayer.com', href: 'https://abyssplayer.com/Y_Zd0QwdT' },
  console, setTimeout, setInterval: () => 0, clearInterval: () => {}, fetch: async (u, o) => { console.log('sandbox fetch →', String(u).slice(0, 130)); return { ok: true, json: async () => ({}) }; },
  XMLHttpRequest: function () { this.open = () => {}; this.send = () => {}; this.setRequestHeader = () => {}; this.addEventListener = () => {}; },
  jwplayer: () => { const api = { setup: (cfg) => { captured.setupCfg = cfg; console.log('jwplayer.setup →', JSON.stringify(cfg).slice(0, 400)); }, on: () => api, play: () => {}, remove: () => {}, getState: () => 'idle' }; return api; },
  atob: (s) => Buffer.from(s, 'base64').toString('binary'), btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  Math, JSON, Date, Array, Object, String, Number, Promise, Uint8Array, TextEncoder, TextDecoder,
};
sandbox.window = sandbox;
sandbox.self = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
try {
  vm.runInContext(bundle, sandbox, { timeout: 15000 });
  console.log('bundle evaluated. typeof window.SoTrym:', typeof sandbox.SoTrym, typeof sandbox.window?.SoTrym);
} catch (e) { console.log('eval err:', e.message.slice(0, 300)); }
// find SoTrym
const soTrym = sandbox.SoTrym || sandbox.window?.SoTrym;
if (typeof soTrym === 'function') {
  try {
    const r = soTrym(data);
    console.log('SoTrym returned:', typeof r, String(r).slice(0, 300));
    await new Promise(res => setTimeout(res, 3000));
    console.log('after 3s — setupCfg:', JSON.stringify(captured.setupCfg).slice(0, 400));
  } catch (e) { console.log('SoTrym err:', e.message.slice(0, 300)); }
} else console.log('SoTrym not found on window — checking keys:', Object.keys(sandbox).filter(k => /trym|player|decrypt/i.test(k)));
