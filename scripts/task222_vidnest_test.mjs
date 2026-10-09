import { gotScraping } from 'got-scraping';
const r = await gotScraping({ url: 'https://embed.cinelite.wtf/assets/index-KiuHkZyT.js', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 30000 } });
const js = String(r.body || '');
const sm = js.match(/sE\s*=\s*[`"']([^`"'"\\]{60,80})[`"']/);
if (!sm) { console.log('sE not found'); process.exit(1); }
const ALPHA = sm[1];
console.log('alphabet:', ALPHA, `(${ALPHA.length})`);
function zF(str) {
  const STD = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let norm = '';
  for (const ch of str) { const i = ALPHA.indexOf(ch); norm += i >= 0 ? STD[i] : (ch === '=' ? '=' : ch); }
  try { return JSON.parse(Buffer.from(norm, 'base64').toString('utf-8')); } catch { return null; }
}
const res = await gotScraping({ url: 'https://new.vidnest.fun/hianime/anime/154587/1/sub', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, headers: { Referer: 'https://vidnest.fun/', Accept: 'application/json' }, throwHttpErrors: false, timeout: { request: 25000 } });
const j = JSON.parse(String(res.body));
console.log('encrypted:', j.encrypted, 'keys:', Object.keys(j));
const d = j.encrypted ? zF(j.data) : j.data;
console.log('decoded keys:', d && Object.keys(d));
if (d) {
  console.log(JSON.stringify(d).slice(0, 500));
  if (d.sources) for (const s of d.sources.slice(0, 4)) console.log('SOURCE:', s.quality || s.label, (s.url || s.file || '').slice(0, 110));
  if (d.subtitles) console.log('SUBS:', d.subtitles.length, d.subtitles.slice(0, 4).map(s => s.label || s.lang).join(','));
}
