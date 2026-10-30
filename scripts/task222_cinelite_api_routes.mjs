// Task 222b: exact API routes + token attachment in cinelite embed bundle
import { gotScraping } from 'got-scraping';
const r = await gotScraping({ url: 'https://embed.cinelite.wtf/assets/index-KiuHkZyT.js', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 30000 } });
const js = String(r.body || '');
const ctx = (re, n = 8, w = 320) => {
  const ms = [...js.matchAll(re)];
  console.log(`\n### /${re.source.slice(0, 70)}/ → ${ms.length} hits`);
  for (const m of ms.slice(0, n)) console.log('  …' + js.slice(Math.max(0, m.index - 80), m.index + w).replace(/\s+/g, ' ') + '…\n');
};
// fetch wrapper: how token is attached + which endpoints
ctx(/["'`]\/(?:api\/)?(?:sources|servers|stream|resolve)["'`]?[^;]{0,200}fetch|fetch\([^)]{0,200}(?:sources|servers)/gi, 6, 260);
ctx(/x-turnstile|cf-turnstile|turnstileToken|turnstile_token|cfToken/gi, 6, 200);
ctx(/["'`][^"'`]*\/sources\?[^"'`]{0,80}["'`]/gi, 8, 120);
ctx(/["'`][^"'`]*\/servers\?[^"'`]{0,80}["'`]/gi, 8, 120);
ctx(/TURNSTILE_REQUIRED|403[^;]{0,120}/g, 5, 240);
