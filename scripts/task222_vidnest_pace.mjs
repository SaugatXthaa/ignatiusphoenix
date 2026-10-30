import { gotScraping } from 'got-scraping';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ALPHA = 'RB0fpH8ZEyVLkv7c2i6MAJ5u3IKFDxlS1NTsnGaqmXYdUrtzjwObCgQP94hoeW+/=';
const Fu = new Uint8Array(256);
for (let i = 0; i < ALPHA.length; i++) Fu[ALPHA.charCodeAt(i)] = i;
function zF(s) {
  const e = s.length, t = new Uint8Array(e); let n = 0;
  for (let a = 0; a < e; a += 4) {
    const l = a < e ? Fu[s.charCodeAt(a)] : 64, u = a + 1 < e ? Fu[s.charCodeAt(a + 1)] : 64,
      d = a + 2 < e ? Fu[s.charCodeAt(a + 2)] : 64, h = a + 3 < e ? Fu[s.charCodeAt(a + 3)] : 64;
    t[n++] = l << 2 | u >> 4;
    if (d !== 64) t[n++] = (u & 15) << 4 | d >> 2;
    if (h !== 64) t[n++] = (d & 3) << 6 | h;
  }
  return Buffer.from(t.subarray(0, n)).toString('utf-8');
}
async function raw(id, ep, cat) {
  const res = await gotScraping({ url: `https://new.vidnest.fun/hianime/anime/${id}/${ep}/${cat}`, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, headers: { Referer: 'https://vidnest.fun/', Accept: 'application/json, text/javascript, */*; q=0.01' }, throwHttpErrors: false, timeout: { request: 25000 } });
  return { status: res.statusCode, body: String(res.body || '') };
}
const { status, body } = await raw(154587, 1, 'sub');
console.log('status:', status, 'len:', body.length, 'head:', body.slice(0, 120));
if (status === 200 && body.includes('"data"')) {
  const j = JSON.parse(body);
  const out = zF(j.data);
  console.log('decoded head:', out.slice(0, 160));
  try {
    const d = JSON.parse(out);
    console.log('success:', d.success, 'sources:', (d.sources || []).length, 'tracks:', (d.tracks || []).length);
    for (const s of (d.sources || [])) console.log('  src q=', s.quality, 'hls=', s.isHls, String(s.url || s.file).slice(0, 100));
    for (const t of (d.tracks || []).slice(0, 10)) console.log('  track:', t.kind, t.label, String(t.file || '').slice(0, 85));
  } catch (e) { console.log('parse fail', e.message); }
}
