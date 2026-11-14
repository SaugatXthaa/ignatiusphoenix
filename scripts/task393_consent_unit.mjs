#!/usr/bin/env node
// Task 395 — SINGLE-PRESS DECLINE + TWO SEPARATE FOOTER NOTICES (rework of
// the Task-393 consent gate; supersedes the Task-393 pins).
// User orders: "After they press I DO NOT CONSENT, do not show the
// confirmation again, after they press directly show 404 landing page. Don't
// add anything else below and above of i consent and i do not consent. Only
// remove conformation after pressing i do not consent. Create its own notice
// for privacy and policy and disclaimer. First show the privacy and policy
// beside of that add disclaimer option at the bottom footer. … re-verify
// mobile layout and continue with the P2/P3 hunt backlog."
//
// Shipped:
//   ① configure.js — the press-then-confirm arm step is GONE: ONE press of
//     I DO NOT CONSENT swaps the whole app for the 404 landing page (no
//     arming, no CONFIRM label, no warning strip); the button row carries
//     NOTHING above or below it but the two buttons. I CONSENT still opens
//     the dashboard; consent stays in-memory per page-load (every-load law).
//   ② The footer's combined modal is SPLIT into TWO SEPARATE notices —
//     Privacy Policy (PrivacyPolicyBody only) and Disclaimer
//     (LegalDisclaimerBody only) — opened by TWO side-by-side footer links,
//     Privacy Policy first, Disclaimer beside it.
//   ③ status.html parity: openLegalModal(kind), both footer links, both
//     modals.
//   ④ LEGAL_CONSENT_KEY unchanged ("phoenix-legal-consent-v1") — still the
//     one-line bump; per-load consent keeps the re-prompt inherent.
// §1 static source pins (configure.js / css / html / status.html / server)
// §2 real-server E2E: pages + bumped asset pins serve 200, the served
//    configure.js bytes carry the single-press decline + split modals, the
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

