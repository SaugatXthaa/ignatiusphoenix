// Task 236 REPRODUCTION — config versions reset to "default" on the SECOND
// save (user: "if i change formatters, or any settings and do save changes
// again, then it will rest to default automatically and automatically changes
// sources from 4 sources to all 74 sources and default formatters").
//
// THE MECHANISM UNDER TEST (Task 235 follow machinery):
//   activatedVersionId is RESTORED from the server on every login (the
//   durable activated_version_id marker). On a PLAIN login (main dashboard
//   URL, no ?version= deep link) NO version activation applies — the draft
//   is the MAIN config. Yet draftSnapshotForActivatedVersion() still sees
//   the restored marker, compares the main draft against the version's
//   snapshot, declares "dirty" and EVERY ordinary Save pushes the MAIN
//   draft INTO the version — the version resets to the main config
//   (all-sources + default formatters = exactly the user's report).
//
// Scenario A (the clobber): plain login → marker restores Test → edit →
//   Save → the SAVE payload's Test snapshot must STILL be the 4-anime one.
// Scenario B (deep-link two saves — Task 235's own contract): gear deep
//   link → Test auto-activates → save → edit → save again → Test follows
//   with the SAME settings it was activated with (never the main config).
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:7161';
const UUID = '2361a111-2222-4333-8444-5555666677aa';
const V = { test: 'vtest236u1', aio: 'vaio236u1' };
const PASSWORD = 'task236-e2e-pw';

let pass = 0, fail = 0;
const t = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL:', msg); } };

// The version's own snapshot: 4 anime sources ONLY (the user's exact setup).
const TEST_SNAPSHOT = {
  source_anikage: 'on', source_animo: 'on', source_hianime: 'on', source_itachi: 'on',
  source_cinewave: 'off', source_vegamovies: 'off', source_watchseries: 'off',
  res_1080: 'on', max_timeout: 6, sync_id: V.test,
  formatter_name: 'AnimeFormat', formatter_description: '{stream.source} anime',
};
// The MAIN config: the AIO-style draft (cinewave on, default formatter —
// "all 74 sources and default formatters" from the report).
const MAIN_CONFIG = {
  sync_id: 'u' + UUID.replace(/-/g, ''),
  res_1080: 'on', max_timeout: 45,
  source_cinewave: 'on', source_vegamovies: 'on', source_anikage: 'on',
  source_animo: 'off', source_hianime: 'off', source_itachi: 'off',
  local_versions: [
    { id: V.test, label: 'Test', createdAt: '2026-10-10T00:00:00.000Z', config: TEST_SNAPSHOT },
    { id: V.aio, label: 'AIO', createdAt: '2026-10-10T00:00:00.000Z', config: {
      source_cinewave: 'on', source_vegamovies: 'on', res_1080: 'on', max_timeout: 45, sync_id: V.aio } },
  ],
  activated_version_id: V.test,
};

