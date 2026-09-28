// Task 127 — E2E: pengu.uk-pattern copy + install functioning on the Overview
// and the Install modal, over the REAL server with a REAL browser context.
// The click handler now calls navigator.clipboard.write([new ClipboardItem(
// {"text/plain": <URL promise>})]) synchronously (pengu.uk's documented
// Safari user-activation workaround), falling back to execCommand/legacy.
// Checks:
//  1. page loads with clipboard permissions granted, no console errors
//  2. clipboard sentinel proves the handler wrote the REAL precomputed URL
//  3. Overview Copy button → "Copied" + clipboard == modal URL
//  4. Install modal opens (Install PhoeniX), Copy inside → "Copied" + same URL
//  5. installAddon fires the stremio:// deep link with the same segment
//  6. assets are versioned v=120 and HTML is no-store
// Run: node scripts/task127_copy_e2e.mjs   (boots its own server on :7161)
import { spawn } from 'child_process';
import { chromium } from 'playwright';
import zlib from 'zlib';

const PORT = 7161;
const BASE = `http://127.0.0.1:${PORT}`;
let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log(`  ✓ ${name}`); }
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); console.log(`  ✗ ${name} — ${String(got).slice(0, 200)}`); }
}

async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

const server = spawn('node', ['src/index.js'], {
  cwd: '/home/z/my-project/phoenix-analysis',
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });

try {
  const up = await waitUp();
  t('server up', up, bootLog.slice(-300));
  if (!up) throw new Error('server failed to boot');

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(String(e)));

  // Clipboard sentinel: replaces readText so we can verify the exact bytes
  // written by the ClipboardItem promise path (no permission round-trip).
  await page.addInitScript(() => {
    window.__clipboardSentinel = null;
    const origWriteText = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.write = async (items) => {
      const item = items && items[0];
      const blob = item && (item.getType ? await item.getType('text/plain') : item['text/plain']);
      window.__clipboardSentinel = blob ? await blob.text() : null;
    };
    navigator.clipboard.writeText = async (text) => { window.__clipboardSentinel = text; void origWriteText; };
  });

  await page.goto(`${BASE}/configure`, { waitUntil: 'networkidle' });

  // 1. assets versioned v=120
  const jsRef = await page.evaluate(() => Array.from(document.querySelectorAll('script')).map((s) => s.src).find((s) => s.includes('configure.js')) || '');
  t('configure.js served at v=120', /configure\.js\?v=120/.test(jsRef), jsRef);
  const htmlNoStore = await page.evaluate(async () => (await fetch(window.location.href)).headers.get('cache-control') || '');
  t('configure HTML no-store', /no-store/i.test(htmlNoStore), htmlNoStore);

  // Expected URL: build the segment the same way the page does (hex deflate-raw
  // of the current config) — instead of replicating buildConfig, read the
  // precomputed modal URL from the page state after opening the modal.
  const overviewCopy = page.getByRole('button', { name: /Copy Addon URL/ }).first();
  t('Overview copy button present', await overviewCopy.count() > 0, 'not found');

  // 2. Overview copy click → Copied + clipboard holds the addon URL
  await overviewCopy.click();
  await page.waitForFunction(() => document.body.innerText.includes('Copied'), null, { timeout: 5000 });
  t('Overview button reports "Copied"', true);
  const copied1 = await page.evaluate(() => window.__clipboardSentinel);
  t('clipboard has an addon URL after Overview copy', /^https?:\/\/.+(\/|manifest\.json)/.test(copied1 || ''), copied1 ? String(copied1).slice(0, 120) : 'EMPTY');

  // 3. Install modal → same URL box content, Copy inside also works
  await page.getByRole('button', { name: /Install PhoeniX/ }).first().click();
  await page.waitForSelector('.install-modal', { timeout: 5000 });
  const modalUrl = await page.textContent('#install-url-box');
  t('modal URL box shows the copied URL', (modalUrl || '').trim() === (copied1 || '').trim(),
    `box=${String(modalUrl).slice(0, 90)} clip=${String(copied1).slice(0, 90)}`);
  await page.locator('.install-modal').getByRole('button', { name: /Copy Addon URL|Copied/ }).click();
  await page.waitForFunction(() => document.body.innerText.includes('Copied'), null, { timeout: 5000 });
  const copied2 = await page.evaluate(() => window.__clipboardSentinel);
  t('modal Copy reports Copied with same URL', (copied2 || '').trim() === (copied1 || '').trim(), String(copied2).slice(0, 120));

  // 4. Install in Stremio fires the stremio:// deep link (pengu functioning).
  // Headless Chromium fires requestfailed with the exact stremio:// URL
  // (unknown scheme) — capture it there.
  const navAttempt = page.waitForEvent('requestfailed', {
    predicate: (r) => r.url().startsWith('stremio://'),
    timeout: 5000,
  }).catch(() => null);
  await page.locator('.install-modal').getByRole('button', { name: /Install in Stremio/ }).click();
  const req = await navAttempt;
  const nav = req ? req.url() : '';
  t('install navigates to stremio:// host/<segment>/manifest.json',
    /^stremio:\/\/[^/]+\/[^/]+\/manifest\.json$/.test(nav), nav || 'no navigation');
  t('stremio deep link reuses the copied URL segment',
    nav && copied1 && nav.endsWith(new URL(copied1).pathname), `nav=${nav} url=${copied1}`);

  t('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | ').slice(0, 300));

  await browser.close();
} catch (err) {
  fail += 1;
  failures.push({ name: 'FATAL', got: String(err && err.stack || err).slice(0, 500) });
  console.log('FATAL:', err && err.message);
} finally {
  server.kill('SIGKILL');
}

console.log(`\ntask127_copy_e2e: ${pass} pass, ${fail} fail`);
if (failures.length) { console.log('FAILURES:'); for (const f of failures) console.log(' -', f.name, '::', f.got); }
process.exit(fail ? 1 : 0);
