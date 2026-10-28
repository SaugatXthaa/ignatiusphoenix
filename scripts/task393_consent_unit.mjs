#!/usr/bin/env node
// Task 393 — EVERY-LOAD CONSENT GATE (rework of the Task-392 legal gate).
// User order: "Instead of i agree use I CONSENT / I DO NOT CONSENT. If user
// press and confirm i do not consent then show 404 landing page. Don't open
// our configuration ui page. And if user reloads the page then again show
// the disclaimer and let them choose again if user press i consent then only
// show our configuration page. Make sure every time ask this for all users,
// if they reload, refresh the page, opens the sites and if opens the already
// uuid users when they first open the ui page. After users consent then open
// configuration ui page. Don't show back again until the pages reloads or
// reopens the configuration page. … For privacy and policy show them we
// don't hold your any of the data related notice, create a perfect
// understanding notice and for disclaimer use our already implemented notice
// in at the bottom footer section with bold letter highlights."
//
// Shipped:
//   ① configure.js — the gate re-asks EVERY user on EVERY page-load/refresh/
//     reopen (legalAgreed is in-memory useState(false); the Task-392
//     LS.legal persistence is GONE, the stale flag scrubbed at boot).
//   ② Buttons: I CONSENT opens the dashboard; I DO NOT CONSENT is
//     press-then-confirm (arms an honest warning strip, then CONFIRM —
//     I DO NOT CONSENT leaves) and swaps the whole app for the 404 landing
//     page (no branding/links/footer; document.title = "404 Not Found").
//   ③ LEGAL_CONSENT_KEY ("phoenix-legal-consent-v1") — the ONE-LINE bump
//     after editing the legal text; rides the gate as data-legal-key.
//   ④ LegalDisclaimerBody with bold letter highlights; NEW PrivacyPolicyBody
//     (plain-language "we don't hold your data" notice); the footer Privacy
//     Policy modal renders BOTH (divider-separated); the .app-footer
//     one-liner is bold-highlighted.
//   ⑤ status.html mirrors: buildPrivacyDoc + bold buildLegalDoc in the
//     self-contained modal; the non-embed footer gains the bold one-liner.
//
// §1 static source pins (configure.js / css / html / status.html / server)
// §2 real-server E2E: pages + bumped asset pins serve 200, the served
//    configure.js bytes carry the gate + 404 + privacy copy, the stale
//    consent flag is scrubbed at boot, the status page embeds no footer in
//    embed mode.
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

