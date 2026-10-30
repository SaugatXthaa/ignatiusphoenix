// Task 195 prod verify — logo/manifest URLs, double-slash healing, uuid
// configURL, durable uploads, and the FULL gear deep-link account flow
// (create -> wrong password reject -> correct password load -> session UI).
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const REF_IMGS = [
  ['7ae82afd-img_5032.jpg', '/home/z/my-project/phoenix-analysis/research/task195_imgs/7ae82afd-img_5032.jpg'],
  ['b3d7de84-img_5044.png', '/home/z/my-project/phoenix-analysis/research/task195_imgs/b3d7de84-img_5044.png'],
  ['ec4ac823-img_5045.png', '/home/z/my-project/phoenix-analysis/research/task195_imgs/ec4ac823-img_5045.png'],
  ['a84111cc-img_5046.png', '/home/z/my-project/phoenix-analysis/research/task195_imgs/a84111cc-img_5046.png'],
];

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log('PASS', label, extra); }
  else { fail++; console.log('FAIL', label, extra); }
};

const j = async (path, opts) => { const r = await fetch(BASE + path, opts); return { r, body: await r.json().catch(() => null) }; };

// 1. manifest: version + single-slash logo + generic configURL
{
  const { body: m } = await j('/manifest.json');
  // Task 200: version-current assertion (was hard-coded 1.7.0).
  ok(m?.version === '1.7.8', 'P1 manifest version 1.7.8', `got ${m?.version}`);
  ok(typeof m?.logo === 'string' && m.logo.startsWith(BASE + '/public/logo.png'), 'P1 logo single-slash request-derived', m?.logo);
  ok(m?.configURL === `${BASE}/configure`, 'P1 generic configURL', m?.configURL);
}

// 2. legacy double-slash logo URL (pre-195 installed addons) heals
{
  const r = await fetch(BASE + '//public/logo.png?v=1.4.29');
  ok(r.status === 200 && (r.headers.get('content-type') || '').includes('image/png'), 'P2 legacy //public/logo.png heals to 200 image/png', String(r.status));
}

// 3. uuid manifest: configURL scoped to the uuid
{
  const uuid = crypto.randomUUID();
  const { body: m } = await j(`/stremio/${uuid}/manifest.json`);
  ok(m?.configURL === `${BASE}/stremio/${uuid}/configure`, 'P3 account manifest configURL uuid-scoped', m?.configURL);
  const r = await fetch(`${BASE}/stremio/${uuid}/configure`);
  const html = await r.text();
  // Task 200: busters current (v=159/v=150 since Task 209b) — the substance is
  // still the ABSOLUTE paths.
  ok(r.status === 200 && html.includes('src="/public/configure.js?v=159"') && html.includes('href="/public/configure.css?v=150"'), 'P3 deep-link shell serves ABSOLUTE asset paths', String(r.status));
}

// 4. durable upload: DB-backed (durable:true) + single-slash URL + served
{
  // 4x4 red PNG
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFUlEQVR42mNk+M+ACzDhVQ4CAAvwATUQQtOHAAAAAElFTkSuQmCC', 'base64');
  const up = await fetch(`${BASE}/api/upload?name=task195_prod.png`, { method: 'POST', body: png, headers: { 'Content-Type': 'image/png' } });
  const ub = await up.json().catch(() => null);
  ok(up.status === 200 && ub?.ok && ub?.durable === true, 'P4 upload durable:true (bytes in Neon)', JSON.stringify(ub));
  ok(typeof ub?.url === 'string' && !ub.url.includes('//public/'), 'P4 upload URL single-slash', ub?.url);
  const path = new URL(ub.url).pathname;
  const g = await fetch(BASE + path);
  ok(g.status === 200 && (g.headers.get('content-type') || '').includes('image/png'), 'P4 uploaded image served back', String(g.status));
}

// 5. reference screenshots re-uploaded durably (old URLs died with the wipe)
// Task 209b: this checkout no longer carries research/task195_imgs/ (the bytes
// were made durable in Neon during Task 195's own run) — SKIP cleanly instead
// of crashing, so the suite survives repo re-clones.
for (const [name, file] of REF_IMGS) {
  let buf;
  try { buf = (await import('fs')).readFileSync(file); }
  catch { console.log(`  SKIP P5 ${name} — local copy absent (already durable in Neon)`); continue; }
  const up = await fetch(`${BASE}/api/upload?name=${encodeURIComponent(name)}`, { method: 'POST', body: buf, headers: { 'Content-Type': name.endsWith('.png') ? 'image/png' : 'image/jpeg' } });
  const ub = await up.json().catch(() => null);
  ok(up.status === 200 && ub?.durable === true, `P5 ${name} re-uploaded durable`, ub?.url);
}

