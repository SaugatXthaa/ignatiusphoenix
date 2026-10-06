// Task 198: SERVER-SIDE-ONLY libraries e2e (user imgs 5051 + 5052).
// The user's report: a FRESH configuration page (never saved, no password)
// still showed the previous UUID's saved formatter templates in the Saved
// section (and could show its saved versions). Root cause: Task 196 kept
// phoenix-formatter-templates / phoenix-versions as "libraries that survive"
// in localStorage. Task 198 moves every library into the SAVED CONFIG
// (server-side sync only): boots empty, memory-only during the session,
// embedded by buildConfig() into /api/config/{save,update} payloads,
// restored ONLY by that UUID's login, emptied on sign-out.
//
// This local battery (no DATABASE_URL locally — account APIs 503, the full
// server round-trip is proven on prod by task198_prod_verify.mjs) asserts:
//   T1 poisoned legacy libraries (templates + versions + config) are PURGED
//      on boot and the page shows defaults everywhere (img 5051 fixed);
//   T2 creating a template + a version in an anonymous session never writes
//      localStorage (no local sync), and the version snapshot POST body is
//      library-free (no recursive nesting);
//   T3 the anonymous install URL stays bounded and serves a real manifest
//      (manifestPath strips the library fields);
//   T4 the corner chip is a real button wired to the Save Configuration flow
//      (img 5052): anonymous tap opens the Create Password dialog;
//   T5 sign-out semantics: nothing config-derived lingers in localStorage.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:7161';

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('PASS', label); } else { fail++; console.log('FAIL', label); } };

const browser = await chromium.launch({ args: ['--no-sandbox'] });

// A realistic previous-UUID payload: config mirror, saved templates, saved
// versions, editing provenance, activated marker — everything the old model
// persisted and a fresh page must NOT inherit.
async function freshPage({ poisoned = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  const posts = [];
  page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('[console] ' + m.text().slice(0, 200)); });
  if (poisoned) {
    await page.addInitScript(() => {
      const oldConfig = { source_castle: 'on', source_nxsha: 'on', res_1080: 'on', max_timeout: 40, sync_id: 'deadbeef00' };
      localStorage.setItem('phoenix-config', JSON.stringify(oldConfig));
      localStorage.setItem('phoenix-formatter-draft', JSON.stringify({ name: 'PrismDraft', description: 'draft' }));
      localStorage.setItem('phoenix-editing-template', 'tpl1');
      localStorage.setItem('phoenix-active-version', 'v1');
      localStorage.setItem('phoenix-formatter-templates', JSON.stringify([
        { id: 'tpl1', label: 'Old UUID format', name: 'GhostFormat', description: 'leaked from a previous uuid' },
        { id: 'tpl2', label: 'Another', name: 'PrismX', description: 'second leaked template' },
      ]));
      localStorage.setItem('phoenix-versions', JSON.stringify([
        { id: 'v1', label: 'Old UUID profile', config: oldConfig, at: 1700000000000 },
      ]));
    });
  }
  return { ctx, page, errs, posts };
}

