import { gotScraping } from 'got-scraping';
const r = await gotScraping({ url: 'https://embed.cinelite.wtf/assets/index-KiuHkZyT.js', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 30000 } });
const js = String(r.body || '');
// find recloud request construction
const idx = [...js.matchAll(/recloud/gi)].map(m => m.index);
for (const i of idx.slice(0, 4)) console.log('…' + js.slice(Math.max(0, i - 200), i + 260).replace(/\s+/g, ' ') + '…\n');
