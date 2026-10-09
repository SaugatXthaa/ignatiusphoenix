import { gotScraping } from 'got-scraping';
const r = await gotScraping({ url: 'https://embed.cinelite.wtf/assets/index-KiuHkZyT.js', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 30000 } });
const js = String(r.body || '');
const i = js.indexOf('[AnimeSources] ReCloud error');
// walk back to find the function start
const start = js.lastIndexOf('async function', i);
console.log(js.slice(start, start + 1400).replace(/\s+/g, ' '));
