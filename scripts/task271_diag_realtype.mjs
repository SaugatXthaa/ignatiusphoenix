import { chromium } from 'playwright';
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task271diag2-' + Math.random().toString(36).slice(2, 8);
const VID = `v271d2${Date.now().toString(36)}`;
const EDIT = `T271R-${Date.now().toString(36)}`;
const reg = await (await fetch(`${BASE}/sources.json`)).json();
const all = reg.map((p) => p.id);
const ANIME7 = reg.filter((p) => p.animeOnly).map((p) => p.id).slice(0, 7);
const mk = (id, on) => { const c = { sync_id: id, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' }; for (const p of reg) c[`source_${p.id}`] = on.includes(p.id) ? "on" : "off"; for (const q of ['res_480','res_720','res_1080','res_1440','res_2160']) c[q] = 'on'; return c; };
const mainCfg = mk('u-main', all);
mainCfg.local_versions = [{ id: VID, label: 'test', createdAt: new Date().toISOString(), config: mk(VID, ANIME7) }];
const saveJ = await (await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: mainCfg, password: PW }) })).json();
const U = saveJ.userUUID;
if (!U) { console.log('account failed'); process.exit(1); }
const browser = await chromium.launch();
try {
  const page = await (await browser.newContext()).newPage();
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
  await page.waitForTimeout(2500);
  await page.locator('button.nav-item:has(span:text("Formatter"))').first().click();
  await page.waitForTimeout(600);
  const el = page.locator('textarea').filter({ has: page.locator('xpath=self::*') }).first();
  const ta = page.locator('textarea[placeholder*="stream name"]');
  await ta.click();
  await ta.press('ControlOrMeta+a');
  await ta.type(EDIT, { delay: 12 });   // REAL key events
  await page.waitForTimeout(1200);
  await page.locator('button.nav-item:has(span:text("Overview"))').first().click();
  await page.waitForTimeout(600);
  const btn = page.getByRole('button', { name: /save into/i }).first();
  const enabled = await btn.isEnabled();
  const label = (await btn.textContent().catch(() => '') || '').trim();
  console.log(`REAL-type: armed-save enabled=${enabled} label="${label}"`);
  if (enabled) {
    await btn.click();
    await page.waitForTimeout(7000);
    const postSave = await page.evaluate(() => {
      const msgs = [...document.querySelectorAll('p,span,div')]
        .map((e) => (e.children.length === 0 ? (e.textContent || '').trim() : ''))
        .filter((t) => /Saved into|Configuration saved|up to date|Save failed|saved/i.test(t) && t.length < 220);
      return msgs.slice(0, 4);
    });
    console.log('post-save messages:', JSON.stringify(postSave));
    const store = await (await fetch(`${BASE}/api/config/${VID}`)).json();
    const fname = store.body?.config?.formatter_name || store.config?.formatter_name;
    console.log(`store formatter_name = ${fname} → ${fname === EDIT ? 'LANDED ✓ (app fine, suite mechanism stale)' : 'NOT the typed value'}`);
  }
} finally { await browser.close().catch(() => {}); await fetch(`${BASE}/api/config/delete-user/${U}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) }).catch(() => {}); }
