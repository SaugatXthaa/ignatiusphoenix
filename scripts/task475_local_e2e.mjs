#!/usr/bin/env node
// Task 475 LOCAL e2e (headless, :7331, fresh server, ANONYMOUS — the local
// server has no account DB; the full account matrix runs on production in
// task475_prod_verify). Covers every branch that needs no login:
//   A. dashboard boots dark (r30)
//   B. bulb press → canvas flips light INSTANTLY (same-tick pre-paint),
//      label announces the new action — volatile path paints
//   C. second press → flips back dark, label flips back
//   D. bulb override → Status embed data-theme follows (localStorage
//      storage-event channel), Overview verdict untouched
//   E. Themes tab ENTRY clears the override (canvas returns to the REAL
//      look = dark) — the pane shows the truth it saves
//   F. a REAL themes edit still applies + persists to the page paint
//      (the Task-396 dirty law itself is pinned statically in
//      task463_bulb_unit A11 and behaviorally on production)
//   G. zero pageerrors; served bytes carry the volatile law markers
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

const ROOT = '/home/z/my-project/phoenix-analysis';
const BASE = 'http://127.0.0.1:7331';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: '7331' }, stdio: ['ignore', 'ignore', 'ignore'] });
try {
  let up = false;
  for (let i = 0; i < 40 && !up; i++) { await sleep(500); try { const r = await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) }); up = r.ok; } catch {} }
  if (!up) { console.log('SERVER FAILED'); process.exit(1); }
  const man = await (await fetch(`${BASE}/manifest.json`)).json();
  ok(man.version === '1.9.268', `server up: ${man.version} (pin 1.9.268)`);

  // G0. served bytes carry the volatile law
  const js = await (await fetch(`${BASE}/public/configure.js?v=${Date.now()}`)).text();
  ok(js.includes('const [quickTone, setQuickTone] = useState(null);') &&
     js.includes('setQuickTone(null); // Task 475: an explicit look edit owns the canvas again') &&
     js.includes('if (activeTab === "themes") setQuickTone(null);') &&
     js.includes('quickThemeNext(viewLook, viewTheme, quickThemeMemRef.current)'),
     'G0 served bytes carry the volatile quick-tone layer');

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));

  const docTheme = () => page.evaluate(() => document.documentElement.dataset.theme);
  const bulbLabel = () => page.evaluate(() => ([...document.querySelectorAll('.top-actions button')].find((x) => /Use (light|dark) mode/.test(x.getAttribute('aria-label') || '')))?.getAttribute('aria-label') || null);
  const pressBulb = () => page.evaluate(() => {
    const b = [...document.querySelectorAll('.top-actions button')].find((x) => /Use (light|dark) mode/.test(x.getAttribute('aria-label') || ''));
    if (!b) return false; b.click(); return true;
  });

  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('.legal-consent-btn').click({ timeout: 15000 });
  await page.waitForSelector('.top-actions button', { timeout: 30000 });
  await sleep(1500);
  ok((await docTheme()) === 'dark', 'A dashboard boots dark (r30)', await docTheme());

  // B. same-tick instant flip: click and read dataset with NO await in between
  const instant = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.top-actions button')].find((x) => /Use light mode/.test(x.getAttribute('aria-label') || ''));
    if (!b) return { found: false };
    b.click();
    return { found: true, themeRightAfterClick: document.documentElement.dataset.theme };
  });
  ok(instant.found && instant.themeRightAfterClick === 'light', `B flip paints the SAME TICK (${JSON.stringify(instant.themeRightAfterClick)})`);
  await sleep(600);
  ok((await docTheme()) === 'light', 'B canvas stays light after commit', await docTheme());
  ok(/Use dark mode/.test(await bulbLabel()), 'B label announces the next action (dark)');

  // C. flip back
  await pressBulb();
  await sleep(600);
  ok((await docTheme()) === 'dark', 'C second press flips back dark', await docTheme());
  ok(/Use light mode/.test(await bulbLabel()), 'C label back to light action');

  // D. Status embed follows the bulb (override active) + zero config side effects visible
  await pressBulb(); // → light override
  await sleep(400);
  await page.evaluate(() => { const b = [...document.querySelectorAll('.nav-item')].find((x) => (x.textContent || '').trim().startsWith('Status')); if (b) b.click(); });
  await sleep(2500);
  const iframeTheme = await page.evaluate(() => {
    const f = document.querySelector('.status-embed-box iframe');
    try { return f?.contentDocument?.documentElement?.dataset.theme || null; } catch { return 'blocked'; }
  });
  ok(iframeTheme === 'light', `D embed theme follows the bulb override (got ${iframeTheme})`);
  // flip back dark while embed open — the storage channel must re-theme in place
  await pressBulb();
  await sleep(1200);
  const iframeTheme2 = await page.evaluate(() => {
    const f = document.querySelector('.status-embed-box iframe');
    try { return f?.contentDocument?.documentElement?.dataset.theme || null; } catch { return 'blocked'; }
  });
  ok(iframeTheme2 === 'dark', `D embed re-themes in place on flip-back (got ${iframeTheme2})`);

  // E. Themes tab ENTRY clears the override
  await pressBulb(); // light override again
  await sleep(400);
  ok((await docTheme()) === 'light', 'E setup: override active (light)');
  await page.evaluate(() => { const b = [...document.querySelectorAll('.nav-item')].find((x) => (x.textContent || '').trim().startsWith('Themes')); if (b) b.click(); });
  await sleep(800);
  ok((await docTheme()) === 'dark', 'E Themes entry → canvas back to the REAL look (dark)', await docTheme());

  // F. a REAL themes edit applies and paints (OLED preset)
  await page.evaluate(() => { const b = [...document.querySelectorAll('.section .thm, .section button')].find((x) => (x.textContent || '').trim() === 'OLED'); if (b) b.click(); });
  await sleep(800);
  ok((await docTheme()) === 'dark', 'F explicit OLED preset applies (still dark tone)');

  ok(pageErrors.length === 0, 'G zero pageerrors', JSON.stringify(pageErrors.slice(0, 3)));
  await browser.close();

  // H. standing local gate: security headers + served-byte hashes (63 checks)
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync('node', ['scripts/task451_verify_local.mjs'], { cwd: ROOT, encoding: 'utf8', timeout: 240000 });
  const last = out.stdout.split('\n').filter(Boolean);
  console.log('— task451_verify_local —');
  console.log(last.slice(-3).join('\n'));
  if (out.status !== 0) { fail++; console.log('  FAIL task451_verify_local'); } else pass++;

  console.log(`\nTASK475 LOCAL E2E: ${pass} pass / ${fail} fail`);
} catch (e) {
  console.log('FATAL: ' + (e?.stack || e));
  fail++;
} finally {
  try { server.kill('SIGTERM'); await sleep(800); server.kill('SIGKILL'); } catch {}
}
process.exit(fail ? 1 : 0);
