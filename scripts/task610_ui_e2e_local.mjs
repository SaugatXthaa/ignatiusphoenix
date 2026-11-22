// Task 610 — local UI e2e: the Bitrate section's new Unknown toggle + the
// sticky applied-format marker, driven by a real browser (playwright
// chromium) against a booted :7331. Proofs:
//   ① the Bitrate section NO longer renders the "Keep streams between" label
//     text (owner removal) — the File size section keeps its own;
//   ② the "Keep streams with unknown bitrate" switch renders below the range
//     fields, default ON (the historical fail-open law), and a real click
//     toggles it (aria-checked follows, the Active-filters Bitrate row gains
//     "· unknown hidden" while off and loses it back on);
//   ③ the Save Configuration payload carries keep_unknown_bitrate="off"
//     exactly when the toggle is off (+ min_bitrate_mbps) — save-gated sync;
//   ④ the sticky marker (owner: "fix it to stay selected and editable without
//     removing the selected formats until i change to other formats or other
//     templates or if i import other formats"): after applying a saved format,
//     TYPING in the editor shows the Modified pill AND keeps the row's ✓ —
//     only a preset chip ("other templates") un-marks it, and re-applying the
//     row re-marks it;
//   ⑤ the new state never touches localStorage (no local browser storage);
//   ⑥ zero console errors / page errors besides the documented no-DB 503 class.
// Usage: node scripts/task610_ui_e2e_local.mjs [port]   (server already booted)
import { chromium } from 'playwright';

const arg = process.argv[2] || '7331';
const BASE = /^https?:\/\//.test(arg) ? arg.replace(/\/$/, '') : `http://127.0.0.1:${arg}`;
// The purge law (task599b: production never keeps throwaways) — a REMOTE run
// that just created a save-dialog account DELETES it after the restore leg.
const IS_REMOTE = /^https?:\/\//.test(arg);
let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (cond, m) => (cond ? ok(m) : bad(m));

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const consoleErrors = [];
const pageErrors = [];
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
page.on('pageerror', (e) => pageErrors.push(String(e)));

await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('button:has-text("I CONSENT")', { timeout: 60000 });
try {
  const btn = page.locator('button:has-text("I CONSENT")');
  if (await btn.count() && await btn.isVisible().catch(() => false)) { await btn.click(); await page.waitForTimeout(1500); }
} catch { /* already consented */ }
await page.waitForSelector('button:has-text("Filtering")', { timeout: 60000 });

let savePayload = null;
let saveResponseJson = null;
page.on('request', (req) => {
  if (req.method() === 'POST' && /\/api\/config\/save/.test(req.url())) {
    try { savePayload = JSON.parse(req.postData() || '{}'); } catch { /* leave null */ }
  }
});
page.on('response', async (resp) => {
  if (/\/api\/config\/save/.test(resp.url()) && resp.status() === 200) {
    try { saveResponseJson = await resp.json().catch(() => null); } catch { /* leave null */ }
  }
});

const navClick = async (label) => {
  const fired = await page.evaluate((lbl) => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().replace(/\d+$/, '') === lbl);
    if (b) { b.click(); return true; }
    return false;
  }, label);
  assert(fired, `nav click fired for ${label}`);
};

