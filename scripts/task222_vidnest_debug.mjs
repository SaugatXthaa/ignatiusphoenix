import { gotScraping } from 'got-scraping';
const r = await gotScraping({ url: 'https://embed.cinelite.wtf/assets/index-KiuHkZyT.js', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 30000 } });
const js = String(r.body || '');
// dump every candidate alphabet string near sE and Fu definitions
const hits = [...js.matchAll(/sE\s*=\s*["'`]([^"'`]{50,90})["'`]/g)];
console.log('sE candidates:', hits.length);
hits.forEach((h, i) => console.log(` [${i}]`, h[1], `(${h[1].length})`));
// exact context around the FIRST zF use to see which table it closes over
const zf = js.indexOf('function zF');
console.log('\ncontext before zF:\n', js.slice(zf - 400, zf).replace(/\s+/g, ' '));