// ① The gate — early return, full copy, I CONSENT / I DO NOT CONSENT,
//    SINGLE-PRESS decline (Task 395).
{
  const gateIdx = js.indexOf('if (!legalAgreed) {');
  // Anchor on the check FOLLOWED by its sourcesError branch — a Task-388
  // comment earlier in the file quotes the bare signature text.
  const loadGateIdx = js.indexOf('if (!sourcesReady || !selectedSources) {\n    if (sourcesError) {');
  t('gate early-return exists', gateIdx > 0, gateIdx);
  t('gate renders ABOVE the loading gate (first thing a new visitor sees)', gateIdx > 0 && loadGateIdx > 0 && gateIdx < loadGateIdx, `gate@${gateIdx} load@${loadGateIdx}`);
  t('gate title is LEGAL DISCLAIMER', js.includes('"LEGAL DISCLAIMER"'));
  t('LEGAL_ADDON_NAME is PhoeniX', js.includes('const LEGAL_ADDON_NAME = "PhoeniX";'));
  t('all four sections of the user copy present', ['How it works:', 'The developer of ', 'User Responsibility:', 'DMCA / Copyright Takedown:'].every((s) => js.includes(s)));
  t('AS-IS warranty line present', js.includes('without warranty of any kind'));
  t('DMCA contact line present', js.includes('the hosting websites or file hosts rather than to this website'));

  // Task 393: the consent buttons — NO checkbox anywhere in the gate.
  t('the Task-392 checkbox is GONE', !/type: "checkbox", checked: legalTick/.test(js) && !js.includes('legal-agree-row'));
  t('I CONSENT button exists', /"I CONSENT"/.test(js));
  t('I DO NOT CONSENT button exists', /"I DO NOT CONSENT"/.test(js));
  t('consent opens the dashboard (setLegalAgreed(true))', /onClick: \(\) => setLegalAgreed\(true\) \}, "I CONSENT"/.test(js));
  t('consent is IN-MEMORY ONLY (useState(false), no LS read/write)', /const \[legalAgreed, setLegalAgreed\] = useState\(false\);/.test(js) && !js.includes('localStorage.getItem(LS.legal)') && !js.includes('localStorage.setItem(LS.legal'));

  // Task 395: the decline is SINGLE-PRESS — the whole arm/confirm machinery
  // is GONE (no state, no CONFIRM label, no warning strip, no armed class).
  t('arm/confirm state is GONE', !js.includes('legalDeclineArm') && !js.includes('setLegalDeclineArm'));
  t('CONFIRM — I DO NOT CONSENT label is GONE', !js.includes('CONFIRM — I DO NOT CONSENT'));
  t('warning strip element is GONE (nothing above/below the buttons)', !js.includes('legal-decline-warn'));
  t('decline is SINGLE-PRESS (one press → document.title + setLegalDeclined(true))', /onClick: \(\) => \{\s*try \{ document\.title = "404 Not Found"; \} catch \{ \/\* nothing \*\/ \}\s*setLegalDeclined\(true\);\s*\} \}, "I DO NOT CONSENT"/.test(js));
  t('armed decline class is GONE from the gate buttons', !/legal-decline-btn armed/.test(js));
  t('CONFIRM sets the 404 document title', js.includes('document.title = "404 Not Found"'));

  // Task 393: the 404 landing page — ABOVE the gate check (a declined user
  // has !legalAgreed too; the 404 must win), below all hooks.
  const nfIdx = js.indexOf('if (legalDeclined) {');
  t('404 landing page early-return exists', nfIdx > 0, nfIdx);
  t('404 page renders ABOVE the gate (declined wins over !legalAgreed)', nfIdx > 0 && gateIdx > 0 && nfIdx < gateIdx, `nf@${nfIdx} gate@${gateIdx}`);
  t('404 page is a real not-found landing', js.includes('"Page Not Found"') && js.includes("The page you are looking for doesn't exist or may have been moved."));
  t('404 page carries no footer and no app chrome', (js.slice(nfIdx, js.indexOf('// ── Task 395 (rework of the Task-393 gate)')).match(/app-footer|Privacy Policy|sidebar|main-col/g) || []).length === 0);
  t('gate modal carries the consent key stamp (data-legal-key)', /"data-legal-key": LEGAL_CONSENT_KEY/.test(js));

  // Task 393: no ✕ and no backdrop-dismiss on the gate (cannot be bypassed).
  t('gate has no ✕ and no backdrop-dismiss', (js.slice(gateIdx, js.indexOf('if (legalDeclined)')).match(/install-modal-close|onMouseDown/g) || []).length === 0);
}

// ② The consent key + the purged browser (zero legal state survives).
{
  t('LEGAL_CONSENT_KEY defined as phoenix-legal-consent-v1 (the one-line bump)', js.includes('const LEGAL_CONSENT_KEY = "phoenix-legal-consent-v1";'));
  t('LS.legal key removed from the LS map', !js.includes('legal: "phoenix-legal-agreed"'));
  const purgeBlock = js.slice(js.indexOf('localStorage.removeItem(LS.config);'), js.indexOf('} catch {}', js.indexOf('localStorage.removeItem(LS.config);')));
  t('boot purge scrubs the obsolete Task-392 consent flag', purgeBlock.includes('localStorage.removeItem("phoenix-legal-agreed")'), purgeBlock.slice(-200));
  t('no localStorage.clear() anywhere (the purge stays an explicit list)', !js.includes('localStorage.clear()'));
}

