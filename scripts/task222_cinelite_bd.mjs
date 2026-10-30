import { gotScraping } from 'got-scraping';
const r = await gotScraping({ url: 'https://embed.cinelite.wtf/assets/index-KiuHkZyT.js', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 30000 } });
const js = String(r.body || '');
const m = js.match(/[,;\s]bd\s*=\s*["'`]([^"'`]+)["'`]/);
console.log('bd =', m && m[1]);
const cg = js.indexOf('async function Cg(');
if (cg >= 0) console.log('Cg:\n', js.slice(cg, cg + 700).replace(/\s+/g, ' '));
