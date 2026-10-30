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
async function vidnest(id, ep, cat, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const res = await g(`https://new.vidnest.fun/hianime/anime/${id}/${ep}/${cat}`, { Referer: 'https://vidnest.fun/', Accept: 'application/json, text/javascript, */*; q=0.01' });
    const body = String(res.body || '');
    if (res.statusCode === 200 && body.includes('"data"')) {
      try { const j = JSON.parse(body); const dec = j.encrypted ? zF(j.data) : j.data; const d = JSON.parse(dec);
        if ((d.sources || []).length) return d;
      } catch {}
    }
    console.log(`  try${i + 1}: status=${res.statusCode} len=${body.length} head=${body.slice(0, 80)}`);
    await sleep(3000 + i * 2000);
  }
  return null;
}
const d = await vidnest(154587, 1, 'sub');
console.log('vidnest sub:', d ? `OK sources=${d.sources.length} tracks=${(d.tracks || []).length}` : 'FAILED');
if (d) {
  const master = d.sources[0].url || d.sources[0].file;
  console.log('master:', master.slice(0, 95));
  const m1 = await g(master, { Referer: 'https://megap.shiora.top/' });
  console.log('master fetch:', m1.statusCode, String(m1.body).slice(0, 70).replace(/\n/g, ' | '));
  const child = String(m1.body).match(/https?:\/\/[^\s"']+\.m3u8[^\s"']*/);
  if (child) { const c1 = await g(child[0], { Referer: 'https://megap.shiora.top/' }); console.log('child:', c1.statusCode, String(c1.body).slice(0, 70).replace(/\n/g, ' | ')); }
  const sub = (d.tracks || []).find(t => /en/i.test(t.label || ''));
  if (sub) { const s1 = await g(sub.file, { Referer: 'https://vidnest.fun/' }); console.log('subtitle:', s1.statusCode, String(s1.body).slice(0, 55).replace(/\n/g, ' | ')); }
}
await sleep(2000);
const dd = await vidnest(154587, 1, 'dub');
console.log('vidnest dub:', dd ? `OK sources=${dd.sources.length}` : 'FAILED');
if (dd) console.log('  dub master:', String(dd.sources[0].url || dd.sources[0].file).slice(0, 95));
