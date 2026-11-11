// Task 535 — reproduction probe (NOT the final E2E): measure the category-FILL
// behavior in a live browser before coding the fix.
//   M1 fresh pack: category fill change repaints override-free badges (inherit law works)
//   M2 badge with an EXPLICIT fill blocks the category fill (the owner's report)
//   M3 category style 'bordered' hides the fill entirely (visual no-op even when inherited)
//   M4 editor Image URL lane baseline (logo works today)
import { chromium } from 'playwright';

const BASE = 'http://127.0.0.1:7788';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
await page.evaluate(() => localStorage.removeItem('chip:v1'));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.sub.tabs button[data-tab="badges"]', { timeout: 30000 });
await page.click('.sub.tabs button[data-tab="badges"]');
await page.waitForSelector('#catalog .grp', { timeout: 30000 });
await page.waitForTimeout(300);

const badgeStyle = (name) => page.evaluate((nm) => {
  const row = [...document.querySelectorAll('.brow')].find((r) => r.querySelector('.nm') && (r.querySelector('.badge')?.textContent || '').trim() === nm);
  if (!row) return null;
  const b = row.querySelector('.badge');
  if (!b) return 'image';
  const s = getComputedStyle(b);
  return { bg: s.backgroundColor, border: s.borderColor, color: s.color };
}, name);

const setCatColor = async (label, hex) => {
  await page.evaluate(({ label, hex }) => {
    const g = document.querySelector('#catalog .grp'); // first category = Resolution
    const col = [...g.querySelectorAll('.grp-style .col')].find((c) => c.querySelector('span')?.textContent === label);
    const inp = col.querySelector('input[type=color]');
    inp.value = hex;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }, { label, hex });
  await page.waitForTimeout(250);
};

const setCatStyle = async (val) => {
  await page.evaluate((v) => {
    const g = document.querySelector('#catalog .grp');
    const sel = g.querySelector('.grp-style select');
    sel.value = v;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, val);
  await page.waitForTimeout(250);
};

// M1 — fresh pack: inherited badges follow the category fill
console.log('M1 before:', JSON.stringify(await badgeStyle('1080p')));
await setCatColor('Fill', '#ff0000');
console.log('M1 after cat fill #ff0000:', JSON.stringify(await badgeStyle('1080p')));

// M2 — give 1080p its OWN fill via the editor box, then change the category fill again
await page.evaluate(() => { const r = [...document.querySelectorAll('.brow')].find((x) => x.querySelector('.badge')?.textContent === '1080p'); r.querySelector('button[title="Edit"]').click(); });
await page.waitForSelector('.xed', { timeout: 10000 });
await page.evaluate(() => {
  const row = document.querySelector('[data-xed-color="fill"]');
  const inp = row.querySelector('input[type=color]');
  inp.value = '#0000ff';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(150);
console.log('M2 editor-set badge fill #0000ff:', JSON.stringify(await badgeStyle('1080p')));
await page.click('.xed-done');
await page.waitForTimeout(200);
await setCatColor('Fill', '#00ff00');
console.log('M2 after cat fill #00ff00 (override expected):', JSON.stringify(await badgeStyle('1080p')));

// M3 — category style 'bordered' hides the fill even when inherited
await setCatStyle('bordered');
console.log('M3 cat style bordered (fill hidden?):', JSON.stringify(await badgeStyle('4K')));
await setCatColor('Fill', '#ff00ff');
console.log('M3 cat fill #ff00ff with bordered style:', JSON.stringify(await badgeStyle('4K')));

// M4 — editor Image URL lane baseline
await page.evaluate(() => { const r = [...document.querySelectorAll('.brow')].find((x) => x.querySelector('.badge')?.textContent === '4K'); r.querySelector('button[title="Edit"]').click(); });
await page.waitForSelector('.xed', { timeout: 10000 });
await page.evaluate(() => {
  const imgIn = [...document.querySelectorAll('.xed-right .xed-row')].find((r) => r.querySelector('label')?.textContent === 'Image URL')?.querySelector('input');
  imgIn.value = 'https://example.com/logo.png';
  imgIn.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(150);
const prevImg = await page.evaluate(() => !!document.querySelector('.xed-preview img'));
console.log('M4 editor preview uses img after URL:', prevImg);
console.log('console errors:', errs.length ? errs : 'none');
await browser.close();
