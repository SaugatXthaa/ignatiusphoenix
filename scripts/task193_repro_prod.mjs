// Task 193: reproduce the prod /configure black screen — capture console/page errors + DOM state
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com';
const URL_ = BASE + '/configure';

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const logs = [];
page.on('console', (m) => logs.push(`[console.${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}\n${(e.stack || '').split('\n').slice(0, 6).join('\n')}`));
page.on('requestfailed', (r) => logs.push(`[reqfail] ${r.method()} ${r.url()} :: ${r.failure()?.errorText}`));
page.on('response', (r) => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });

await page.goto(URL_, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(3000);

const early = await page.evaluate(() => ({
  rootChildCount: document.getElementById('root')?.children.length ?? -1,
  rootHtmlLen: (document.getElementById('root')?.innerHTML || '').length,
  bodyText: (document.body.innerText || '').slice(0, 300),
  bodyBg: getComputedStyle(document.body).backgroundColor,
}));

// wait longer to see if "loading sources" resolves or stays
await page.waitForTimeout(7000);

const late = await page.evaluate(() => ({
  rootChildCount: document.getElementById('root')?.children.length ?? -1,
  rootHtmlLen: (document.getElementById('root')?.innerHTML || '').length,
  bodyText: (document.body.innerText || '').slice(0, 500),
  buttons: [...document.querySelectorAll('button')].map((b) => b.textContent.trim()).slice(0, 30),
  cards: [...document.querySelectorAll('h2,h3,.card-title,section')].map((e) => e.textContent.trim().slice(0, 60)).slice(0, 20),
}));

console.log('=== EARLY (3s) ===');
console.log(JSON.stringify(early, null, 2));
console.log('=== LATE (10s) ===');
console.log(JSON.stringify(late, null, 2));
console.log('=== BROWSER LOGS (' + logs.length + ') ===');
for (const l of logs) console.log(l);

await browser.close();
