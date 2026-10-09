import { gotScraping } from 'got-scraping';
const r = await gotScraping({ url: 'https://embed.cinelite.wtf/assets/index-KiuHkZyT.js', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 30000 } });
const js = String(r.body || '');
const i = js.indexOf('async function bT(');
if (i >= 0) console.log('bT:\n', js.slice(i, i + 1800).replace(/\s+/g, ' '));
const i2 = js.indexOf('async function e$(');
if (i2 >= 0) console.log('\ne$:\n', js.slice(i2, i2 + 1200).replace(/\s+/g, ' '));