const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const updateCalls = [];
  let configVersion = 1770002000000;
  await context.route(`**/api/config/load/${UUID}`, (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: MAIN_CONFIG }),
  }));
  await context.route(`**/api/config/library/${UUID}`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: ++configVersion }) }));
  await context.route(new RegExp(`/api/config/${V.test}$`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: V.test }) }));
  await context.route(`**/api/config/update/*`, (route) => {
    try { updateCalls.push(JSON.parse(route.request().postData() || '{}')); } catch { updateCalls.push(null); }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configVersion: ++configVersion }) });
  });
  await context.route(`**/api/install-hints/${UUID}`, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, versions: {} }),
  }));

  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));
  const toggleSource = async (name) => {
    await page.locator(`.provider-card:has(.provider-name:text-is("${name}"))`).click();
    await page.waitForTimeout(250);
  };
  const saveFromOverview = async () => {
    await page.locator('button.nav-item:has(span:text("Overview"))').click();
    await page.locator('button.primary:has-text("Save Configuration")').click();
    await page.waitForTimeout(1200);
  };

  // ══ SCENARIO A — the clobber: PLAIN login (no ?version=) + ordinary save ══
  await page.goto(`${BASE}/stremio/${UUID}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#login-uuid-input', { timeout: 30000 });
  await page.fill('#login-pw-input', PASSWORD);
  await page.locator('.install-modal:has(#login-uuid-input) button.primary', { hasText: 'Load' }).click();
  await page.waitForSelector('#login-uuid-input', { state: 'detached', timeout: 20000 });
  await page.waitForTimeout(800);

  // plain login restores the MAIN config — CineWave selected, Test NOT applied
  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForSelector('.provider-card', { timeout: 15000 });
  const cineSel = await page.locator('.provider-card.is-selected:has(.provider-name:text("CineWave"))').count();
  t(cineSel === 1, 'A: plain login restores the MAIN config (CineWave selected)');

  // the user edits a setting (formatter preset = their "change formatters")
  await page.locator('button.nav-item:has(span:text("Formatter"))').click();
  await page.waitForTimeout(400);
  const presetChip = page.locator('.preset-chip, [class*="preset"]').filter({ hasText: 'Compact' }).first();
  if (await presetChip.count()) { await presetChip.click(); await page.waitForTimeout(300); }
  else { console.log('  (no Compact preset chip found — toggling a source instead)'); await page.locator('button.nav-item:has(span:text("Sources"))').click(); await toggleSource('AniKage'); }

  await saveFromOverview();

  t(updateCalls.length === 1, `A: the update PUT fired once (got ${updateCalls.length})`);
  const upd = updateCalls[0];
  const updTest = upd && upd.config && Array.isArray(upd.config.local_versions) ? upd.config.local_versions.find((v) => v.id === V.test) : null;
  t(Boolean(updTest) && updTest.config && updTest.config.source_cinewave === 'off' && updTest.config.source_anikage === 'on',
    'A: THE BUG — the SAVE payload clobbered the Test snapshot with the MAIN draft (cinewave on / anikage off inside the version)');
  const updTestSources = updTest && updTest.config ? ['source_anikage', 'source_animo', 'source_hianime', 'source_itachi'].filter((k) => updTest.config[k] === 'on').length : -1;
  t(updTestSources === 4, `A: Test snapshot still holds exactly its 4 anime sources (got ${updTestSources})`);
  const updTestFmt = updTest && updTest.config ? updTest.config.formatter_name : null;
  t(updTestFmt === 'AnimeFormat', `A: Test snapshot keeps its own formatter ("AnimeFormat", got ${JSON.stringify(updTestFmt)})`);

  // ══ SCENARIO B — deep link, two in-session saves (Task 235 contract) ══
  updateCalls.length = 0;
  await page.goto(`${BASE}/stremio/${UUID}/configure?version=${V.test}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#login-uuid-input', { timeout: 30000 });
  await page.fill('#login-pw-input', PASSWORD);
  await page.locator('.install-modal:has(#login-uuid-input) button.primary', { hasText: 'Load' }).click();
  await page.waitForSelector('#login-uuid-input', { state: 'detached', timeout: 20000 });
  await page.waitForTimeout(800);

  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForSelector('.provider-card', { timeout: 15000 });
  const testSel = await page.locator('.provider-card.is-selected').count();
  t(testSel === 4, `B: deep-link auto-activation applied the 4-anime Test snapshot (got ${testSel} selected)`);

  // first save — heals (Task 235) ✓
  await toggleSource('Itachi'); // off→on (already on? then it flips off — either way a REAL edit)
  await toggleSource('Itachi'); // back on — draft = the 4 anime again
  await saveFromOverview();
  t(updateCalls.length === 1, `B: first save fired (got ${updateCalls.length})`);
  let updTest2 = updateCalls[0] && updateCalls[0].config && Array.isArray(updateCalls[0].config.local_versions) ? updateCalls[0].config.local_versions.find((v) => v.id === V.test) : null;
  let n2 = updTest2 && updTest2.config ? ['source_anikage', 'source_animo', 'source_hianime', 'source_itachi'].filter((k) => updTest2.config[k] === 'on').length : -1;
  t(n2 === 4, `B: after the first save Test still holds the 4 anime sources (got ${n2})`);

  // second save — the user's exact report: change formatters, save again
  await page.locator('button.nav-item:has(span:text("Playback"))').click();
  await page.waitForTimeout(300);
  const timeoutBtn = page.locator('button:has-text("30s")').first();
  if (await timeoutBtn.count()) { await timeoutBtn.click(); await page.waitForTimeout(300); }
  await saveFromOverview();
  t(updateCalls.length === 2, `B: second save fired (got ${updateCalls.length})`);
  updTest2 = updateCalls[1] && updateCalls[1].config && Array.isArray(updateCalls[1].config.local_versions) ? updateCalls[1].config.local_versions.find((v) => v.id === V.test) : null;
  n2 = updTest2 && updTest2.config ? ['source_anikage', 'source_animo', 'source_hianime', 'source_itachi'].filter((k) => updTest2.config[k] === 'on').length : -1;
  t(n2 === 4, `B: after the SECOND save Test STILL holds the 4 anime sources (got ${n2})`);
  const fmt2 = updTest2 && updTest2.config ? updTest2.config.formatter_name : null;
  t(fmt2 === 'AnimeFormat', `B: Test keeps its own formatter after the second save (got ${JSON.stringify(fmt2)})`);

  await browser.close();
} catch (e) {
  console.log('  FATAL:', String(e).slice(0, 400));
  fail++;
  try { await browser.close(); } catch {}
}
console.log(`task236_repro_clobber: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
