#!/usr/bin/env node
// Task 627 — CONSENT GATE REMOVAL (supersedes the Task-393/395 gate pins).
// User order: "remove the legal disclaimer from showing when user refresh or
// open configuration ui, and also remove I DONOT CONSENT option for legal
// disclaimer, don't remove legal disclaimer from the bottom footer, only
// remove from showing while login and opening the configuration ui page every
// time. Do a clean proper code without mess up and remove unwanted codes and
// files before that verify first if there is any references or connection to
// others. Do not break others."
//
// Shipped:
//   ① configure.js — the EVERY-LOAD consent gate and its 404 landing page
//     are GONE: no legalAgreed/legalDeclined state, no LEGAL_CONSENT_KEY,
//     no I CONSENT / I DO NOT CONSENT buttons, no data-legal-key stamp.
//     The dashboard renders directly on every load/refresh/login.
//   ② The footer's TWO SEPARATE notices are KEPT verbatim — Privacy Policy
//     and Disclaimer modals (LegalDisclaimerBody / PrivacyPolicyBody), both
//     footer links, both closable. The legal text is unchanged.
//   ③ configure.css — the gate-only styles are removed
//     (.legal-gate-backdrop/-modal/-actions, .legal-decline-btn,
//     .legal-notfound*); the shared body typography (.legal-gate-body,
//     .legal-doc-*) and the footer styles remain.
//   ④ The stale Task-392 device flag is still scrubbed at boot (old browsers
//     keep no consent state; the scrub list stays explicit).
// §1 static source pins (configure.js / css / html / status.html / server)
// §2 real-server E2E: pages + bumped asset pins serve 200, the served
//    configure.js bytes carry NO gate and the kept footer notices, the
//    manifest is untouched.
// Run: node scripts/task393_consent_unit.mjs  (boots its own server on 7167)

import { spawn } from 'child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} → ${String(got).slice(0, 400)}`); }
};

const ROOT = '/home/z/my-project/phoenix-analysis';
const js = fs.readFileSync(path.join(ROOT, 'public/configure.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public/configure.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public/configure.html'), 'utf8');
const statusHtml = fs.readFileSync(path.join(ROOT, 'public/status.html'), 'utf8');
const srv = fs.readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');

// ══ §1 static source pins ═══════════════════════════════════════════════════
console.log('§1 static source pins (configure page)');

// ① The gate machinery is GONE — every identifier, render branch and button.
{
  t('gate early-return is GONE', !js.includes('if (!legalAgreed) {'));
  t('legalAgreed state is GONE', !js.includes('legalAgreed'));
  t('legalDeclined state is GONE', !js.includes('legalDeclined'));
  t('LEGAL_CONSENT_KEY is GONE', !js.includes('LEGAL_CONSENT_KEY'));
  t('I CONSENT button is GONE', !js.includes('"I CONSENT"'));
  t('I DO NOT CONSENT button is GONE', !js.includes('"I DO NOT CONSENT"'));
  t('data-legal-key stamp is GONE', !js.includes('data-legal-key'));
  t('404 landing page is GONE', !js.includes('if (legalDeclined) {') && !js.includes('legal-notfound'));
  t('decline 404 title swap is GONE', !js.includes('document.title = "404 Not Found"'));
  t('the gate renders-above-loading comment is GONE', !js.includes('declined wins over !legalAgreed'));

  // The loading gate is now the FIRST render barrier (registry load).
  const loadGateIdx = js.indexOf('if (!sourcesReady || !selectedSources) {\n    if (sourcesError) {');
  t('loading gate still exists', loadGateIdx > 0, loadGateIdx);

  // Dead CSS is GONE — gate-only classes must not ship.
  t('css: gate backdrop/modal/actions styles are GONE', !css.includes('.legal-gate-backdrop') && !css.includes('.legal-gate-modal') && !css.includes('.legal-gate-actions'));
  t('css: decline button style is GONE', !css.includes('.legal-decline-btn'));
  t('css: 404 landing styles are GONE', !css.includes('.legal-notfound'));
  t('css: consent button style is GONE', !css.includes('.legal-consent-btn'));
}

