#!/usr/bin/env node
// Task 524 — local UI E2E: the three reported overflows (Sources / Formatter /
// Account tab-head description texts) must WRAP inside the card instead of
// bleeding past the right edge, and the Overview KPI card must read
// RESOLUTIONS with the 4K → UNKNOWN hint. Desktop + 390px phone widths.
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

const browser = await chromium.launch();
for (const vw of [1440, 390]) {
  const page = await browser.newPage({ viewport: { width: vw, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
  await page.goto(`${BASE}/configure`, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(800);
  // Task 522/523 E2E law: the boot consent gate ("I CONSENT") must be accepted first
  const consent = page.locator('button', { hasText: 'I CONSENT' });
  if (await consent.count()) await consent.click();
  await page.waitForTimeout(900);

  // Overview: the KPI card label + hint
  const label = await page.locator('.kpi-label', { hasText: 'Resolutions' }).count();
  (label >= 1 ? ok : bad)(`[${vw}] Overview KPI label renders RESOLUTIONS (count=${label})`);
  const oldLabel = await page.locator('.kpi-label', { hasText: 'Qualities' }).count();
  (oldLabel === 0 ? ok : bad)(`[${vw}] no QUALITIES label remains (count=${oldLabel})`);
  const hint = await page.locator('.kpi-hint', { hasText: '4K → UNKNOWN' }).count();
  (hint >= 1 ? ok : bad)(`[${vw}] Overview hint reads 4K → UNKNOWN (count=${hint})`);
  const oldHint = await page.evaluate(() => document.body.innerHTML.includes('4K → 360p'));
  (!oldHint ? ok : bad)(`[${vw}] old 4K → 360p hint gone`);

  // The three reported sections: description <p> must not overflow its card
  for (const tab of ['sources', 'formatter', 'account']) {
    // Task 522 E2E law: sidebar items are .nav-item buttons labeled by text;
    // at 390px the sidebar is an off-canvas drawer needing the hamburger first.
    if (vw <= 980) {
      const burger = page.locator('.hamburger, [class*="hamburger"], button[aria-label*="menu" i]').first();
      if (await burger.count()) { await burger.click().catch(() => {}); await page.waitForTimeout(400); }
      await page.locator('.sidebar.is-open button.nav-item', { hasText: tab === 'sources' ? 'Sources' : tab === 'formatter' ? 'Formatter' : 'Account' }).first().click().catch(() => {});
    } else {
      await page.locator('.sidebar button.nav-item', { hasText: tab === 'sources' ? 'Sources' : tab === 'formatter' ? 'Formatter' : 'Account' }).first().click().catch(() => {});
    }
    await page.waitForTimeout(700);
    const probe = await page.evaluate(() => {
      const head = document.querySelector('.tab-head');
      if (!head) return null;
      const p = head.querySelector('p');
      if (!p) return null;
      const pr = p.getBoundingClientRect();
      const docW = document.documentElement.clientWidth;
      const pan = p.scrollWidth - p.clientWidth; // >0 means clipped, not wrapped
      return { right: Math.round(pr.right), docW, clip: pan, text: p.textContent.slice(0, 40) };
    });
    if (!probe) bad(`[${vw}] ${tab}: tab-head description not found`);
    else {
      (probe.right <= probe.docW ? ok : bad)(`[${vw}] ${tab}: description right edge ${probe.right} ≤ viewport ${probe.docW} ("${probe.text}…")`);
      (probe.clip <= 1 ? ok : bad)(`[${vw}] ${tab}: description wraps (scrollWidth-clientWidth=${probe.clip})`);
    }
  }
  (errors.length === 0 ? ok : bad)(`[${vw}] zero page/console errors (${errors.length})`);
  if (errors.length) console.log('   ' + errors.slice(0, 3).join('\n   '));
  await page.close();
}
await browser.close();
console.log(fails ? `\n${fails} FAIL` : '\nALL UI E2E GREEN');
process.exit(fails ? 1 : 0);
