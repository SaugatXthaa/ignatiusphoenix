import { gotScraping } from 'got-scraping';
const r = await gotScraping({ url: 'https://embed.cinelite.wtf/assets/index-KiuHkZyT.js', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 30000 } });
const js = String(r.body || '');
const ALPHA = js.match(/sE\s*=\s*["'`]([^"'`]{50,90})["'`]/)[1];
const Fu = new Uint8Array(256);
for (let i = 0; i < ALPHA.length; i++) Fu[ALPHA.charCodeAt(i)] = i;

function zF(s) {
  const e = s.length, t = new Uint8Array(e); let n = 0;
  for (let a = 0; a < e; a += 4) {
    const l = a < e ? Fu[s.charCodeAt(a)] : 64,
      u = a + 1 < e ? Fu[s.charCodeAt(a + 1)] : 64,
      d = a + 2 < e ? Fu[s.charCodeAt(a + 2)] : 64,
      h = a + 3 < e ? Fu[s.charCodeAt(a + 3)] : 64;
    t[n++] = l << 2 | u >> 4;
    if (d !== 64) t[n++] = (u & 15) << 4 | d >> 2;
    if (h !== 64) t[n++] = (d & 3) << 6 | h;
  }
  return Buffer.from(t.subarray(0, n)).toString('utf-8');
}

const res = await gotScraping({ url: 'https://new.vidnest.fun/hianime/anime/154587/1/sub', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, headers: { Referer: 'https://vidnest.fun/', Accept: 'application/json' }, throwHttpErrors: false, timeout: { request: 25000 } });
const j = JSON.parse(String(res.body));
const out = zF(j.data);
console.log('first 200 chars:', out.slice(0, 200));
try { const d = JSON.parse(out); console.log('\nPARSED. keys:', Object.keys(d));
  for (const s of (d.sources || []).slice(0, 5)) console.log('SRC:', s.quality || s.label, '|', String(s.url || s.file).slice(0, 120));
  console.log('subs:', (d.subtitles || []).length);
} catch (e) { console.log('JSON parse fail:', e.message); }
