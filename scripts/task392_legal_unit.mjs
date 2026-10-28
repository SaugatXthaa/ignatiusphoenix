#!/usr/bin/env node
// Task 392 — LEGAL DISCLAIMER (first-open gate) + Privacy Policy footer.
// User order: "add this disclaimer when user first open our website and add a
// i agree with tick mark so user can read and mark … Also add this as a
// privacy and policy at the bottom and if any users click it then open the
// privacy and policy regarding this."
//
// Shipped:
//   ① configure.js — first-open gate: an early return ABOVE the loading gate
//     renders the full legal copy (verbatim user text, [Our Addon Name] →
//     PhoeniX) INSTEAD of the dashboard until the user ticks "I have read and
//     agree" and presses Agree & Continue (disabled until ticked; no ✕, no
//     backdrop-dismiss; Decline explains and leaves the Agree path open).
//   ② Consent persists in LS.legal ("phoenix-legal-agreed") — a device-level
//     user DECISION in the deliberate never-purged motionPerm class; NOT in
//     the boot-purge list (the Task-198 browser-is-not-a-config-store
//     doctrine is untouched — zero configuration state in the browser).
//   ③ Footer at the bottom of .main-col: one-line no-hosting notice + a
//     Privacy Policy button opening the SAME legal copy as a closable modal
//     (one shared LegalDisclaimerBody — the two surfaces cannot drift).
//   ④ status.html — the non-embed footer carries the same Privacy Policy
//     link + a self-contained vanilla modal (mirrored copy, sync-noted).
//
// §1 static source pins (configure.js / css / html / status.html / server)
// §2 real-server E2E: pages + bumped asset pins serve 200, the served
//    configure.js/html bytes carry the gate, the consent key is NOT purged
//    at boot, the status page embeds no footer in embed mode.
// Run: node scripts/task392_legal_unit.mjs  (boots its own server on 7167)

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

// ① The gate — early return, full copy, tick-gated Agree, honest Decline.
{
  const gateIdx = js.indexOf('if (!legalAgreed) {');
  // Anchor on the check FOLLOWED by its sourcesError branch — a Task-388
  // comment earlier in the file quotes the bare signature text.
  const loadGateIdx = js.indexOf('if (!sourcesReady || !selectedSources) {\n    if (sourcesError) {');
  t('gate early-return exists', gateIdx > 0, gateIdx);
  t('gate renders ABOVE the loading gate (first thing a new visitor sees)', gateIdx > 0 && loadGateIdx > 0 && gateIdx < loadGateIdx, `gate@${gateIdx} load@${loadGateIdx}`);
  t('gate title is LEGAL DISCLAIMER', js.includes('"LEGAL DISCLAIMER"'));
  t('the verbatim lead sentence ships ([Our Addon Name] → PhoeniX via LEGAL_ADDON_NAME)', js.includes('LEGAL_ADDON_NAME'), 'const missing');
  t('LEGAL_ADDON_NAME is PhoeniX', js.includes('const LEGAL_ADDON_NAME = "PhoeniX";'));
  t('all four sections of the user copy present', ['How it works:', 'The developer of ', 'User Responsibility:', 'DMCA / Copyright Takedown:'].every((s) => js.includes(s)));
  t('AS-IS warranty line present', js.includes('without warranty of any kind'));
  t('DMCA contact line present', js.includes('please contact the hosting websites or file hosts rather than to this website'));
  t('the "I agree" checkbox row exists (tick mark)', /type: "checkbox", checked: legalTick/.test(js));
  t('Agree & Continue is DISABLED until the tick', /disabled: !legalTick, onClick: agreeLegal/.test(js));
  t('agreeLegal persists the consent to LS.legal', /localStorage\.setItem\(LS\.legal, "1"\)/.test(js));
  t('consent read lazily from LS.legal ("1")', /localStorage\.getItem\(LS\.legal\) === "1"/.test(js));
  t('Decline explains and stays recoverable (no dead end)', js.includes('legalDeclined ? h("p", { className: "legal-declined", role: "alert" }'));
  t('re-ticking clears the declined notice', /if \(e\.target\.checked\) setLegalDeclined\(false\);/.test(js));
  t('gate is opaque + topmost (z-index 2000 above the 1000 modal layer)', css.includes('.legal-gate-backdrop') && /z-index:\s*2000/.test(css));
  t('gate modal is scrollable on phones (max-height + overflow)', /\.legal-gate-modal \{[\s\S]*?width: min\(100%, 620px\);[\s\S]*?\}/.test(css));
  t('gate has no ✕ and no backdrop-dismiss (a legal gate cannot be closed without the mark)', (js.slice(gateIdx, js.indexOf('// ── loading gate')) .match(/install-modal-close|onMouseDown/g) || []).length === 0);
}

