import { gotScraping } from 'got-scraping';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ALPHA = 'RB0fpH8ZEyVLkv7c2i6MAJ5u3IKFDxlS1NTsnGaqmXYdUrtzjwObCgQP94hoeW+/=';
const Fu = new Uint8Array(256);
for (let i = 0; i < ALPHA.length; i++) Fu[ALPHA.charCodeAt(i)] = i;
const zF = s => { const e = s.length, t = new Uint8Array(e); let n = 0;
  for (let a = 0; a < e; a += 4) { const l = a < e ? Fu[s.charCodeAt(a)] : 64, u = a + 1 < e ? Fu[s.charCodeAt(a + 1)] : 64, d = a + 2 < e ? Fu[s.charCodeAt(a + 2)] : 64, h = a + 3 < e ? Fu[s.charCodeAt(a + 3)] : 64;
    t[n++] = l << 2 | u >> 4; if (d !== 64) t[n++] = (u & 15) << 4 | d >> 2; if (h !== 64) t[n++] = (d & 3) << 6 | h; }
  return Buffer.from(t.subarray(0, n)).toString('utf-8'); };
const g = (url, hdr = {}) => gotScraping({ url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, headers: hdr, throwHttpErrors: false, timeout: { request: 25000 } });

// 1) vidnest master playability
const res = await g('https://new.vidnest.fun/hianime/anime/154587/1/sub', { Referer: 'https://vidnest.fun/', Accept: 'application/json' });
const d = JSON.parse(zF(JSON.parse(String(res.body)).data));
const master = d.sources[0].url;
console.log('master:', master.slice(0, 90));
const m1 = await g(master, { Referer: 'https://megap.shiora.top/' });
console.log('master fetch:', m1.statusCode, String(m1.body).slice(0, 80).replace(/\n/g, ' | '));
const child = String(m1.body).match(/https?:\/\/[^\s"']+\.m3u8[^\s"']*/);
if (child) { const c1 = await g(child[0], { Referer: 'https://megap.shiora.top/' }); console.log('child fetch:', c1.statusCode, String(c1.body).slice(0, 80).replace(/\n/g, ' | ')); }
// subtitle fetch test
const sub = d.tracks.find(t => /en/i.test(t.label || ''));
if (sub) { const s1 = await g(sub.file, { Referer: 'https://vidnest.fun/' }); console.log('subtitle fetch:', s1.statusCode, String(s1.body).slice(0, 60).replace(/\n/g, ' | ')); }
await sleep(1500);
// 2) megaplay secondary flow
const mp = await g('https://megaplay.buzz/stream/ani/154587/1/sub', { Referer: 'https://megaplay.buzz/' });
const html = String(mp.body || '');
console.log('\nmegaplay page:', mp.statusCode, html.length);
const did = html.match(/id=["']megaplay-player["'][^>]*data-id=["'](\d+)["']/i) || html.match(/data-id=["'](\d+)["']/i);
console.log('data-id:', did && did[1]);
const ifr = html.match(/<iframe[^>]*src=["']([^"']+)["']/i);
console.log('iframe:', ifr && ifr[1]);