// ③ Bold letter highlights + TWO SEPARATE footer notices + TWO footer links.
{
  t('lead no-hosting phrase is bold', js.includes('h("strong", null, "does NOT host, store, upload, encode, or distribute any media files")'));
  t('third-party-servers phrase is bold', js.includes('"directly from those third-party servers"'));
  t('solely responsible is bold', js.includes('"solely responsible"'));
  t('AS IS is bold', js.includes('h("strong", null, "\\u201CAS IS\\u201D")'));
  t('PrivacyPolicyBody exists (the plain-language notice)', js.includes('function PrivacyPolicyBody()'));
  t('privacy lead: does not hold your personal data', js.includes('" does not hold your personal data. "'));
  t('privacy notice names the honest truth (saved configuration under UUID+password)', js.includes('The only data that exists — your own saved configuration:'));
  t('privacy notice names the erase path (Danger Zone → Delete account)', js.includes('"Danger Zone → Delete account"'));
  t('privacy one-sentence summary present', js.includes('"In one sentence: "'));
  t('privacy cross-reference points at the footer Disclaimer notice (no longer "below")', js.includes('the Disclaimer notice in the footer has the full detail') && !js.includes('see the Legal Disclaimer below'));

  // Task 395: the split — two separate noticeOpen modals, one body each.
  t('noticeOpen state exists (null | "privacy" | "disclaimer")', /const \[noticeOpen, setNoticeOpen\] = useState\(null\);/.test(js));
  const privacyIdx = js.indexOf('noticeOpen === "privacy" ? h("div", { className: "install-modal-backdrop"');
  const disclaimerIdx = js.indexOf('noticeOpen === "disclaimer" ? h("div", { className: "install-modal-backdrop"');
  t('privacy modal branch exists (privacy-only)', privacyIdx > 0, privacyIdx);
  t('disclaimer modal branch exists (disclaimer-only)', disclaimerIdx > 0, disclaimerIdx);
  t('privacy modal renders ONLY PrivacyPolicyBody (no disclaimer inside)', privacyIdx > 0 && (() => { const seg = js.slice(privacyIdx, privacyIdx + 1400); return seg.includes('h(PrivacyPolicyBody)') && !seg.includes('LegalDisclaimerBody'); })());
  t('disclaimer modal renders ONLY LegalDisclaimerBody', disclaimerIdx > 0 && (() => { const seg = js.slice(disclaimerIdx, disclaimerIdx + 1400); return seg.includes('h(LegalDisclaimerBody)') && !seg.includes('PrivacyPolicyBody'); })());
  t('both notice modals are closable (✕ + Close + backdrop-dismiss)', privacyIdx > 0 && disclaimerIdx > 0 && (js.slice(privacyIdx, privacyIdx + 1400).includes('install-modal-close')) && (js.slice(disclaimerIdx, disclaimerIdx + 1400).includes('install-modal-close')));
  t('combined two-section modal is GONE (no divider inside the modals)', !js.includes('legal-doc-divider') && !js.includes('legal-doc-section-title'));
  t('old privacyOpen state is GONE', !js.includes('privacyOpen') && !js.includes('setPrivacyOpen'));

  const footIdx = js.indexOf('h("footer", { className: "app-footer" }');
  t('app-footer exists', footIdx > 0, footIdx);
  t('footer sits AFTER the content div (bottom of .main-col)', footIdx > js.indexOf('className: "content"'), footIdx);
  // Task 430 re-pin (owner: "only keep privacy and policy and disclaimer"): the
  // one-line no-hosting notice is REMOVED — the footer is exactly the two links.
  t('footer one-liner REMOVED (Task 430: no description text)', !js.includes('hosts no media files.') || !/app-footer-text/.test(js));
  t('footer carries NO app-footer-text span at all', !js.includes('app-footer-text'));
  t('footer link 1 is Privacy Policy (opens the privacy-only modal)', /onClick: \(\) => setNoticeOpen\("privacy"\), "aria-haspopup": "dialog" \}, "Privacy Policy"/.test(js));
  t('footer link 2 is Disclaimer BESIDE it (opens the disclaimer-only modal)', /onClick: \(\) => setNoticeOpen\("disclaimer"\), "aria-haspopup": "dialog" \}, "Disclaimer"/.test(js));
  t('Privacy Policy link comes FIRST, Disclaimer beside it', (() => { const seg = js.slice(footIdx, footIdx + 1200); const p = seg.indexOf('"Privacy Policy"'); const d = seg.indexOf('"Disclaimer"'); return p >= 0 && d > p; })());
  t('footer CSS ships', css.includes('.app-footer') && css.includes('.app-footer-link'));
}

