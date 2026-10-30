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
for (const [id, cat] of [[21, 'sub'], [21, 'dub'], [154587, 'dub']]) {
  await sleep(2500);
  try {
    const res = await g(`https://new.vidnest.fun/hianime/anime/${id}/1/${cat}`, { Referer: 'https://vidnest.fun/', Accept: 'application/json, text/javascript, */*; q=0.01' });
    const j = JSON.parse(String(res.body));
    const d = JSON.parse(zF(j.data));
    const src = (d.sources || [])[0] || {};
    const master = src.url || src.file;
    console.log(`anilist ${id} ${cat}: sources=${(d.sources || []).length} tracks=${(d.tracks || []).length} master=${String(master).slice(0, 70)}`);
    if (master) { const m = await g(master, { Referer: 'https://megaplay.buzz/' }); const b = String(m.body);
      console.log(`   master: ${m.statusCode} ${b.slice(0, 60).replace(/\n/g, ' | ')}`);
      const res2 = b.match(/RESOLUTION=(\d+x\d+)/); if (res2) console.log('   resolution:', res2[1]); }
  } catch (e) { console.log(`anilist ${id} ${cat}: ERR`, e.message.slice(0, 60)); }
}