// ① + ② the Bitrate section: label text gone, Unknown toggle present + ON.
await navClick('Filtering');
await page.waitForSelector('h3:has-text("Resolutions")', { timeout: 30000 });
const bitrateProbe1 = await page.evaluate(() => {
  const head = [...document.querySelectorAll('h3.section-title')].find((el) => el.textContent.trim().startsWith('Bitrate'));
  if (!head) return null;
  const sec = head.closest('section');
  const row = [...sec.querySelectorAll('.option-row')].find((r) => r.textContent.includes('Keep streams with unknown bitrate'));
  const sw = row?.querySelector('button[role="switch"]');
  return {
    labelGone: !sec.textContent.includes('Keep streams between'),
    pageLabelCount: [...document.querySelectorAll('.option-label')].filter((el) => el.textContent.includes('Keep streams between')).length,
    rowPresent: Boolean(row),
    ariaChecked: sw?.getAttribute('aria-checked') ?? null,
    isOn: sw?.classList.contains('is-on') ?? null,
  };
});
assert(bitrateProbe1 && bitrateProbe1.labelGone, `Bitrate section: "Keep streams between" text removed (in-section present: ${bitrateProbe1 && !bitrateProbe1.labelGone})`);
assert(bitrateProbe1 && bitrateProbe1.pageLabelCount === 1, `exactly ONE "Keep streams between" label remains page-wide — File size's own (got ${bitrateProbe1?.pageLabelCount})`);
assert(bitrateProbe1 && bitrateProbe1.rowPresent, 'Bitrate section: "Keep streams with unknown bitrate" row present');
assert(bitrateProbe1 && bitrateProbe1.ariaChecked === 'true' && bitrateProbe1.isOn, `Unknown-bitrate switch defaults ON (aria-checked=${bitrateProbe1?.ariaChecked}, is-on=${bitrateProbe1?.isOn})`);

// Real click → OFF; the Active-filters Bitrate row reflects the drop.
await page.evaluate(() => {
  const head = [...document.querySelectorAll('h3.section-title')].find((el) => el.textContent.trim().startsWith('Bitrate'));
  const sw = [...head.closest('section').querySelectorAll('.option-row')].find((r) => r.textContent.includes('Keep streams with unknown bitrate')).querySelector('button[role="switch"]');
  sw.click();
});
await page.waitForTimeout(250);
const bitrateProbe2 = await page.evaluate(() => {
  const head = [...document.querySelectorAll('h3.section-title')].find((el) => el.textContent.trim().startsWith('Bitrate'));
  const sec = head.closest('section');
  const sw = [...sec.querySelectorAll('.option-row')].find((r) => r.textContent.includes('Keep streams with unknown bitrate')).querySelector('button[role="switch"]');
  const panel = [...document.querySelectorAll('h3.section-title')].find((el) => el.textContent.trim() === 'Active filters');
  const row = [...panel.closest('section').querySelectorAll(':scope > div > div')].find((r) => r.textContent.startsWith('Bitrate'));
  return { ariaChecked: sw.getAttribute('aria-checked'), isOn: sw.classList.contains('is-on'), panelRow: row ? row.textContent : null };
});
assert(bitrateProbe2.ariaChecked === 'false' && !bitrateProbe2.isOn, `real click: Unknown-bitrate switch OFF (aria-checked=${bitrateProbe2.ariaChecked})`);
assert(bitrateProbe2.panelRow && bitrateProbe2.panelRow.includes('unknown hidden'), `Active filters Bitrate row shows the drop (got "${bitrateProbe2.panelRow}")`);
// toggle back ON and OFF again — leave OFF for the save payload proof.
await page.evaluate(() => {
  const head = [...document.querySelectorAll('h3.section-title')].find((el) => el.textContent.trim().startsWith('Bitrate'));
  [...head.closest('section').querySelectorAll('.option-row')].find((r) => r.textContent.includes('Keep streams with unknown bitrate')).querySelector('button[role="switch"]').click();
});
await page.waitForTimeout(200);
const backOn = await page.evaluate(() => [...document.querySelectorAll('h3.section-title')].find((el) => el.textContent.trim().startsWith('Bitrate')).closest('section').querySelector('.option-row button[role="switch"]').getAttribute('aria-checked'));
assert(backOn === 'true', 'second click: switch back ON (toggle is fully interactive)');
await page.evaluate(() => {
  const head = [...document.querySelectorAll('h3.section-title')].find((el) => el.textContent.trim().startsWith('Bitrate'));
  [...head.closest('section').querySelectorAll('.option-row')].find((r) => r.textContent.includes('Keep streams with unknown bitrate')).querySelector('button[role="switch"]').click();
});
await page.waitForTimeout(200);
// min bitrate field rides too (payload proof below).
await page.locator('#min-bitrate-mbps').fill('5');
await page.waitForTimeout(200);