// ④ CSS: new classes ship, dead ones are gone.
{
  t('arm/confirm CSS is GONE (warning strip + armed button)', !css.includes('.legal-decline-warn') && !css.includes('.legal-decline-btn.armed'));
  t('decline button base style ships', css.includes('.legal-decline-btn'));
  t('notice modal class ships (renamed legal-privacy-modal → legal-notice-modal)', css.includes('.legal-notice-modal') && !css.includes('.legal-privacy-modal'));
  t('two-section modal CSS is GONE (divider + section title)', !css.includes('.legal-doc-divider') && !css.includes('.legal-doc-section-title'));
  t('privacy lead style ships', css.includes('.legal-doc-lead'));
  t('404 landing page CSS ships (opaque, topmost)', css.includes('.legal-notfound') && /z-index:\s*2000/.test(css));
  t('Task-392 checkbox/declined CSS is GONE', !css.includes('.legal-agree-row') && !css.includes('.legal-declined'));
  t('gate modal styles ship', css.includes('.legal-gate-modal'));
}

// ⑤ Asset pins bumped (stale-cache class).
{
  // Task 523 re-aim, carried forward: the pins ride the CURRENT tags (css v=269 Task 522,
  // js v=287 since Task 536 bumped the tag because configure.js's iframe busters moved to
  // ?v=537) — the forward-only re-tag chain; the suite's intent is 'the html pins the
  // FRESH tag' so caches bust; historical needles (v=268/282/284/285) go stale per re-tag.
  t('configure.html pins css v=271 (Task 537, forward-only)', html.includes('/public/configure.css?v=271'));
  t('configure.html pins js v=302 (forward-only re-tag chain; Task 568 bump)', html.includes('/public/configure.js?v=302'));
  t('no stale v=263/v=273/v=275 pins remain', !html.includes('configure.css?v=263') && !html.includes('configure.js?v=273') && !html.includes('configure.js?v=275'));
}

console.log('§1b static source pins (status page parity)');