// ② The legal TEXT is untouched and the footer notices are KEPT.
{
  t('LegalDisclaimerBody still defined', js.includes('function LegalDisclaimerBody()'));
  t('LEGAL_ADDON_NAME is PhoeniX', js.includes('const LEGAL_ADDON_NAME = "PhoeniX";'));
  t('all four sections of the legal copy present', ['How it works:', 'The developer of ', 'User Responsibility:', 'DMCA / Copyright Takedown:'].every((s) => js.includes(s)));
  t('AS-IS warranty line present', js.includes('without warranty of any kind'));
  t('DMCA contact line present', js.includes('the hosting websites or file hosts rather than to this website'));
  t('lead no-hosting phrase is bold', js.includes('h("strong", null, "does NOT host, store, upload, encode, or distribute any media files")'));
  t('third-party-servers phrase is bold', js.includes('"directly from those third-party servers"'));
  t('solely responsible is bold', js.includes('"solely responsible"'));
  t('AS IS is bold', js.includes('h("strong", null, "\\u201CAS IS\\u201D")'));

  t('PrivacyPolicyBody exists (the plain-language notice)', js.includes('function PrivacyPolicyBody()'));
  t('privacy lead: does not hold your personal data', js.includes('" does not hold your personal data. "'));
  t('privacy notice names the honest truth (saved configuration under UUID+password)', js.includes('The only data that exists — your own saved configuration:'));
  t('privacy notice names the erase path (Danger Zone → Delete account)', js.includes('"Danger Zone → Delete account"'));
  t('privacy cross-reference points at the footer Disclaimer notice', js.includes('the Disclaimer notice in the footer has the full detail') && !js.includes('see the Legal Disclaimer below'));

  t('noticeOpen state exists (null | "privacy" | "disclaimer")', /const \[noticeOpen, setNoticeOpen\] = useState\(null\);/.test(js));
  const privacyIdx = js.indexOf('noticeOpen === "privacy" ? h("div", { className: "install-modal-backdrop"');
  const disclaimerIdx = js.indexOf('noticeOpen === "disclaimer" ? h("div", { className: "install-modal-backdrop"');
  t('privacy modal branch exists (privacy-only)', privacyIdx > 0, privacyIdx);
  t('disclaimer modal branch exists (disclaimer-only)', disclaimerIdx > 0, disclaimerIdx);
  t('privacy modal renders ONLY PrivacyPolicyBody (no disclaimer inside)', privacyIdx > 0 && (() => { const seg = js.slice(privacyIdx, privacyIdx + 1400); return seg.includes('h(PrivacyPolicyBody)') && !seg.includes('LegalDisclaimerBody'); })());
  t('disclaimer modal renders ONLY LegalDisclaimerBody', disclaimerIdx > 0 && (() => { const seg = js.slice(disclaimerIdx, disclaimerIdx + 1400); return seg.includes('h(LegalDisclaimerBody)') && !seg.includes('PrivacyPolicyBody'); })());
  t('both notice modals are closable (✕ + Close + backdrop-dismiss)', privacyIdx > 0 && disclaimerIdx > 0 && (js.slice(privacyIdx, privacyIdx + 1400).includes('install-modal-close')) && (js.slice(disclaimerIdx, disclaimerIdx + 1400).includes('install-modal-close')));

  const footIdx = js.indexOf('h("footer", { className: "app-footer" }');
  t('app-footer exists', footIdx > 0, footIdx);
  t('footer sits AFTER the content div (bottom of .main-col)', footIdx > js.indexOf('className: "content"'), footIdx);
  t('footer carries NO app-footer-text span at all', !js.includes('app-footer-text'));
  t('footer link 1 is Privacy Policy (opens the privacy-only modal)', /onClick: \(\) => setNoticeOpen\("privacy"\), "aria-haspopup": "dialog" \}, "Privacy Policy"/.test(js));
  t('footer link 2 is Disclaimer BESIDE it (opens the disclaimer-only modal)', /onClick: \(\) => setNoticeOpen\("disclaimer"\), "aria-haspopup": "dialog" \}, "Disclaimer"/.test(js));
  t('Privacy Policy link comes FIRST, Disclaimer beside it', (() => { const seg = js.slice(footIdx, footIdx + 1200); const p = seg.indexOf('"Privacy Policy"'); const d = seg.indexOf('"Disclaimer"'); return p >= 0 && d > p; })());
  t('footer CSS ships', css.includes('.app-footer') && css.includes('.app-footer-link'));

  // Shared body typography: both footer modals still ride .legal-gate-body.
  t('footer modals still use the shared legal-gate-body class', (js.match(/className: "legal-gate-body"/g) || []).length >= 2);
  t('css: shared body + notice-modal + doc styles still ship', css.includes('.legal-gate-body') && css.includes('.legal-notice-modal') && css.includes('.legal-doc-lead'));
}