// ③ ④ the formatter sticky-✓ flow.
await navClick('Formatter');
await page.waitForSelector('label:has-text("Name Template")', { timeout: 30000 });
const nameArea = page.locator('textarea[placeholder="Enter a template for the stream name"]');
await nameArea.fill('{stream.title} T610');
await page.waitForTimeout(200);
// Save → naming dialog.
await page.locator('button.tool-button.is-primary').first().click();
await page.waitForSelector('#save-modal-title', { timeout: 15000 });
assert((await page.textContent('#save-modal-title')).includes('Save this format'), 'naming dialog opened in Save mode');
await page.fill('.install-modal input', 'Task610 fmt');
await page.locator('.install-modal-actions button:has-text("Save format")').click();
await page.waitForTimeout(500);
// The confirm lands on the Saved tab with the row applied.
const savedAfterCreate = await page.evaluate(() => {
  const listbox = document.querySelector('[role="listbox"][aria-label="Saved formats"]');
  if (!listbox) return null;
  const rows = [...listbox.querySelectorAll('[role="option"]')];
  return rows.map((r) => ({ sel: r.getAttribute('aria-selected') === 'true', text: r.textContent.trim().slice(0, 40) }));
});
assert(savedAfterCreate && savedAfterCreate.length >= 1, `saved library has ${savedAfterCreate?.length} row(s)`);
const applied = savedAfterCreate?.find((r) => r.sel);
assert(applied && applied.text.includes('✓') && applied.text.includes('Task610 fmt'), `created format applied: "${applied?.text}"`);

// Back to Editor; TYPE into the name textarea (the exact reported action).
await page.evaluate(() => {
  const b = [...document.querySelectorAll('.formatter-tabs button')].find((x) => x.textContent.trim() === 'Editor');
  b.click();
});
await page.waitForSelector('textarea[placeholder="Enter a template for the stream name"]', { timeout: 15000 });
await nameArea.fill('{stream.title} T610 edited');
await page.waitForTimeout(300);
const pillVisible = await page.locator('button.dirty-pill').count();
assert(pillVisible === 1, `typing lights the Modified pill (dirty-pill count ${pillVisible})`);

// THE FIX: the Saved tab still marks the previously applied format.
await page.evaluate(() => {
  const b = [...document.querySelectorAll('.formatter-tabs button')].find((x) => x.textContent.trim() === 'Saved');
  b.click();
});
await page.waitForTimeout(300);
const sticky = await page.evaluate(() => {
  const listbox = document.querySelector('[role="listbox"][aria-label="Saved formats"]');
  const row = [...listbox.querySelectorAll('[role="option"]')].find((r) => r.textContent.includes('Task610 fmt'));
  return { sel: row.getAttribute('aria-selected') === 'true', text: row.textContent.trim().slice(0, 40) };
});
assert(sticky.sel && sticky.text.includes('✓'), `STICKY: after editing, the Saved row stays applied ("${sticky.text}")`);