// ⑥ status.html — split notices, two footer links, bold one-liner.
{
  t('status footer gains BOTH legal buttons (Privacy Policy + Disclaimer)', /const legalBtn = h\("button", \{ type: "button", class: "footer-legal-btn", text: "Privacy Policy" \}\);[\s\S]*?const disclaimerBtn = h\("button", \{ type: "button", class: "footer-legal-btn", text: "Disclaimer" \}\);/.test(statusHtml));
  t('status buttons wired to the two openers', statusHtml.includes('legalBtn.addEventListener("click", openPrivacyModal)') && statusHtml.includes('disclaimerBtn.addEventListener("click", openDisclaimerModal)'));
  t('status openLegalModal(kind) builds each notice modal', /function openLegalModal\(kind\) \{[\s\S]*?kind === "disclaimer" \? buildLegalDoc\(\) : buildPrivacyDoc\(\)/.test(statusHtml));
  t('status embed mode still drops the footer (links cannot double-render in the dashboard iframe)', /if \(EMBED_MODE\) \{[\s\S]*?document\.body\.classList\.add\("embed-mode"\);[\s\S]*?\} else \{\s*\n\s*\/\/ Task 392/.test(statusHtml));
  t('status privacy doc mirrors the copy (same section headings)', ['What we never collect:', 'The only data that exists — your own saved configuration:', 'Danger Zone → Delete account', 'In one sentence: '].every((s) => statusHtml.includes(s)));
  t('status disclaimer mirrors the copy (same section headings + bold)', ['How it works:', 'User Responsibility:', 'DMCA / Copyright Takedown:', 'without warranty of any kind', 'b("does NOT host, store, upload, encode, or distribute any media files")'].every((s) => statusHtml.includes(s)));
  t('status cross-reference points at the footer Disclaimer notice', statusHtml.includes('the Disclaimer notice in the footer has the full detail') && !statusHtml.includes('see the Legal Disclaimer below'));
  t('status combined two-section modal is GONE (no divider/section-title)', !statusHtml.includes('legal-doc-divider') && !statusHtml.includes('legal-doc-section-title'));
  // Task 430 re-pin: the status page's no-hosting one-liner is REMOVED too —
  // the footer keeps exactly the monitor line + the two legal links.
  t('status footer one-liner REMOVED (Task 430: no description text)', !statusHtml.includes('footer-legal-text') && !statusHtml.includes('hosts no media files.'));
  t('status modals closable (Close + backdrop + Escape)', statusHtml.includes('backdrop.addEventListener("mousedown"') && statusHtml.includes('if (e.key === "Escape")'));
  t('status light theme handled (:root[data-theme="light"] backdrop)', statusHtml.includes(':root[data-theme="light"] .legal-backdrop'));
}

// ⑦ Server version bump.
{
  t('VERSION is a 1.9.x literal (shape pin, memory s66)', /const VERSION = '1\.9\.\d+';/.test(srv));
  t('a task record comment rides the version line', /const VERSION = '1\.9\.\d+';  \/\/ Task \d+/.test(srv));
}

// ══ §2 real-server E2E ══════════════════════════════════════════════════════
console.log('§2 real-server E2E (pages + asset pins serve; served bytes carry the gate)');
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
  // Assert the served pin is a 12-hex content buster that DIFFERS from the
  // hand pin — proving the served HTML carries the fresh bytes' hash.
  const servedPin = pageHtml.match(/configure\.js\?v=([0-9a-f]{12})/)?.[1];
  t('served js pin is the Task-354 content buster (12-hex sha1, not the hand pin)', typeof servedPin === 'string' && servedPin.length === 12 && servedPin !== '274', pageHtml.match(/configure\.js\?v=[0-9a-f]*/)?.[0]);
  const jsRes = await fetch(`${BASE}/public/configure.js?v=275`);
  t('GET configure.js?v=275 → 200', jsRes.status === 200, jsRes.status);
  const servedJs = await jsRes.text();
  t('served configure.js carries the gate early-return', servedJs.includes('if (!legalAgreed) {'));
  t('served configure.js carries the 404 landing page', servedJs.includes('if (legalDeclined) {') && servedJs.includes('"Page Not Found"'));
  t('served configure.js carries the consent buttons (single-press decline)', servedJs.includes('"I CONSENT"') && servedJs.includes('"I DO NOT CONSENT"') && !servedJs.includes('legalDeclineArm'));
  t('served configure.js carries the split notices + footer links', servedJs.includes('function PrivacyPolicyBody()') && servedJs.includes('className: "app-footer"') && servedJs.includes('noticeOpen === "privacy" ? h("div", { className: "install-modal-backdrop"') && servedJs.includes('noticeOpen === "disclaimer" ? h("div", { className: "install-modal-backdrop"'));
  t('served configure.js scrubs the stale consent flag', servedJs.slice(servedJs.indexOf('localStorage.removeItem(LS.config);'), servedJs.indexOf('} catch {}', servedJs.indexOf('localStorage.removeItem(LS.config);'))).includes('localStorage.removeItem("phoenix-legal-agreed")'));
  const cssRes = await fetch(`${BASE}/public/configure.css?v=271`);
  t('GET configure.css?v=271 → 200', cssRes.status === 200, cssRes.status);
  const servedCss = await cssRes.text();
  t('served css carries the gate + 404 + footer + notice-modal styles', servedCss.includes('.legal-gate-backdrop') && servedCss.includes('.legal-notfound') && servedCss.includes('.app-footer') && servedCss.includes('.legal-notice-modal'));

  // The status page serves and its bytes ship the split modals + links wiring.
  const st = await fetch(`${BASE}/status`);
  t('GET /status → 200', st.status === 200, st.status);
  const stHtml = await st.text();
  t('served status page carries the legal modals + both footer links', stHtml.includes('openLegalModal') && stHtml.includes('openDisclaimerModal') && stHtml.includes('footer-legal-btn') && stHtml.includes('buildPrivacyDoc') && stHtml.includes('buildLegalDoc'));

  // The addon manifest is untouched (the gate is UI-only; no manifest drift).
  const mf = await (await fetch(`${BASE}/manifest.json`)).json();
  t('manifest still PhoeniX (the legal copy names the addon correctly)', (mf.name || '').toLowerCase().includes('phoenix'), mf.name);
} catch (e) {
  t('§2 ran to completion', false, e?.stack || e);
} finally {
  server.kill('SIGTERM');
}

console.log(`\ntask393_consent_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