// ③ The purged browser — zero legal state survives (the Task-392 scrub stays).
{
  const purgeBlock = js.slice(js.indexOf('localStorage.removeItem(LS.config);'), js.indexOf('} catch {}', js.indexOf('localStorage.removeItem(LS.config);')));
  t('boot purge scrubs the obsolete Task-392 consent flag', purgeBlock.includes('localStorage.removeItem("phoenix-legal-agreed")'), purgeBlock.slice(-200));
  t('no localStorage.clear() anywhere (the purge stays an explicit list)', !js.includes('localStorage.clear()'));
}

// ④ Asset pins bumped (stale-cache class).
{
  // Task 523 re-aim, carried forward: the pins ride the CURRENT tags
  // (css v=271 / js v=303 since Task 604) — the forward-only re-tag chain;
  // the suite's intent is 'the html pins the FRESH tag' so caches bust.
  t('configure.html pins css v=271 (Task 537, forward-only)', html.includes('/public/configure.css?v=271'));
  t('configure.html pins js v=303 (forward-only re-tag chain; Task 604 bump)', html.includes('/public/configure.js?v=303'));
  t('no stale v=263/v=273/v=275 pins remain', !html.includes('configure.css?v=263') && !html.includes('configure.js?v=273') && !html.includes('configure.js?v=275'));
}

console.log('§1b static source pins (status page parity)');