// 6. FULL gear deep-link flow with a REAL account (save -> deep link ->
//    wrong password rejected -> correct password loads -> session UI)
{
  const password = 'task195-' + Math.random().toString(36).slice(2, 8);
  const config = {
    selectedSources: { castle: true, nxsha: true },
    selectedQualities: { res_1080: true, res_720: true },
    subtitlesDisabled: false, disableDirect: false, qualityLimits: {},
    groupBy: 'none', sortBy: 'quality', providerOrder: ['castle', 'nxsha'],
    maxTimeout: 15, minSizeGb: '', maxSizeGb: '',
  };
  const save = await j('/api/config/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config, password }) });
  ok(save.r.status === 200 && save.body?.userUUID, 'P6 account created via /api/config/save', JSON.stringify(save.body).slice(0, 120));
  const uuid = save.body.userUUID;

  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(`${BASE}/stremio/${uuid}/configure`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('#login-modal-title', { timeout: 60000 });
  const pre = await page.inputValue('#login-uuid-input');
  ok(pre.toLowerCase() === String(uuid).toLowerCase(), 'P6 dialog auto-opened with the install uuid locked');
  ok((await page.getAttribute('#login-uuid-input', 'readonly')) !== null, 'P6 uuid field readonly');

  // wrong password -> honest rejection
  await page.fill('#login-pw-input', 'definitely-wrong-' + password);
  await page.locator('.install-modal-actions button:has-text("Load")').click();
  let rejected = false;
  for (let i = 0; i < 20 && !rejected; i++) { await page.waitForTimeout(1500); rejected = (await page.evaluate(() => document.body.innerText)).includes('Invalid UUID or password'); }
  ok(rejected, 'P6 wrong password rejected with the reference error');

  // correct password -> loads, session UI flips (CSS uppercases section
  // titles — innerText returns rendered casing, so compare case-insensitively)
  await page.fill('#login-pw-input', password);
  await page.locator('.install-modal-actions button:has-text("Load")').click();
  let loaded = false;
  for (let i = 0; i < 30 && !loaded; i++) { await page.waitForTimeout(1500); const t = await page.evaluate(() => document.body.innerText); loaded = /your configuration/i.test(t) && !/load saved configuration/i.test(t); }
  ok(loaded, 'P6 correct password loads the configuration (dialog closes, Your Configuration appears)');
  const after = await page.evaluate(() => document.body.innerText);
  ok(/Saved configuration/i.test(after) && /Stored in database/i.test(after), 'P6 sidebar chip now reads Saved configuration · Stored in database');
  ok(after.includes(uuid.slice(0, 8)), 'P6 sidebar chip shows the session uuid');
  // the Install URL lives in a readonly input — innerText never shows input
  // values, so read the value directly
  const installUrlVal = await page.inputValue('input[aria-label="Install URL"]');
  ok(installUrlVal === `${BASE}/stremio/${uuid}/manifest.json`, 'P6 install URL is the account URL', installUrlVal);
  ok(after.includes('Details') === false || (await page.locator('button:has-text("Details")').count()) === 0, 'P6 Details option still absent');
  const detailsCount = await page.locator('button:has-text("Details")').count();
  ok(detailsCount === 0, 'P6 no Details button in the DOM');
  ok(errs.length === 0, 'P6 no page errors through the whole flow', errs.join(' | ').slice(0, 160));
  await ctx.close();
  await browser.close();
}

// 7. streams sanity (core delivery untouched)
{
  const r = await fetch(`${BASE}/debug/source/castle?mode=movie&id=tt1375666`, { headers: { 'x-debug-bypass-cache': '1' } }).catch(() => null);
  if (r && r.ok) {
    const b = await r.json().catch(() => null);
    const n = Array.isArray(b?.streams) ? b.streams.length : (typeof b?.count === 'number' ? b.count : 0);
    ok(n > 0, 'P7 castle delivers for Inception (core sanity)', `count=${n}`);
  } else {
    console.log('SKIP P7 (debug route unavailable)');
  }
}

console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