// ① The gate — early return, full copy, I CONSENT / I DO NOT CONSENT.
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
  t('press-then-confirm: armed label CONFIRM — I DO NOT CONSENT', js.includes('"CONFIRM — I DO NOT CONSENT"'));
  t('consent opens the dashboard (setLegalAgreed(true))', /onClick: \(\) => \{ setLegalDeclineArm\(false\); setLegalAgreed\(true\); \} \}, "I CONSENT"/.test(js));
  t('consent is IN-MEMORY ONLY (useState(false), no LS read/write)', /const \[legalAgreed, setLegalAgreed\] = useState\(false\);/.test(js) && !js.includes('localStorage.getItem(LS.legal)') && !js.includes('localStorage.setItem(LS.legal'));
  t('decline is press-then-confirm (arm → CONFIRM → 404)', /if \(!legalDeclineArm\) \{ setLegalDeclineArm\(true\); return; \}/.test(js));
  t('arming the decline shows the honest warning strip', /legalDeclineArm \? h\("p", \{ className: "legal-decline-warn", role: "alert" \}/.test(js));
  t('CONFIRM sets the 404 document title', js.includes('document.title = "404 Not Found"'));

  // Task 393: the 404 landing page — ABOVE the gate check (a declined user
  // has !legalAgreed too; the 404 must win), below all hooks.
  const nfIdx = js.indexOf('if (legalDeclined) {');
  t('404 landing page early-return exists', nfIdx > 0, nfIdx);
  t('404 page renders ABOVE the gate (declined wins over !legalAgreed)', nfIdx > 0 && gateIdx > 0 && nfIdx < gateIdx, `nf@${nfIdx} gate@${gateIdx}`);
  t('404 page is a real not-found landing', js.includes('"Page Not Found"') && js.includes("The page you are looking for doesn't exist or may have been moved."));
  t('404 page carries no footer and no app chrome', (js.slice(nfIdx, js.indexOf('// ── Task 393: the EVERY-LOAD consent gate')).match(/app-footer|Privacy Policy|sidebar|main-col/g) || []).length === 0);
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

// ③ Bold letter highlights + the privacy notice + the two-section modal.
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
  t('privacy modal renders BOTH bodies (privacy notice + disclaimer)', /h\(PrivacyPolicyBody\),[\s\S]*?legal-doc-divider[\s\S]*?"LEGAL DISCLAIMER"[\s\S]*?h\(LegalDisclaimerBody\)/.test(js.slice(js.indexOf('privacyOpen ? h('), js.indexOf('privacyOpen ? h(') + 2400)));
  t('privacy modal is closable (✕ + Close + backdrop-dismiss)', /privacy-modal-title[\s\S]*?install-modal-close/.test(js.slice(js.indexOf('privacyOpen ? h('), js.indexOf('privacyOpen ? h(') + 2000)));
  const footIdx = js.indexOf('h("footer", { className: "app-footer" }');
  t('app-footer exists', footIdx > 0, footIdx);
  t('footer sits AFTER the content div (bottom of .main-col)', footIdx > js.indexOf('className: "content"'), footIdx);
  t('footer one-liner is bold-highlighted (hosts no media files.)', /h\("strong", null, "hosts no media files\."\)/.test(js));
  t('footer Privacy Policy button opens the modal', /onClick: \(\) => setPrivacyOpen\(true\), "aria-haspopup": "dialog" \}, "Privacy Policy"/.test(js));
  t('footer CSS ships', css.includes('.app-footer') && css.includes('.app-footer-link'));
}

// ④ CSS: new classes ship, dead ones are gone.
{
  t('decline warning strip CSS ships', css.includes('.legal-decline-warn'));
  t('armed decline button CSS ships', css.includes('.legal-decline-btn.armed'));
  t('404 landing page CSS ships (opaque, topmost)', css.includes('.legal-notfound') && /z-index:\s*2000/.test(css));
  t('two-section modal CSS ships (divider + section title + lead)', css.includes('.legal-doc-divider') && css.includes('.legal-doc-section-title') && css.includes('.legal-doc-lead'));
  t('Task-392 checkbox/declined CSS is GONE', !css.includes('.legal-agree-row') && !css.includes('.legal-declined'));
  t('gate modal styles ship', css.includes('.legal-gate-modal'));
}

// ⑤ Asset pins bumped (stale-cache class).
{
  t('configure.html pins css v=263', html.includes('/public/configure.css?v=263'));
  t('configure.html pins js v=272', html.includes('/public/configure.js?v=272'));
  t('no stale v=262/v=271 pins remain', !html.includes('configure.css?v=262') && !html.includes('configure.js?v=271'));
}

console.log('§1b static source pins (status page parity)');