// ⑤ status.html — split notices, two footer links, bold one-liner (KEPT).
{
  t('status footer gains BOTH legal buttons (Privacy Policy + Disclaimer)', /const legalBtn = h\("button", \{ type: "button", class: "footer-legal-btn", text: "Privacy Policy" \}\);[\s\S]*?const disclaimerBtn = h\("button", \{ type: "button", class: "footer-legal-btn", text: "Disclaimer" \}\);/.test(statusHtml));
  t('status buttons wired to the two openers', statusHtml.includes('legalBtn.addEventListener("click", openPrivacyModal)') && statusHtml.includes('disclaimerBtn.addEventListener("click", openDisclaimerModal)'));
  t('status openLegalModal(kind) builds each notice modal', /function openLegalModal\(kind\) \{[\s\S]*?kind === "disclaimer" \? buildLegalDoc\(\) : buildPrivacyDoc\(\)/.test(statusHtml));
  t('status embed mode still drops the footer (links cannot double-render in the dashboard iframe)', /if \(EMBED_MODE\) \{[\s\S]*?document\.body\.classList\.add\("embed-mode"\);/.test(statusHtml));
  t('status privacy doc mirrors the copy (same section headings)', ['What we never collect:', 'The only data that exists — your own saved configuration:', 'Danger Zone → Delete account', 'In one sentence: '].every((s) => statusHtml.includes(s)));
  t('status disclaimer mirrors the copy (same section headings + bold)', ['How it works:', 'User Responsibility:', 'DMCA / Copyright Takedown:', 'without warranty of any kind', 'b("does NOT host, store, upload, encode, or distribute any media files")'].every((s) => statusHtml.includes(s)));
  t('status cross-reference points at the footer Disclaimer notice', statusHtml.includes('the Disclaimer notice in the footer has the full detail') && !statusHtml.includes('see the Legal Disclaimer below'));
  t('status modals closable (Close + backdrop + Escape)', statusHtml.includes('backdrop.addEventListener("mousedown"') && statusHtml.includes('if (e.key === "Escape")'));
  t('status light theme handled (:root[data-theme="light"] backdrop)', statusHtml.includes(':root[data-theme="light"] .legal-backdrop'));
  t('status page has NO consent gate either', !statusHtml.includes('I DO NOT CONSENT') && !statusHtml.includes('legalAgreed'));
}

// ⑥ Server version bump.
{
  t('VERSION is a 1.9.x literal (shape pin, memory s66)', /const VERSION = '1\.9\.\d+';/.test(srv));
  t('a task record comment rides the version line', /const VERSION = '1\.9\.\d+';  \/\/ Task \d+/.test(srv));
}

// ══ §2 real-server E2E ══════════════════════════════════════════════════════
console.log('§2 real-server E2E (pages + asset pins serve; served bytes carry NO gate)');
const PORT = 7167;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_DIR = path.join(os.tmpdir(), `task393-db-${Date.now()}`);
fs.mkdirSync(DB_DIR, { recursive: true });
const SYNC_FILE = path.join(DB_DIR, 'sync.json');
const DB_URL = `file://${path.join(DB_DIR, 'main.db')}`;
async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
const server = spawn('node', ['src/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: SYNC_FILE, DATABASE_URL: DB_URL, SECRET_KEY: 'task393-local-e2e' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });

try {
  t('server boots', await waitUp(), bootLog.slice(-300));
  const health = await (await fetch(`${BASE}/health`)).json();
  t('server serves a current 1.9.x (shape pin per the memory-66 law)', /^1\.9\.\d+$/.test(health.version || ''), health.version);

  // The configure page and BOTH pinned assets serve 200 with the new pins.
  const page = await fetch(`${BASE}/configure`);
  t('GET /configure → 200', page.status === 200, page.status);
  const pageHtml = await page.text();
  // Task 354: the server rewrites both pins from the ASSET BYTES (sha1, 12
  // hex) at serve time — the hand-written ?v= literals are only the fallback.
  const servedPin = pageHtml.match(/configure\.js\?v=([0-9a-f]{12})/)?.[1];
  t('served js pin is the Task-354 content buster (12-hex sha1, not the hand pin)', typeof servedPin === 'string' && servedPin.length === 12 && servedPin !== '274', pageHtml.match(/configure\.js\?v=[0-9a-f]*/)?.[0]);
  const jsRes = await fetch(`${BASE}/public/configure.js?v=275`);
  t('GET configure.js?v=275 → 200', jsRes.status === 200, jsRes.status);
  const servedJs = await jsRes.text();
  t('served configure.js carries NO gate and no consent state', !servedJs.includes('if (!legalAgreed) {') && !servedJs.includes('legalAgreed') && !servedJs.includes('LEGAL_CONSENT_KEY'));
  t('served configure.js carries NO consent buttons', !servedJs.includes('"I CONSENT"') && !servedJs.includes('"I DO NOT CONSENT"'));
  t('served configure.js carries NO 404 landing', !servedJs.includes('legal-notfound') && !servedJs.includes('"Page Not Found"'));
  t('served configure.js carries the split notices + footer links', servedJs.includes('function PrivacyPolicyBody()') && servedJs.includes('function LegalDisclaimerBody()') && servedJs.includes('className: "app-footer"') && servedJs.includes('noticeOpen === "privacy" ? h("div", { className: "install-modal-backdrop"') && servedJs.includes('noticeOpen === "disclaimer" ? h("div", { className: "install-modal-backdrop"'));
  t('served configure.js scrubs the stale consent flag', servedJs.slice(servedJs.indexOf('localStorage.removeItem(LS.config);'), servedJs.indexOf('} catch {}', servedJs.indexOf('localStorage.removeItem(LS.config);'))).includes('localStorage.removeItem("phoenix-legal-agreed")'));
  const cssRes = await fetch(`${BASE}/public/configure.css?v=271`);
  t('GET configure.css?v=271 → 200', cssRes.status === 200, cssRes.status);
  const servedCss = await cssRes.text();
  t('served css carries NO gate styles and the kept footer/notice styles', !servedCss.includes('.legal-gate-backdrop') && !servedCss.includes('.legal-notfound') && !servedCss.includes('.legal-decline-btn') && servedCss.includes('.legal-gate-body') && servedCss.includes('.legal-notice-modal') && servedCss.includes('.app-footer'));

  // The status page serves and its bytes ship the split modals + links wiring.
  const st = await fetch(`${BASE}/status`);
  t('GET /status → 200', st.status === 200, st.status);
  const stHtml = await st.text();
  t('served status page carries the legal modals + both footer links', stHtml.includes('openLegalModal') && stHtml.includes('openDisclaimerModal') && stHtml.includes('footer-legal-btn') && stHtml.includes('buildPrivacyDoc') && stHtml.includes('buildLegalDoc'));

  // The addon manifest is untouched (the gate removal is UI-only; no manifest drift).
  const mf = await (await fetch(`${BASE}/manifest.json`)).json();
  t('manifest still PhoeniX (the legal copy names the addon correctly)', (mf.name || '').toLowerCase().includes('phoenix'), mf.name);
} catch (e) {
  t('§2 ran to completion', false, e?.stack || e);
} finally {
  server.kill('SIGTERM');
}

console.log(`\ntask393_consent_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