// ── T1: poisoned legacy libraries — purged on boot, page shows defaults ──
{
  const { ctx, page, errs } = await freshPage({ poisoned: true });
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('text=Configuration Status', { timeout: 30000 });
  const text = await page.evaluate(() => document.body.innerText);

  // Formatter Saved tab: EMPTY (no GhostFormat / PrismX rows — img 5051).
  await page.click('button.nav-item:has-text("Formatter")');
  await page.waitForSelector('button.segmented-btn:has-text("Saved")', { timeout: 15000 });
  await page.click('button.segmented-btn:has-text("Saved")');
  await page.waitForTimeout(400);
  const savedText = await page.evaluate(() => document.body.innerText);
  ok(!savedText.includes('GhostFormat'), 'T1 previous-uuid format NOT in the Saved tab (img 5051)');
  ok(!savedText.includes('PrismX'), 'T1 second leaked template NOT in the Saved tab');
  ok(!savedText.includes('Old UUID format'), 'T1 leaked template label nowhere in the Saved tab');

  // Account tab: version list EMPTY (no "Old UUID profile" row).
  await page.click('button.nav-item:has-text("Account")');
  await page.waitForTimeout(400);
  const acctText = await page.evaluate(() => document.body.innerText);
  ok(!acctText.includes('Old UUID profile'), 'T1 previous-uuid version NOT listed on the Account tab');
  ok(!/Activated ✓/.test(acctText), 'T1 no Activated marker on a fresh boot');

  // localStorage: EVERY config-derived key purged (including both libraries).
  const ls = await page.evaluate(() => ({
    cfg: localStorage.getItem('phoenix-config'),
    draft: localStorage.getItem('phoenix-formatter-draft'),
    editing: localStorage.getItem('phoenix-editing-template'),
    active: localStorage.getItem('phoenix-active-version'),
    templates: localStorage.getItem('phoenix-formatter-templates'),
    versions: localStorage.getItem('phoenix-versions'),
  }));
  ok(ls.cfg === null && ls.draft === null && ls.editing === null && ls.active === null, 'T1 legacy config keys purged');
  ok(ls.templates === null && ls.versions === null, 'T1 library keys purged (server-side only now)');

  // Settings still boot to defaults (Task 196 behavior preserved).
  await page.click('button.nav-item:has-text("Overview")');
  await page.waitForTimeout(300);
  const ovText = await page.evaluate(() => document.body.innerText);
  const kpi = ovText.match(/SOURCES\s+(\d+)\s+(\d+) available/i);
  ok(kpi && kpi[1] === kpi[2], `T1 all sources selected by default (${kpi ? kpi[1] + '/' + kpi[2] : 'no match'})`);
  ok(!ovText.includes('GhostFormat') && !/Prism/.test(ovText), 'T1 Overview free of previous-uuid formatter data');
  ok(errs.filter((e) => e.startsWith('[pageerror]')).length === 0, 'T1 no page errors with poisoned storage');
  await ctx.close();
}

