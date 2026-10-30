import { gotScraping } from 'got-scraping';
const r = await gotScraping({ url: 'https://embed.cinelite.wtf/assets/index-KiuHkZyT.js', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 30000 } });
const js = String(r.body || '');
// find API base constant and request builders
const ctx = (re, n = 6, w = 300) => {
  const ms = [...js.matchAll(re)];
  console.log(`\n### /${re.source.slice(0, 66)}/ → ${ms.length} hits`);
  for (const m of ms.slice(0, n)) console.log('  …' + js.slice(Math.max(0, m.index - 100), m.index + w).replace(/\s+/g, ' ') + '…\n');
};
ctx(/["'`]https:\/\/cinelite\.xyz\/api["'`]/g, 4, 200);
ctx(/movie|tv\)\?\/api\/[^"'`]{0,60}|\/api\/\$\{[^}]{1,40}\}/g, 8, 160);
ctx(/mediaType[^;{}]{0,120}(?:fetch|url|api)/gi, 5, 200);
ctx(/tmdbId[^;{}]{0,120}mediaType/g, 6, 160);
ctx(/function (?:tE|ST|vT)\(/g, 4, 420);