// "other templates": a preset chip un-marks (Task 203 law preserved).
await page.evaluate(() => {
  const b = [...document.querySelectorAll('.formatter-tabs button')].find((x) => x.textContent.trim() === 'Editor');
  b.click();
});
await page.waitForSelector('.preset-chip', { timeout: 15000 });
await page.locator('.preset-chip:has-text("Torrentio")').first().click();
await page.waitForTimeout(300);
await page.evaluate(() => {
  const b = [...document.querySelectorAll('.formatter-tabs button')].find((x) => x.textContent.trim() === 'Saved');
  b.click();
});
await page.waitForTimeout(300);
const unmarked = await page.evaluate(() => {
  const listbox = document.querySelector('[role="listbox"][aria-label="Saved formats"]');
  const row = [...listbox.querySelectorAll('[role="option"]')].find((r) => r.textContent.includes('Task610 fmt'));
  return { sel: row.getAttribute('aria-selected') === 'true', text: row.textContent.trim().slice(0, 40) };
});
assert(!unmarked.sel && !unmarked.text.includes('✓'), `preset switch un-marks the row (Task 203 law kept: "${unmarked.text}")`);
// re-apply the saved row → ✓ returns ("until i change to other formats").
await page.evaluate(() => {
  const listbox = document.querySelector('[role="listbox"][aria-label="Saved formats"]');
  const row = [...listbox.querySelectorAll('[role="option"]')].find((r) => r.textContent.includes('Task610 fmt'));
  row.querySelector('button').click();
});
await page.waitForTimeout(300);
const reApplied = await page.evaluate(() => {
  const listbox = document.querySelector('[role="listbox"][aria-label="Saved formats"]');
  const row = [...listbox.querySelectorAll('[role="option"]')].find((r) => r.textContent.includes('Task610 fmt'));
  return { sel: row.getAttribute('aria-selected') === 'true', text: row.textContent.trim().slice(0, 40) };
});
assert(reApplied.sel && reApplied.text.includes('✓'), `row re-applied after the preset detour ("${reApplied.text}")`);

// ③ Save Configuration — the payload carries the exact toggle + the marker.
const chipFired = await page.evaluate(() => {
  const b = [...document.querySelectorAll('button.account-chip')].find((x) => x.textContent.includes('Default configuration'));
  if (b) { b.click(); return true; }
  return false;
});
assert(chipFired, 'save: the Default-configuration chip opened the save dialog');
await page.waitForSelector('#pw1-input', { timeout: 15000 });
await page.fill('#pw1-input', 'task610-verify');
await page.fill('#pw2-input', 'task610-verify');
await page.locator('.install-modal button.primary:has-text("Save Configuration")').click();
await page.waitForTimeout(4000);
assert(savePayload && savePayload.config, 'save POST captured with a config body');
if (savePayload?.config) {
  const cfg = savePayload.config;
  assert(cfg.keep_unknown_bitrate === 'off', `save: keep_unknown_bitrate="off" after the untick (got ${JSON.stringify(cfg.keep_unknown_bitrate)})`);
  assert(Number(cfg.min_bitrate_mbps) === 5, `save: min_bitrate_mbps=5 rides (got ${JSON.stringify(cfg.min_bitrate_mbps)})`);
  assert(typeof cfg.formatter_active_id === 'string' && cfg.formatter_active_id.length > 0, 'save: formatter_active_id rides (the sticky marker is the persisted applied marker)');
  // The stored saved format carries the EDITED templates only via "Save
  // modified" — the library entry keeps the saved pair (the preset detour
  // reset the editor, so the library entry is untouched by typing).
  const lib = Array.isArray(cfg.formatter_templates) ? cfg.formatter_templates : [];
  const t610 = lib.find((t) => t.label === 'Task610 fmt');
  assert(t610 && String(t610.name).includes('T610'), `save: the saved format rides in formatter_templates (name=${JSON.stringify(t610?.name)})`);
}

// ⑤ the new state never touches localStorage.
const lsHits = await page.evaluate(() => Object.keys(localStorage).filter((k) => /unknown.?bitrate|keep_unknown/i.test(k)));
assert(lsHits.length === 0, `localStorage: no unknown-bitrate keys (got ${JSON.stringify(lsHits)})`);

