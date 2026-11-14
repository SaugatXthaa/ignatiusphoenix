// Task 560 production verify — the real-time verification law on the LIVE deploy, read-only.
// The publish is INTERCEPTED (nothing reaches GitHub from it). The ONE real GitHub call is a
// FAKE token's GET /user — GitHub's own 401 is exactly the Invalid-chip evidence, safe by design.
import { chromium } from 'playwright';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
setTimeout(() => { console.log('\nWATCHDOG 600s'); process.exit(1); }, 600000).unref();
let pass = 0, fail = 0; const failures = [];
const t = (n, ok, got) => { if (ok) { pass++; console.log('ok    ' + n); } else { fail++; failures.push(n); console.log('FAIL  ' + n + (got !== undefined ? '  (got: ' + JSON.stringify(got).slice(0, 240) + ')' : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = 'e'.repeat(44); // not a real credential — GitHub answers 401, which IS the evidence

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });

let realUserCalls = 0;
let gistReq = null;
await page.route('**/api.github.com/gists**', async (route) => {
  const m = route.request().method();
  if (m === 'POST') {
    gistReq = { url: route.request().url(), method: m, body: route.request().postData() || '' };
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'prodprobe560', owner: { login: 'PhoeniXOwner' }, history: [{ version: 'prod560' }] }) });
    return;
  }
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'prodprobe560', owner: { login: 'PhoeniXOwner' }, files: { 'PhoeniX-badges.json': { content: '{}' } }, history: [{ version: 'prod560' }] }) });
});
await page.route('**/api.github.com/user', async (route) => {
  // the FIRST /user (fake token probe) rides the REAL GitHub; afterwards intercepted 200s for the publish probes
  if (realUserCalls++ === 0) return route.fallback();
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ login: 'PhoeniXOwner' }) });
});

await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
await sleep(2500);
t('P1 the live chip boots on v=51 with no banner', await page.evaluate(() => document.documentElement.dataset.v === '51' && !document.querySelector('.chip-banner')), await page.evaluate(() => document.documentElement.dataset.v));
t('P2 the live manifest rides 1.9.359', (await (await fetch(BASE + '/manifest.json')).json()).version === '1.9.359');
await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click());
await sleep(1200);
t('P3 the two verdict lines exist on the live Export tab (#gist-token-status + #gist-verify)',
  await page.evaluate(() => !!document.querySelector('#gist-token-status') && !!document.querySelector('#gist-verify')));
t('P4 the .vchip pills are styled on the live stylesheet',
  await page.evaluate(() => [...document.styleSheets].some((s) => { try { return [...s.cssRules].some((r) => r.cssText && r.cssText.includes('.vchip.is-ok')); } catch { return false; } })));

/* P5 the REAL auto-check: paste a fake token → GitHub's own 401 → the red Invalid chip, zero presses */
await page.fill('#gist-token', FAKE);
await sleep(3000);
const tokLine = await page.evaluate(() => ({ hidden: document.querySelector('#gist-token-status')?.hidden, text: document.querySelector('#gist-token-status')?.textContent || '' }));
t('P5 a pasted token auto-checks against REAL GitHub: the red Invalid chip appears with zero presses',
  !tokLine.hidden && tokLine.text.includes('Invalid'), JSON.stringify(tokLine));

/* P6-P8 the intercepted publish on the live host: label laws + verdicts proven by the publish */
await page.route('**/api.github.com/user', async (route) => {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ login: 'PhoeniXOwner' }) });
});
await page.evaluate(() => document.querySelector('#btn-url')?.click());
await sleep(3000);
const pubBody = gistReq ? JSON.parse(gistReq.body || '{}') : null;
t('P6 the live publish CREATE carries the PhoeniX file, no legacy null entry (the 559 law intact on prod)',
  !!pubBody && !!pubBody.files['PhoeniX-badges.json'] && !('chip-badges.json' in pubBody.files) && pubBody.public === true,
  gistReq ? gistReq.method : 'no request');
const gistLine = await page.evaluate(() => ({ hidden: document.querySelector('#gist-verify')?.hidden, text: document.querySelector('#gist-verify')?.textContent || '' }));
t('P7 after the create: "Update Gist" + the Live verdict chip (the after-published law, live)',
  (await page.evaluate(() => document.querySelector('#btn-url')?.textContent)) === 'Update Gist' && !gistLine.hidden && gistLine.text.includes('Live'),
  JSON.stringify({ btn: await page.evaluate(() => document.querySelector('#btn-url')?.textContent), gistLine }));
t('P8 the pinned URL shows the create version (live export section)',
  (await page.evaluate(() => document.querySelector('#url-out')?.value || '')).includes('/raw/prod560/PhoeniX-badges.json'));

t('P9 ZERO console/page errors on the live chip', errors.length === 0, JSON.stringify(errors));
await browser.close();
console.log(`\n${pass}/${pass + fail} green on production`);
if (fail) { console.log('FAILURES:\n- ' + failures.join('\n- ')); process.exit(1); }