// ⑥ status.html — privacy doc + bold disclaimer + bold footer one-liner.
{
  t('status footer gains the Privacy Policy button (non-embed only)', statusHtml.includes('footer-legal-btn') && statusHtml.includes('legalBtn.addEventListener("click", openPrivacyModal)'));
  t('status embed mode still drops the footer (link cannot double-render in the dashboard iframe)', /if \(EMBED_MODE\) \{[\s\S]*?document\.body\.classList\.add\("embed-mode"\);[\s\S]*?\} else \{\s*\n\s*\/\/ Task 392/.test(statusHtml));
  t('status privacy doc mirrors the copy (same section headings)', ['What we never collect:', 'The only data that exists — your own saved configuration:', 'Danger Zone → Delete account', 'In one sentence: '].every((s) => statusHtml.includes(s)));
  t('status disclaimer mirrors the copy (same section headings + bold)', ['How it works:', 'User Responsibility:', 'DMCA / Copyright Takedown:', 'without warranty of any kind', 'b("does NOT host, store, upload, encode, or distribute any media files")'].every((s) => statusHtml.includes(s)));
  t('status modal is two-section (privacy + LEGAL DISCLAIMER heading)', /buildPrivacyDoc\(\)[\s\S]*?legal-doc-divider[\s\S]*?"LEGAL DISCLAIMER"[\s\S]*?buildLegalDoc\(\)/.test(statusHtml));
  t('status footer one-liner is bold-highlighted', /h\("strong", null, "hosts no media files\."\)/.test(statusHtml));
  t('status modal closable (Close + backdrop + Escape)', statusHtml.includes('backdrop.addEventListener("mousedown"') && statusHtml.includes('if (e.key === "Escape")'));
  t('status light theme handled (:root[data-theme="light"] backdrop)', statusHtml.includes(':root[data-theme="light"] .legal-backdrop'));
}

// ⑦ Server version bump.
{
  t('VERSION is 1.9.190', srv.includes("const VERSION = '1.9.190';"));
  t('Task 393 comment rides the version line', srv.includes("const VERSION = '1.9.190';  // Task 393 (user: \"Instead of i agree use I CONSENT"));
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
  t('server is 1.9.190', health.version === '1.9.190', health.version);

  // The configure page and BOTH pinned assets serve 200 with the new pins.
  const page = await fetch(`${BASE}/configure`);
  t('GET /configure → 200', page.status === 200, page.status);
  const pageHtml = await page.text();
  // Task 354: the server rewrites both pins from the ASSET BYTES (sha1, 12
  // hex) at serve time — the hand-written ?v= literals are only the fallback.
  // Assert the served pin is a 12-hex content buster that DIFFERS from the
  // hand pin — proving the served HTML carries the fresh bytes' hash.
  const servedPin = pageHtml.match(/configure\.js\?v=([0-9a-f]{12})/)?.[1];
  t('served js pin is the Task-354 content buster (12-hex sha1, not the hand pin)', typeof servedPin === 'string' && servedPin.length === 12 && servedPin !== '272', pageHtml.match(/configure\.js\?v=[0-9a-f]*/)?.[0]);
  const jsRes = await fetch(`${BASE}/public/configure.js?v=272`);
  t('GET configure.js?v=272 → 200', jsRes.status === 200, jsRes.status);
  const servedJs = await jsRes.text();
  t('served configure.js carries the gate early-return', servedJs.includes('if (!legalAgreed) {'));
  t('served configure.js carries the 404 landing page', servedJs.includes('if (legalDeclined) {') && servedJs.includes('"Page Not Found"'));
  t('served configure.js carries the consent buttons', servedJs.includes('"I CONSENT"') && servedJs.includes('"I DO NOT CONSENT"'));
  t('served configure.js carries the privacy body + footer + modal', servedJs.includes('function PrivacyPolicyBody()') && servedJs.includes('className: "app-footer"') && servedJs.includes('privacyOpen ? h("div", { className: "install-modal-backdrop"'));
  t('served configure.js scrubs the stale consent flag', servedJs.slice(servedJs.indexOf('localStorage.removeItem(LS.config);'), servedJs.indexOf('} catch {}', servedJs.indexOf('localStorage.removeItem(LS.config);'))).includes('localStorage.removeItem("phoenix-legal-agreed")'));
  const cssRes = await fetch(`${BASE}/public/configure.css?v=263`);
  t('GET configure.css?v=263 → 200', cssRes.status === 200, cssRes.status);
  const servedCss = await cssRes.text();
  t('served css carries the gate + 404 + footer styles', servedCss.includes('.legal-gate-backdrop') && servedCss.includes('.legal-notfound') && servedCss.includes('.app-footer'));

  // The status page serves and its bytes ship the modal + link wiring.
  const st = await fetch(`${BASE}/status`);
  t('GET /status → 200', st.status === 200, st.status);
  const stHtml = await st.text();
  t('served status page carries the legal modal + footer link', stHtml.includes('openPrivacyModal') && stHtml.includes('footer-legal-btn') && stHtml.includes('buildPrivacyDoc'));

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