// ⑥ REMOTE restore leg — the owner's sync law ("make those newly added
// options and settings syncs properly as per user configurations for all main
// uuid addon and all the config versions ... only apply settings and options
// after user saved the configuration"): reload + LOG IN with the just-created
// account and the saved state must come back through applyServerConfig —
// the Unknown-bitrate toggle restored OFF, the min field restored 5, and the
// applied-format marker restored ("1. ✓ Task610 fmt" without re-tapping).
let throwawayUuid = null;
if (IS_REMOTE && savePayload?.config) {
  throwawayUuid = saveResponseJson?.userUUID || null;
  if (throwawayUuid) {
    const loginPw = 'task610-verify';
    await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('button:has-text("I CONSENT"), [aria-label*="Log in with a saved"]', { timeout: 180000 });
    const c = page.locator('button:has-text("I CONSENT")');
    if (await c.isVisible().catch(() => false)) { await c.click(); await page.waitForTimeout(1500); }
    await page.waitForSelector('[aria-label*="Log in with a saved"]', { timeout: 120000 });
    await page.getByLabel("Log in with a saved configuration's UUID + password").click({ timeout: 40000 });
    await page.fill('#login-uuid-input', throwawayUuid);
    await page.fill('#login-pw-input', loginPw);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(12000); // applyServerConfig + the marker reactivation settle
    const restored = await page.evaluate(() => {
      const head = [...document.querySelectorAll('h3.section-title')].find((el) => el.textContent.trim().startsWith('Bitrate'));
      if (!head) return { navOk: false };
      const sec = head.closest('section');
      const sw = [...sec.querySelectorAll('.option-row')].find((r) => r.textContent.includes('Keep streams with unknown bitrate')).querySelector('button[role="switch"]');
      return {
        navOk: true,
        ariaChecked: sw.getAttribute('aria-checked'),
        minVal: document.querySelector('#min-bitrate-mbps')?.value ?? null,
      };
    });
    assert(restored.navOk && restored.ariaChecked === 'false', `SYNC: after reload+login the Unknown-bitrate toggle is restored OFF (got ${restored.ariaChecked ?? 'n/a'})`);
    assert(restored.navOk && restored.minVal === '5', `SYNC: min_bitrate_mbps restored (got ${JSON.stringify(restored.minVal)})`);
    // The formatter marker rides the same login.
    const clicked = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('nav.sidebar-nav .nav-item')].find((b) => b.textContent.includes('Formatter'));
      if (!btn) return false;
      btn.click(); return true;
    });
    assert(clicked, 'SYNC: Formatter nav reachable after login');
    await page.waitForTimeout(800);
    await page.locator('.formatter-tabs [data-tab=saved]').click();
    await page.waitForTimeout(600);
    const markerBack = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('[aria-label="Saved formats"] [role="option"]')];
      const row = rows.find((r) => r.textContent.includes('Task610 fmt'));
      return row ? { sel: row.getAttribute('aria-selected') === 'true', text: row.textContent.trim().slice(0, 30) } : null;
    });
    assert(markerBack && markerBack.sel && markerBack.text.includes('✓'), `SYNC: the applied-format marker restored after reload+login ("${markerBack?.text}")`);
  } else {
    console.log('      (restore leg skipped — the save did not return a userUUID)');
  }
} else if (!IS_REMOTE) {
  console.log('      (restore leg is remote-only — the no-DB sandbox answers login with the documented 503 class)');
}

// ⑦ the purge law: a REMOTE run deletes the throwaway account.
if (IS_REMOTE && throwawayUuid) {
  const del = await fetch(`${BASE}/api/config/delete-user/${throwawayUuid}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'task610-verify' }) });
  assert(del.status === 200, `throwaway account purged (${throwawayUuid.slice(0, 8)}… → HTTP ${del.status})`);
}

// ⑧ console/page errors — checked LAST so the remote login leg is covered too
// (the no-DB save 503 class is environment).
const otherErrors = consoleErrors.filter((e) => !/status of 503/.test(e));
assert(pageErrors.length === 0, `zero page errors (got ${pageErrors.length}: ${pageErrors[0] || ''})`);
const cspErrors = consoleErrors.filter((e) => /Content Security Policy| Refused to /i.test(e));
assert(cspErrors.length === 0, `zero CSP violations (got ${cspErrors.length})`);
assert(otherErrors.length === 0, `zero console errors besides the no-DB save class (got ${otherErrors.length}: ${otherErrors[0] || ''})`);

await browser.close();
console.log(fails ? `\n${fails} FAILURES` : '\nALL PASS');
process.exit(fails ? 1 : 0);
