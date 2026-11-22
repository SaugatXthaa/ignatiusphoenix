// Task 609 — local UI e2e: the Filtering tab after the move + the new filter
// groups, driven by a real browser (playwright chromium) against a booted
// :7331. Proofs:
//   ① the Resolutions grid + per-source caps drawer LIVE at the top of the
//     Filtering tab (above the quality groups, above Bitrate, above File size)
//     and are GONE from the Sources tab;
//   ② the three new ladders render with all pills selected + Unknown options;
//   ③ toggling a pill updates its state (real clicks);
//   ④ Save emits the new config keys with the right values (hdr_hdr10p=off
//     after the unselect, every other ladder key explicit on/off, the bitrate
//     pair only when set);
//   ⑤ zero console errors / page errors through the whole flow.
// Usage: node scripts/task609_ui_e2e_local.mjs [port]   (server already booted)
import { chromium } from 'playwright';

const arg = process.argv[2] || '7331';
const BASE = /^https?:\/\//.test(arg) ? arg.replace(/\/$/, '') : `http://127.0.0.1:${arg}`;
// The purge law (task599b: production never keeps throwaways) — when the
// run creates a save-dialog account on a REMOTE host, DELETE it afterwards.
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
// The boot takes ~10s cold (splash → legal consent → dashboard). Wait for the
// consent gate, click it, then wait for the dashboard nav (same helper shape
// as task520's p_clickConsent).
await page.waitForSelector('button:has-text("I CONSENT")', { timeout: 60000 });
try {
  const btn = page.locator('button:has-text("I CONSENT")');
  if (await btn.count() && await btn.isVisible().catch(() => false)) { await btn.click(); await page.waitForTimeout(1500); }
} catch { /* already consented */ }
// The dashboard renders after the sources registry lands.
await page.waitForSelector('button:has-text("Filtering")', { timeout: 60000 });

// Capture the save POST payload while the clicks run.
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

// ① Sources tab: no Resolutions section anymore. Nav clicks go through the
// DOM (the physical click can be intercepted by an overlay on some tabs — the
// same reason task520's helpers evaluate-click).
const navClick = async (label) => {
  const fired = await page.evaluate((lbl) => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().replace(/\d+$/, '') === lbl);
    if (b) { b.click(); return true; }
    return false;
  }, label);
  assert(fired, `nav click fired for ${label}`);
};
await navClick('Sources');
await page.waitForSelector('h3:has-text("Providers")', { timeout: 30000 });
const sourcesResolutions = await page.locator('h3:has-text("Resolutions")').count();
assert(sourcesResolutions === 0, `Sources tab: Resolutions section removed (found ${sourcesResolutions})`);
const sourcesCaps = await page.locator('button:has-text("Per-source caps")').count();
assert(sourcesCaps === 0, `Sources tab: per-source caps toggle removed (found ${sourcesCaps})`);

// ① Filtering tab: Resolutions FIRST, then Source types → Codecs → HDR →
//    Bitrate → File size (owner's order), per-source caps beside Resolutions.
await navClick('Filtering');
await page.waitForSelector('h3:has-text("Resolutions")', { timeout: 30000 });
const titles = await page.evaluate(() => [...document.querySelectorAll('h3.section-title')].map((el) => el.textContent.trim()));
// Task 610 re-aim (documented re-pin law): the Bitrate title now carries the
// (?) tooltip icon the owner's label-text removal relocated there, so the
// exact-match pin became startsWith. The intent (the section exists, in the
// owner's order) is unchanged.
const idx = (name) => titles.findIndex((t) => (name === 'Bitrate' ? t.startsWith(name) : t === name));
assert(idx('Resolutions') !== -1, 'Filtering tab: Resolutions section present');
assert(idx('Source types') !== -1, 'Filtering tab: Source types section present');
assert(idx('Codecs') !== -1, 'Filtering tab: Codecs section present');
assert(idx('HDR formats') !== -1, 'Filtering tab: HDR formats section present');
assert(idx('Bitrate') !== -1, 'Filtering tab: Bitrate section present');
assert(idx('File size') !== -1, 'Filtering tab: File size section present');
assert(idx('Resolutions') < idx('Source types'), 'Resolutions sits above the quality groups');
assert(idx('HDR formats') < idx('Bitrate'), 'quality groups sit above Bitrate');
assert(idx('Bitrate') < idx('File size'), 'Bitrate sits above File size (owner: options above file size and bitrate)');
const capsToggle = await page.locator('button:has-text("Per-source caps")').count();
assert(capsToggle >= 1, 'Filtering tab: per-source caps toggle present');

// ② the ladders: every pill selected by default; Unknown pills exist.
const pillState = await page.evaluate(() => {
  const sections = [...document.querySelectorAll('h3.section-title')];
  const grab = (name) => {
    const head = sections.find((el) => el.textContent.trim() === name);
    const sec = head?.closest('section');
    if (!sec) return null;
    const pills = [...sec.querySelectorAll('button.quality-pill')];
    return { count: pills.length, selected: pills.filter((p) => p.classList.contains('is-selected')).length, labels: pills.map((p) => p.textContent.trim()) };
  };
  return { st: grab('Source types'), vc: grab('Codecs'), hdr: grab('HDR formats'), res: grab('Resolutions') };
});
assert(pillState.res && pillState.res.count === 10, `Resolutions grid renders 10 pills (got ${pillState.res?.count})`);
assert(pillState.st && pillState.st.count === 12 && pillState.st.selected === 12, `Source types: 12 pills all selected (got ${pillState.st?.count}/${pillState.st?.selected})`);
assert(pillState.st && pillState.st.labels.includes('Unknown'), 'Source types: Unknown option present');
assert(pillState.vc && pillState.vc.count === 8 && pillState.vc.selected === 8, `Codecs: 8 pills all selected (got ${pillState.vc?.count}/${pillState.vc?.selected})`);
assert(pillState.vc && pillState.vc.labels.includes('Unknown'), 'Codecs: Unknown option present');
assert(pillState.hdr && pillState.hdr.count === 6 && pillState.hdr.selected === 6, `HDR formats: 6 pills all selected (got ${pillState.hdr?.count}/${pillState.hdr?.selected})`);
assert(pillState.hdr && pillState.hdr.labels.includes('Unknown'), 'HDR formats: Unknown option present');