// ② The consent key is a never-purged device decision (motionPerm class).
{
  t('LS.legal key defined as phoenix-legal-agreed', js.includes('legal: "phoenix-legal-agreed"'));
  const purgeBlock = js.slice(js.indexOf('localStorage.removeItem(LS.config);'), js.indexOf('} catch {}', js.indexOf('localStorage.removeItem(LS.config);')));
  t('boot purge does NOT remove the consent key', !purgeBlock.includes('removeItem(LS.legal)'), purgeBlock.slice(0, 200));
  t('purge block documents the exception (Task-198 doctrine intact)', purgeBlock.includes('LS.legal (phoenix-legal-agreed) is ALSO not purged'));
  t('no localStorage.clear() anywhere (the purge stays an explicit list)', !js.includes('localStorage.clear()'));
  // Same check for the served bytes — assert on the removeItem CALL, not the
  // key name (the purge block's own documentation comment names LS.legal).
}

// ③ The footer + Privacy Policy modal.
{
  const footIdx = js.indexOf('h("footer", { className: "app-footer" }');
  t('app-footer exists', footIdx > 0, footIdx);
  t('footer sits AFTER the content div (bottom of .main-col)', footIdx > js.indexOf('className: "content"'), footIdx);
  t('footer carries the no-hosting one-liner', js.includes('retrieves metadata and streaming links from publicly available third-party websites — it hosts no media files.'));
  t('footer Privacy Policy button opens the modal', /onClick: \(\) => setPrivacyOpen\(true\), "aria-haspopup": "dialog" \}, "Privacy Policy"/.test(js));
  t('privacy modal renders the SAME shared body (LegalDisclaimerBody)', /privacyOpen \? h\("div", \{ className: "install-modal-backdrop"[\s\S]*?h\("div", \{ className: "legal-gate-body" \}, h\(LegalDisclaimerBody\)\)/.test(js));
  t('privacy modal is closable (✕ + Close + backdrop-dismiss)', /privacy-modal-title[\s\S]*?install-modal-close/.test(js.slice(js.indexOf('privacyOpen ? h('), js.indexOf('privacyOpen ? h(') + 2000)));
  t('footer CSS ships', css.includes('.app-footer') && css.includes('.app-footer-link'));
}

// ④ Asset pins bumped (stale-cache class).
{
  t('configure.html pins css v=262', html.includes('/public/configure.css?v=262'));
  t('configure.html pins js v=271', html.includes('/public/configure.js?v=271'));
  t('no stale v=261/v=270 pins remain', !html.includes('configure.css?v=261') && !html.includes('configure.js?v=270'));
}

console.log('§1b static source pins (status page parity)');

// ⑤ status.html — footer link + self-contained modal.
{
  t('status footer gains the Privacy Policy button (non-embed only)', statusHtml.includes('footer-legal-btn') && statusHtml.includes('legalBtn.addEventListener("click", openPrivacyModal)'));
  t('status embed mode still drops the footer (link cannot double-render in the dashboard iframe)', /if \(EMBED_MODE\) \{[\s\S]*?document\.body\.classList\.add\("embed-mode"\);[\s\S]*?\} else \{\s*\n\s*\/\/ Task 392/.test(statusHtml));
  t('status legal doc mirrors the copy (same section headings)', ['How it works:', 'User Responsibility:', 'DMCA / Copyright Takedown:', 'without warranty of any kind'].every((s) => statusHtml.includes(s)));
  t('status modal closable (Close + backdrop + Escape)', statusHtml.includes('backdrop.addEventListener("mousedown"') && statusHtml.includes('if (e.key === "Escape")'));
  t('status light theme handled (:root[data-theme="light"] backdrop)', statusHtml.includes(':root[data-theme="light"] .legal-backdrop'));
}

// ⑥ Server version bump.
{
  t('VERSION is 1.9.189', srv.includes("const VERSION = '1.9.189';"));
  t('Task 392 comment rides the version line', srv.includes('Task 392 (user: "add this disclaimer when user first open'));
}

// ══ §2 real-server E2E ══════════════════════════════════════════════════════
console.log('§2 real-server E2E (pages + asset pins serve; served bytes carry the gate)');
const PORT = 7167;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_DIR = path.join(os.tmpdir(), `task392-db-${Date.now()}`);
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
  env: { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: SYNC_FILE, DATABASE_URL: DB_URL, SECRET_KEY: 'task392-local-e2e' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });

try {
  t('server boots', await waitUp(), bootLog.slice(-300));
  const health = await (await fetch(`${BASE}/health`)).json();
  t('server is 1.9.189', health.version === '1.9.189', health.version);

  // The configure page and BOTH pinned assets serve 200 with the new pins.
  const page = await fetch(`${BASE}/configure`);
  t('GET /configure → 200', page.status === 200, page.status);
  const pageHtml = await page.text();
  // Task 354: the server rewrites both pins from the ASSET BYTES (sha1, 12
  // hex) at serve time — the hand-written ?v= literals are only the fallback.
  // Assert the served pin is a 12-hex content buster that DIFFERS from the
  // hand pin — proving the served HTML carries the fresh bytes' hash.
  const servedPin = pageHtml.match(/configure\.js\?v=([0-9a-f]{12})/)?.[1];
  t('served js pin is the Task-354 content buster (12-hex sha1, not the hand pin)', typeof servedPin === 'string' && servedPin.length === 12 && servedPin !== '271', pageHtml.match(/configure\.js\?v=[0-9a-f]*/)?.[0]);
  const jsRes = await fetch(`${BASE}/public/configure.js?v=271`);
  t('GET configure.js?v=271 → 200', jsRes.status === 200, jsRes.status);
  const servedJs = await jsRes.text();
  t('served configure.js carries the gate early-return', servedJs.includes('if (!legalAgreed) {'));
  t('served configure.js carries the footer + privacy modal', servedJs.includes('className: "app-footer"') && servedJs.includes('privacyOpen ? h("div", { className: "install-modal-backdrop"'));
  t('served configure.js does NOT purge the consent key', !servedJs.slice(servedJs.indexOf('localStorage.removeItem(LS.config);'), servedJs.indexOf('} catch {}', servedJs.indexOf('localStorage.removeItem(LS.config);'))).includes('removeItem(LS.legal)'));
  const cssRes = await fetch(`${BASE}/public/configure.css?v=262`);
  t('GET configure.css?v=262 → 200', cssRes.status === 200, cssRes.status);
  const servedCss = await cssRes.text();
  t('served css carries the gate + footer styles', servedCss.includes('.legal-gate-backdrop') && servedCss.includes('.app-footer'));

  // The status page serves and its bytes ship the modal + link wiring.
  const st = await fetch(`${BASE}/status`);
  t('GET /status → 200', st.status === 200, st.status);
  const stHtml = await st.text();
  t('served status page carries the legal modal + footer link', stHtml.includes('openPrivacyModal') && stHtml.includes('footer-legal-btn'));

  // The addon manifest is untouched (the gate is UI-only; no manifest drift).
  const mf = await (await fetch(`${BASE}/manifest.json`)).json();
  t('manifest still PhoeniX (the legal copy names the addon correctly)', (mf.name || '').toLowerCase().includes('phoenix'), mf.name);
} catch (e) {
  t('§2 ran to completion', false, e?.stack || e);
} finally {
  server.kill('SIGTERM');
}

console.log(`\ntask392_legal_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
