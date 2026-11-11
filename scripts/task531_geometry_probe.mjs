// Task 531 geometry probe — WHY does the box sit at doc-top 50 when the band starts
// at 84? Logs parent scrollY + frame rect + band + box rect over time after the ✎ tap.
import { chromium } from 'playwright';
import { readFileSync } from 'fs';

const BASE = process.argv[2] || 'https://ignatiusphoenix-7u20.onrender.com';
const pw = 'T531p' + Math.random().toString(36).slice(2, 12) + '!x';
const cr = await (await fetch(BASE + '/api/user', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw, config: {} }) })).json();
if (!cr.uuid) { console.log('account create failed', cr); process.exit(1); }

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror:', e.message));
try {
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForTimeout(1800);
  const consent = page.locator('button', { hasText: 'I CONSENT' });
  if (await consent.count()) { await consent.click(); await page.waitForTimeout(800); }
  await page.locator('[aria-label*="Log in with a saved"]').first().click();
  await page.fill('#login-uuid-input', cr.uuid);
  await page.fill('#login-pw-input', pw);
  await page.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
  await page.waitForTimeout(3000);
  const burger = page.locator('.topbar-hamburger');
  if (await burger.count() && await burger.first().isVisible().catch(() => false)) { await burger.first().click(); await page.waitForTimeout(500); }
  await page.locator('button.nav-item', { hasText: 'Stream Badge' }).first().click();
  await page.waitForSelector('.badges-embed-host iframe', { timeout: 30000 });
  const frameEl = page.locator('iframe[title="Stream Badge editor"]');
  const frame = await (await frameEl.elementHandle()).contentFrame();
  await frame.waitForSelector('.sub.tabs', { timeout: 30000 });
  await frame.click('.sub.tabs button[data-tab="badges"]');
  await frame.waitForTimeout(300);

  // live loggers in both documents
  await page.evaluate(() => {
    window.__scrollLog = [];
    addEventListener('scroll', () => window.__scrollLog.push({ t: Date.now(), y: Math.round(scrollY) }), { passive: true });
  });
  await frame.evaluate(() => {
    window.__zoom = (() => { try { const z = parseFloat(getComputedStyle(document.body).zoom); return Number.isFinite(z) && z > 0 ? z : 1; } catch { return 1; } })();
  });

  const snap = async (tag) => {
    const s = await frame.evaluate(() => {
      const box = document.querySelector('.xed');
      if (!box) return { box: null };
      const r = box.getBoundingClientRect();
      const fe = window.frameElement.getBoundingClientRect();
      const band = (typeof window.chipBand === 'function') ? window.chipBand() : null;
      return {
        boxTopDoc: Math.round(r.top + scrollY), boxH: Math.round(r.height),
        feTop: Math.round(fe.top), scrollY: Math.round(scrollY), zoom: window.__zoom,
        bandTopDoc: band ? Math.round(band.top) : null, bandH: band ? Math.round(band.height) : null,
        maxH: box.style.maxHeight || '',
        bodyH: Math.round(document.body.getBoundingClientRect().bottom + scrollY),
      };
    });
    const ps = await page.evaluate(() => ({ parentY: Math.round(scrollY), vh: innerHeight, log: (window.__scrollLog || []).slice(-6) }));
    console.log(tag, JSON.stringify({ ...s, ...ps }));
  };

  const editBtn = frame.locator('#catalog .brow .sq[title="Edit"]').first();
  await editBtn.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await snap('BEFORE-CLICK');
  await editBtn.click();
  await frame.waitForSelector('.xed', { timeout: 15000 });
  for (const ms of [80, 250, 450, 700, 1000, 1500]) { await page.waitForTimeout(ms === 80 ? 80 : ms - (ms === 250 ? 80 : ms === 450 ? 250 : ms === 700 ? 450 : ms === 1000 ? 700 : 1000)); await snap('T+' + ms); }
} finally {
  await browser.close().catch(() => {});
  try { await fetch(`${BASE}/api/config/delete-user/${encodeURIComponent(cr.uuid)}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }) }); console.log('account deleted'); } catch {}
}