// ③ real click: untick HDR10+, tick the min bitrate field.
await page.locator('h3:has-text("HDR formats")').locator('xpath=ancestor::section[1]').locator('button.quality-pill:has-text("HDR10+")').first().click();
await page.waitForTimeout(200);
const hdr10pNow = await page.evaluate(() => {
  const head = [...document.querySelectorAll('h3.section-title')].find((el) => el.textContent.trim() === 'HDR formats');
  const pill = [...head.closest('section').querySelectorAll('button.quality-pill')].find((p) => p.textContent.trim() === 'HDR10+');
  return pill.classList.contains('is-selected');
});
assert(hdr10pNow === false, 'real click: HDR10+ pill unselected');
const minRate = page.locator('#min-bitrate-mbps');
await minRate.fill('5');
await page.waitForTimeout(200);

// ④ Save — anonymous flow: the account chip opens the create-password dialog;
// fill it and press the dialog's primary Save Configuration (POST /api/config/
// save carries { config, password } — capture the body).
const chipFired = await page.evaluate(() => {
  const b = [...document.querySelectorAll('button.account-chip')].find((x) => x.textContent.includes('Default configuration'));
  if (b) { b.click(); return true; }
  return false;
});
assert(chipFired, 'save: the Default-configuration chip opened the save dialog');
await page.waitForSelector('#pw1-input', { timeout: 15000 });
await page.fill('#pw1-input', 'task609-verify');
await page.fill('#pw2-input', 'task609-verify');
await page.locator('.install-modal button.primary:has-text("Save Configuration")').click();
await page.waitForTimeout(4000);
assert(savePayload && savePayload.config, 'save POST captured with a config body');
if (savePayload?.config) {
  const cfg = savePayload.config;
  const keys = Object.keys(cfg);
  const stypeKeys = keys.filter((k) => k.startsWith('stype_'));
  const vcodecKeys = keys.filter((k) => k.startsWith('vcodec_'));
  const hdrKeys = keys.filter((k) => k.startsWith('hdr_'));
  assert(stypeKeys.length === 12, `save: 12 stype_ keys emitted (got ${stypeKeys.length})`);
  assert(vcodecKeys.length === 8, `save: 8 vcodec_ keys emitted (got ${vcodecKeys.length})`);
  assert(hdrKeys.length === 6, `save: 6 hdr_ keys emitted (got ${hdrKeys.length})`);
  assert(cfg.hdr_hdr10p === 'off', `save: hdr_hdr10p=off after the unselect (got ${JSON.stringify(cfg.hdr_hdr10p)})`);
  assert(cfg.hdr_dv === 'on' && cfg.hdr_unknown === 'on', 'save: the other HDR keys stay on');
  assert(cfg.stype_webdl === 'on' && cfg.stype_unknown === 'on' && cfg.vcodec_hevc === 'on', 'save: default ladder keys on');
  assert(Number(cfg.min_bitrate_mbps) === 5, `save: min_bitrate_mbps=5 rides (got ${JSON.stringify(cfg.min_bitrate_mbps)})`);
  assert(cfg.max_bitrate_mbps === undefined, 'save: max_bitrate_mbps absent when unset');
  // The res_* keys still ride (the move must not touch their wiring).
  assert(cfg.res_2160 === 'on' && cfg.res_unknown === 'on', 'save: res_* keys still emitted (move is UI-only)');
}

// ⑤ console/page errors. The no-DB sandbox boot answers /api/config/save with
// the documented 503 class ("User accounts are unavailable") — the battery's
// own no-DB 503 class; the save PAYLOAD proofs above already captured the
// request body, so that one console line is environment, not regression.
const saveNoDb = consoleErrors.filter((e) => /status of 503/.test(e));
const otherErrors = consoleErrors.filter((e) => !/status of 503/.test(e));
assert(pageErrors.length === 0, `zero page errors (got ${pageErrors.length}: ${pageErrors[0] || ''})`);
const cspErrors = consoleErrors.filter((e) => /Content Security Policy| Refused to /i.test(e));
assert(cspErrors.length === 0, `zero CSP violations (got ${cspErrors.length})`);
assert(otherErrors.length === 0, `zero console errors besides the no-DB save class (got ${otherErrors.length}: ${otherErrors[0] || ''})`);
console.log(`      (no-DB save 503 console lines tolerated: ${saveNoDb.length} — sandbox has no store configured)`);

// ⑥ the purge law: a REMOTE run that just created a save-dialog account
// deletes it (task599b — production never keeps throwaways). The save
// response carries userUUID; the delete endpoint takes the password.
if (IS_REMOTE && savePayload?.config) {
  const uuid = saveResponseJson?.userUUID || null;
  if (uuid) {
    const del = await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'task609-verify' }) });
    assert(del.status === 200, `throwaway account purged (${uuid.slice(0, 8)}… → HTTP ${del.status})`);
  } else {
    console.log('      (purge skipped — the save did not return a userUUID)');
  }
}

await browser.close();
console.log(fails ? `\n${fails} FAILURES` : '\nALL PASS');
process.exit(fails ? 1 : 0);
