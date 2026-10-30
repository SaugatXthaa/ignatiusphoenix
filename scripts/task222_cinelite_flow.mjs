// Task 222: RE the embed bundle flow — turnstile scope, api routes, proxy role, megaplay/vidnest usage
import { gotScraping } from 'got-scraping';
const r = await gotScraping({ url: 'https://embed.cinelite.wtf/assets/index-KiuHkZyT.js', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 30000 } });
const js = String(r.body || '');
console.log('bundle:', r.statusCode, js.length);
const ctx = (re, n = 6, w = 260) => {
  const ms = [...js.matchAll(re)];
  console.log(`\n### /${re.source.slice(0, 60)}/ → ${ms.length} hits`);
  for (const m of ms.slice(0, n)) console.log('  …' + js.slice(Math.max(0, m.index - 60), m.index + w).replace(/\s+/g, ' ') + '…');
};
ctx(/turnstile[A-Za-z]*/g, 5, 120);
ctx(/cinelite\.xyz\/api[^"'`]*/g, 8, 160);
ctx(/imaloneinthis/g, 5, 200);
ctx(/megaplay[^"'`]*/g, 5, 160);
ctx(/vidnest[^"'`]*/g, 4, 200);
ctx(/(?:sources|servers)\s*[:(]/g, 6, 100);
