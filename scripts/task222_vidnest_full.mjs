import { gotScraping } from 'got-scraping';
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
const g = (url) => gotScraping({ url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, headers: { Referer: 'https://vidnest.fun/', Accept: 'application/json' }, throwHttpErrors: false, timeout: { request: 25000 } });
async function probe(anilistId, ep, cat) {
  const res = await g(`https://new.vidnest.fun/hianime/anime/${anilistId}/${ep}/${cat}`);
  try { const j = JSON.parse(String(res.body)); const d = j.encrypted ? zF(j.data) : j.data; return d; } catch { return { error: String(res.body).slice(0, 120), status: res.statusCode }; }
}
// Frieren sub+dub, One Piece sub (anilist 21)
for (const [id, ep, cat] of [[154587, 1, 'sub'], [154587, 1, 'dub'], [21, 1, 'sub'], [21, 1, 'dub']]) {
  const d = await probe(id, ep, cat);
  console.log(`\n== anilist:${id} ep${ep} ${cat} — success=${d.success} error="${d.error}" sources=${(d.sources || []).length} tracks=${(d.tracks || []).length}`);
  for (const s of (d.sources || []).slice(0, 3)) console.log('   src:', s.quality || s.label, String(s.url || s.file).slice(0, 105), s.isHls ? '[hls]' : '');
  for (const t of (d.tracks || []).slice(0, 12)) console.log('   track:', t.kind || t.type, t.label, String(t.file || t.url).slice(0, 90));
}
// playability: fetch the master with Referer
const d = await probe(154587, 1, 'sub');
const u = d?.sources?.[0]?.url || d?.sources?.[0]?.file;
if (u) {
  const m = await gotScraping({ url: u, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, headers: { Referer: 'https://megap.shiora.top/' }, throwHttpErrors: false, timeout: { request: 20000 } });
  const body = String(m.body || '');
  console.log('\nmaster:', m.statusCode, body.slice(0, 120).replace(/\n/g, ' | '));
  const child = body.match(/https?:\/\/[^\s"']+\.m3u8[^\s"']*/);
  if (child) { const c = await gotScraping({ url: child[0], headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, headers: { Referer: 'https://megap.shiora.top/' }, throwHttpErrors: false, timeout: { request: 20000 } }); console.log('child:', c.statusCode, String(c.body).slice(0, 100).replace(/\n/g, ' | ')); }
}
