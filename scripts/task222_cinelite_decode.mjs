import { gotScraping } from 'got-scraping';
const r = await gotScraping({ url: 'https://embed.cinelite.wtf/assets/index-KiuHkZyT.js', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 30000 } });
const js = String(r.body || '');
// zF referenced as zF(u.data) — find its definition
let m = js.match(/(?:function zF\([^)]*\)|const zF\s*=\s*\(?[^)]*\)?\s*=>)[\s\S]{0,700}/);
if (m) console.log('zF def:\n', m[0].replace(/\s+/g, ' '));
else {
  // search assignments like zF=function or ,zF=(s
  const m2 = [...js.matchAll(/[,;\s](zF)\s*=/g)];
  console.log('zF assignments:', m2.length);
  for (const a of m2.slice(0, 3)) console.log(js.slice(a.index, a.index + 500).replace(/\s+/g, ' '));
}
// also check nearby vidnest call for how data is used after decode
const v = [...js.matchAll(/encrypted===!0[^;]{0,400}/g)];
if (v.length) console.log('\nusage:', v[0][0].replace(/\s+/g, ' '));