// ── T2: anonymous library creation never touches localStorage; snapshot
//        POST body carries no library fields ──
{
  const { ctx, page, errs, posts } = await freshPage();
  const versionBodies = [];
  await page.route('**/api/config/v*', (route) => {
    try { versionBodies.push(JSON.parse(route.request().postData() || '{}')); } catch {}
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('text=Configuration Status', { timeout: 30000 });

  // Create a saved format via the Editor → Save naming dialog.
  await page.click('button.nav-item:has-text("Formatter")');
  await page.waitForSelector('textarea', { timeout: 15000 });
  const areas = () => page.evaluate(() => Array.from(document.querySelectorAll('textarea')).map((t) => t.value));
  await page.evaluate(() => { const t = document.querySelectorAll('textarea')[0]; const s = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; s.call(t, 'Task198Format'); t.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.evaluate(() => { const t = document.querySelectorAll('textarea')[1]; const s = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; s.call(t, 'Task198 • {stream.quality}'); t.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('button.tool-button.is-primary');
  await page.waitForTimeout(300);
  await page.fill('input[aria-label="Format name"]', 'Task198 Template');
  await page.click('button:text-is("Save format")');
  await page.waitForTimeout(500);
  await page.click('button.segmented-btn:has-text("Saved")');
  await page.waitForTimeout(300);
  const savedText = await page.evaluate(() => document.body.innerText);
  ok(savedText.includes('Task198 Template'), 'T2 template created this session shows in the Saved tab');
  const lsMid = await page.evaluate(() => ({
    templates: localStorage.getItem('phoenix-formatter-templates'),
    versions: localStorage.getItem('phoenix-versions'),
  }));
  ok(lsMid.templates === null, 'T2 template creation wrote NO localStorage (server-side sync only)');
  ok(lsMid.versions === null, 'T2 no versions key after template creation either');

  // Save a config version via the Account tab.
  await page.click('button.nav-item:has-text("Account")');
  await page.waitForTimeout(300);
  await page.click('button:text-is("Save current as new")');
  await page.waitForTimeout(300);
  await page.fill('input[aria-label="Version name"]', 'Task198 V1');
  await page.click('button:text-is("Save version")');
  await page.waitForTimeout(700);
  const acctText = await page.evaluate(() => document.body.innerText);
  ok(acctText.includes('Task198 V1'), 'T2 version created this session shows on the Account tab');
  const lsAfter = await page.evaluate(() => ({
    templates: localStorage.getItem('phoenix-formatter-templates'),
    versions: localStorage.getItem('phoenix-versions'),
  }));
  ok(lsAfter.versions === null, 'T2 version creation wrote NO localStorage');
  ok(versionBodies.length >= 1, `T2 version snapshot store POST observed (${versionBodies.length})`);
  if (versionBodies.length) {
    const body = versionBodies[versionBodies.length - 1];
    ok(!('formatter_templates' in body) && !('local_versions' in body) && !('activated_version_id' in body), 'T2 version snapshot POST body carries NO library fields (no recursive nesting)');
    ok(typeof body.sync_id === 'string' && body.sync_id.length >= 4, 'T2 version snapshot keeps its own sync_id');
  }
  ok(errs.filter((e) => e.startsWith('[pageerror]')).length === 0, 'T2 no page errors during anonymous library flows');
  await ctx.close();
}

// ── T3: install-URL pipeline — the REAL shipping manifestPath must strip
//        library fields and stay bounded ──
// The anonymous install box is account-gated (post-save UI), so locally we
// exercise the SERVED code bytes directly: carve manifestPath +
// stripLibraries + compactConfigSegment (+ the LIB_KEYS constant) out of the
// exactly-as-deployed /public/configure.js and drive them with a config
// that carries a full library. Any regression that lets libraries reach the
// URL segment (huge install URLs) fails here.
{
  const { ctx, page, errs } = await freshPage();
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('text=Configuration Status', { timeout: 30000 });
  const result = await page.evaluate(async () => {
    const jsUrl = Array.from(document.querySelectorAll('script[type="module"]'))
      .map((s) => s.src).find((u) => u.includes('configure.js'));
    const src = await (await fetch(jsUrl)).text();
    const carve = (name) => {
      const asyncMarker = `async function ${name}(`;
      const plainMarker = `function ${name}(`;
      const start = src.includes(asyncMarker) ? src.indexOf(asyncMarker) : src.indexOf(plainMarker);
      if (start < 0) throw new Error('missing fn ' + name);
      const bodyStart = src.indexOf('{', start);
      let depth = 0, end = -1;
      for (let i = bodyStart; i < src.length; i++) {
        const c = src[i];
        if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
      }
      return src.slice(start, end);
    };
    const libKeys = src.match(/const LIB_KEYS = \[[^\]]*\];/);
    if (!libKeys) throw new Error('missing LIB_KEYS');
    // eslint-disable-next-line no-new-func
    const factory = new Function(libKeys[0] + '\n' + carve('stripLibraries') + '\n' + carve('compactConfigSegment') + '\n' + carve('manifestPath') + '\nreturn manifestPath;');
    const manifestPath = factory();
    // A config with a FULL library (2 templates + 2 versions + active id),
    // exactly what buildConfig() emits post-Task-198.
    const cfg = { sync_id: 'unittest0001', source_castle: 'on', res_1080: 'on', max_timeout: 15,
      formatter_name: 'F', formatter_description: 'D',
      formatter_templates: [{ id: 't1', label: 'A', name: 'NA', description: 'DA' }, { id: 't2', label: 'B', name: 'NB', description: 'DB' }],
      local_versions: [{ id: 'v1', label: 'V1', createdAt: new Date().toISOString(), config: { sync_id: 'v1', source_castle: 'on' } }, { id: 'v2', label: 'V2', createdAt: new Date().toISOString(), config: { sync_id: 'v2', source_castle: 'on' } }],
      activated_version_id: 'v2' };
    const path = await manifestPath(cfg);
    const decoded = decodeURIComponent(path);
    return {
      path,
      len: path.length,
      hasTemplates: decoded.includes('formatter_templates') || path.includes('%22formatter_templates%22'),
      hasVersions: decoded.includes('local_versions') || path.includes('%22local_versions%22'),
      hasActive: decoded.includes('activated_version_id') || path.includes('%22activated_version_id%22'),
    };
  });
  ok(result.path.startsWith('/') && result.path.endsWith('/manifest.json'), `T3 manifestPath returns a real path (${result.path.slice(0, 24)}…, ${result.len} chars)`);
  ok(result.len < 4096, `T3 install segment bounded with a full library (${result.len} chars)`);
  ok(!result.hasTemplates && !result.hasVersions && !result.hasActive, 'T3 library fields NEVER reach the URL segment (manifestPath strips them)');
  ok(errs.filter((e) => e.startsWith('[pageerror]')).length === 0, 'T3 no page errors');
  await ctx.close();
}

// ── T4: corner chip = Save Configuration shortcut (img 5052) ──
{
  const { ctx, page, errs } = await freshPage();
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('text=Configuration Status', { timeout: 30000 });
  const tag = await page.evaluate(() => document.querySelector('.sidebar-foot .account-chip')?.tagName);
  ok(tag === 'BUTTON', `T4 corner chip is a <button> (${tag})`);
  const subText = await page.evaluate(() => document.querySelector('.sidebar-foot .account-chip .account-sub')?.textContent || '');
  ok(/tap to save/i.test(subText), `T4 anonymous chip invites the save action ("${subText.trim()}")`);
  await page.click('.sidebar-foot .account-chip');
  await page.waitForTimeout(400);
  const dialogText = await page.evaluate(() => document.body.innerText);
  ok(dialogText.includes('Create Password'), 'T4 chip tap opens the SAME Create Password dialog as the Overview save-new flow');
  // Close via the dialog's own close button.
  await page.click('button[aria-label="Close"]');
  await page.waitForTimeout(250);
  const closed = await page.evaluate(() => !document.querySelector('.install-modal-backdrop'));
  ok(closed, 'T4 dialog closes cleanly after the chip-open');
  ok(errs.filter((e) => e.startsWith('[pageerror]')).length === 0, 'T4 no page errors');
  await ctx.close();
}

// ── T5: localStorage stays pristine across the whole session (no sync) ──
{
  const { ctx, page } = await freshPage();
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('text=Configuration Status', { timeout: 30000 });
  // Flip a few settings, browse tabs, toggle theme — then re-check storage.
  await page.click('button.nav-item:has-text("Sources")');
  await page.waitForSelector('button.provider-card', { timeout: 15000 });
  await page.locator('button.provider-card').first().click();
  await page.click('button.nav-item:has-text("Playback")');
  await page.waitForTimeout(300);
  await page.click('button.nav-item:has-text("Overview")');
  await page.waitForTimeout(300);
  const ls = await page.evaluate(() => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (/^phoenix-(config|formatter-templates|versions|formatter-draft|editing-template|active-version|sync-id)/.test(k)) out[k] = 'present';
    }
    return out;
  });
  const syncIdOk = ls['phoenix-sync-id'] === 'present'; // infra id, not config
  ok(Object.keys(ls).length === (syncIdOk ? 1 : 0), `T5 no config-derived keys in localStorage after edits (${JSON.stringify(ls)})`);
  ok(syncIdOk, 'T5 device sync id (anonymous install infrastructure) still present');
  await ctx.close();
}

await browser.close();
console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
