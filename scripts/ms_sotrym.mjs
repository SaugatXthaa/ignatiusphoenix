// Execute the real SoTrym player in a sandboxed DOM to capture the decrypted file URL
import { got } from 'got-scraping';
import { JSDOM } from 'jsdom';
import fs from 'fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const id = 'Y_Zd0QwdT';
const page = fs.readFileSync('/tmp/ms_abyss_YZd0QwdT.html', 'utf8');
const m = page.match(/const datas = "([^"]+)"/);
if (!m) { console.log('no datas'); process.exit(1); }
console.log('datas found:', m[1].slice(0, 60));
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'https://abyssplayer.com/' + id, runScripts: 'dangerously', pretendToBeVisual: true });
const { window } = dom;
// capture the loadScript URL + SoTrym call
window.SoTrym = (data) => { console.log('SoTrym CALLED with:', JSON.stringify(data).slice(0, 200)); };
// emulate fetch/XHR to the network endpoints — log them
const origFetch = window.fetch;
window.fetch = (u, opts) => { console.log('fetch →', String(u).slice(0, 140)); return Promise.resolve({ ok: false, json: () => Promise.resolve({}), status: 400 }); };
// try to eval the core bundle and the loadScript path
const bundleUrl = (page.match(/loadScript\("([^"]+)"/) || [])[1];
console.log('loadScript:', bundleUrl);
// Load core.bundle into the window
const b = await got('https://iamcdn.net/player-v2/core.bundle.js', { headers: { 'user-agent': UA, referer: 'https://abyssplayer.com/' }, throwHttpErrors: false, https: { rejectUnauthorized: false } });
// provide a jwplayer stub
window.jwplayer = () => new Proxy({ setup: () => {}, on: () => {}, play: () => {} }, { get: (t, k) => typeof t[k] !== 'undefined' ? t[k] : () => {} });
try {
  window.eval(b.body);
  console.log('bundle eval OK, window.SoTrym type:', typeof window.SoTrym);
  const data = JSON.parse(Buffer.from(m[1], 'base64').toString());
  console.log('data keys:', Object.keys(data));
  const r = window.SoTrym(data);
  console.log('SoTrym result:', typeof r, String(r).slice(0, 200));
} catch (e) { console.log('bundle eval err:', e.message.slice(0, 200)); }
