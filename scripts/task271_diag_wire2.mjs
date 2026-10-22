import { chromium } from 'playwright';
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task271d7-' + Math.random().toString(36).slice(2, 8);
const VID = `v271d7${Date.now().toString(36)}`;
const EDIT = `T271X-${Date.now().toString(36)}`;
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
  const wire = [];
  page.on('request', (r) => { const u = r.url(); if (u.includes('/api/')) wire.push({ t: 'REQ', m: r.method(), u: u.replace(BASE, '').slice(0, 80), body: (r.postData() || '').slice(0, 160) }); });
  page.on('response', (r) => { const u = r.url(); if (u.includes('/api/config/')) wire.push({ t: 'RESP', s: r.status(), u: u.replace(BASE, '').slice(0, 80) }); });
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('button[aria-label*="Log in"]').first().click();
  await page.waitForSelector('#login-uuid-input', { timeout: 20000 });
  await page.fill('#login-uuid-input', U);
  await page.fill('#login-pw-input', PW);
  await page.getByRole('button', { name: /load|sign in/i }).first().click();
  await page.waitForTimeout(6000);
  wire.length = 0; // reset — only watch the activation+save window
  await page.locator('button, a').filter({ hasText: /^Account/ }).first().click();
  await page.waitForTimeout(700);
  await page.locator('button', { hasText: /^Activate$/ }).first().click();
  await page.waitForTimeout(3500);
  wire.push({ t: 'MARK', at: 'after-activate' });
  await page.locator('button.nav-item:has(span:text("Formatter"))').first().click();
  await page.waitForTimeout(600);
  const ta = page.locator('textarea[placeholder*="stream name"]');
  await ta.click(); await ta.press('ControlOrMeta+a'); await ta.type(EDIT, { delay: 12 });
  await page.waitForTimeout(800);
  await page.locator('button.nav-item:has(span:text("Overview"))').first().click();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: /save into/i }).first().click();
  await page.waitForTimeout(8000);
  wire.push({ t: 'MARK', at: 'after-save' });
  const msgs = await page.evaluate(() => [...document.querySelectorAll('p,span,div')]
    .map((e) => (e.children.length === 0 ? (e.textContent || '').trim() : ''))
    .filter((t) => /Couldn.t save|rejected|Saved into|Configuration saved|up to date|Save failed|Checking|API key/i.test(t) && t.length < 260).slice(0, 5));
  wire.push({ t: 'MSGS', msgs });
  for (const w of wire) console.log(JSON.stringify(w).slice(0, 220));
  const store = await (await fetch(`${BASE}/api/config/${VID}`)).json();
  console.log('FINAL store =', store.body?.config?.formatter_name || store.config?.formatter_name, '| expected', EDIT);
} finally { await browser.close().catch(() => {}); await fetch(`${BASE}/api/config/delete-user/${U}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) }).catch(() => {}); }
