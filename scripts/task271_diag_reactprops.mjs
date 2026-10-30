import { chromium } from 'playwright';
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task271d5-' + Math.random().toString(36).slice(2, 8);
const VID = `v271d5${Date.now().toString(36)}`;
const EDIT = `T271RP-${Date.now().toString(36)}`;
const reg = await (await fetch(`${BASE}/sources.json`)).json();
const all = reg.map((p) => p.id);
const ANIME7 = reg.filter((p) => p.animeOnly).map((p) => p.id).slice(0, 7);
const mk = (id, on) => { const c = { sync_id: id, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' }; for (const p of reg) c[`source_${p.id}`] = on.includes(p.id) ? 'on' : 'off'; for (const q of ['res_480','res_720','res_1080','res_1440','res_2160']) c[q] = 'on'; return c; };
const mainCfg = mk('u-main', all);
mainCfg.local_versions = [{ id: VID, label: 'test', createdAt: new Date().toISOString(), config: mk(VID, ANIME7) }];
const saveJ = await (await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: mainCfg, password: PW }) })).json();
const U = saveJ.userUUID;
if (!U) { console.log('account failed'); process.exit(1); }
const browser = await chromium.launch();
try {
  const page = await (await browser.newContext()).newPage();
  page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));
  page.on('console', (m) => { if (m.type() === 'error') console.log('  console-error:', m.text().slice(0, 140)); });
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('button[aria-label*="Log in"]').first().click();
  await page.waitForSelector('#login-uuid-input', { timeout: 20000 });
  await page.fill('#login-uuid-input', U);
  await page.fill('#login-pw-input', PW);
  await page.getByRole('button', { name: /load|sign in/i }).first().click();
  await page.waitForTimeout(6000);
  await page.locator('button, a').filter({ hasText: /^Account/ }).first().click();
  await page.waitForTimeout(900);
  await page.locator('button', { hasText: /^Activate$/ }).first().click();
  await page.waitForTimeout(3000);
  await page.locator('button.nav-item:has(span:text("Formatter"))').first().click();
  await page.waitForTimeout(600);
  const ta = page.locator('textarea[placeholder*="stream name"]');
  await ta.click();
  await ta.press('ControlOrMeta+a');
  await ta.type(EDIT, { delay: 12 });
  await page.waitForTimeout(800);
  const probe1 = await page.evaluate(() => {
    const t = document.querySelector('textarea[placeholder*="stream name"]');
    const pk = Object.keys(t).find((k) => k.startsWith('__reactProps$'));
    return { dom: t.value.slice(0, 40), reactPropsValue: pk ? String(t[pk].value).slice(0, 40) : '(none)', hasOnChange: pk ? typeof t[pk].onChange : 'no-props' };
  });
  console.log('right after type:', JSON.stringify(probe1));
  // force a re-render via a harmless state change (toggle a nav tab away and back)
  await page.locator('button.nav-item:has(span:text("Sources"))').first().click();
  await page.waitForTimeout(400);
  await page.locator('button.nav-item:has(span:text("Formatter"))').first().click();
  await page.waitForTimeout(600);
  const probe2 = await page.evaluate(() => {
    const t = document.querySelector('textarea[placeholder*="stream name"]');
    return { domAfterRerender: (t ? t.value : '(gone)').slice(0, 40) };
  });
  console.log('after tab away+back:', JSON.stringify(probe2));
} finally { await browser.close().catch(() => {}); await fetch(`${BASE}/api/config/delete-user/${U}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) }).catch(() => {}); }
