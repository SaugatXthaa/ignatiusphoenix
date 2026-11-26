#!/usr/bin/env node
// Task 396 — P2/P3 HUNT (backlog continuation; delegated fresh-eyes review
// over the areas prior hunts had not covered — Themes/Motion, dirty-verdict
// memos, install URL effect, sign-out reset, status page, upload page, HTML
// cache discipline — with every finding re-verified at the code site).
//
// Shipped (3xP2 + 8xP3, all fixed):
//   P2-1 dirty-verdict memos gain look/theme/febboxToken deps + the
//        canonicalizer keeps the look (Themes/FebBox edits light the dirty
//        indicators instead of silently lying).
//   P2-2 installUrl effect gains look/theme deps (anonymous Copy Addon URL
//        can no longer hand out the previous look's segment).
//   P2-3 sign-out clears the FebBox ui cookie (no cross-account credential
//        carryover into the next Save).
//   P3   notice-modals Escape+focus, gate autoFocus, copyResetInstallUrl
//        async+watchdog, FebBox change-feed row, dead lookIsDefault deleted,
//        status.html guarded storage + Escape-leak + response.ok + --ease +
//        absolute assets, /upload + /health + /status/data no-store,
//        upload.html paste null-guard.
// §1 static source pins · §2 real-server E2E (headers + pages)
// Run: node scripts/task396_hunt_unit.mjs  (boots its own server on 7169)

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
const statusHtml = fs.readFileSync(path.join(ROOT, 'public/status.html'), 'utf8');
const uploadHtml = fs.readFileSync(path.join(ROOT, 'public/upload.html'), 'utf8');
const srv = fs.readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');

// ══ §1 static source pins ═══════════════════════════════════════════════════
console.log('§1 static source pins');

// P2-1: the dirty memos see look/theme/febboxToken.
{
  const deps1 = (js.match(/\}, \[activatedVersionId, localVersions[^\]]*sourcesReady, look, theme, febboxToken\]\);/) || [''])[0];
  t('activatedVersionDirty deps include look, theme, febboxToken', / look, theme, febboxToken\]/.test(deps1), deps1.slice(-90));
  const deps2 = (js.match(/\}, \[savedBaseline, savedBaselineCompare, selectedSources[^\]]*\]\);/) || [''])[0];
  t('configDirty deps include look, theme, febboxToken, badgePackTick (Task 555)', / look, theme, febboxToken, badgePackTick\]/.test(deps2), deps2.slice(-90));
  t('canonicalizer keeps the look (parsed + canonJson)', /if \(k === "look"\) \{\s*let parsed = null;\s*try \{ parsed = JSON\.parse\(v\); \} catch \{\}\s*if \(parsed && typeof parsed === "object"\) out\.look = canonJson\(parsed\);/.test(js));
}

// P2-2: the install URL effect sees look/theme.
{
  const deps3 = (js.match(/\}, \[selectedSources, selectedQualities, subtitlesDisabled[^\]]*accountTick[^\]]*\]\);/) || [''])[0];
  t('installUrl effect deps include look, theme (Task 541: + committedPreviewInput — config.formatter_preview rides buildConfig)', /, look, theme, activeTemplateId, trModels\]\);/.test(deps3) && deps3.includes('committedPreviewInput'), deps3.slice(-80));
}

// P2-3: sign-out clears the FebBox credential.
{
  t('accountSignOut clears the FebBox ui cookie', /resetSubtitleDraftSettings\(\); \/\/ Task 267[\s\S]{0,650}?setFebboxToken\(""\);/.test(js));
}

// P3 batch (configure.js).
{
  t('notice modals close on Escape (both branches)', (js.match(/onKeyDown: \(e\) => \{ if \(e\.key === "Escape"\) \{ e\.stopPropagation\(\); setNoticeOpen\(null\); \} \}/g) || []).length === 2);
  t('notice modals autoFocus their close button', (js.match(/"aria-label": "Close", autoFocus: true \}/g) || []).length === 2);
  // Task 627: the consent gate is GONE (owner: the disclaimer must not block
  // the configuration UI; the legal text lives in the footer notices only).
  t('consent gate is GONE (no consent autoFocus pin left behind)', !js.includes('legal-consent-btn') && !js.includes('setLegalAgreed'));
  t('copyResetInstallUrl consumes the async backup + watchdog', /res\.asyncOk\.then\(\(\) => \{ settled\.v = true; done\(\); \}, \(\) => \{ settled\.v = true; done\(\); \}\);\s*window\.setTimeout\(\(\) => \{ if \(!settled\.v\) done\(\); \}, 1200\);/.test(js.slice(js.indexOf('function copyResetInstallUrl'), js.indexOf('function copyResetInstallUrl') + 1600)));
  t('changeSnapshot carries the febbox credential', /febbox: String\(s\.febbox \|\| ""\)\.trim\(\),/.test(js));
  t('change feed logs FebBox add/update/remove', /if \(a\.febbox !== b\.febbox\) msgs\.push\(b\.febbox \? \(a\.febbox \? "FebBox cookie updated" : "FebBox cookie added"\) : "FebBox cookie removed"\);/.test(js));
  t('snapshot call site passes febboxToken (+ Task 541: the Learn pair + the committed Preview scenario)', /febbox: febboxToken,[\s\S]*?trLearnOn: trLearnEnabled, trLearnLangs,[\s\S]*?preview: committedPreviewInput,[\s\S]*?look,/.test(js));
  t('dead lookIsDefault is deleted (definition gone; only the removal note may mention it)', !js.includes('const lookIsDefault') && !js.includes('lookIsDefault('));
}

// P3 batch (status.html).
{
  t('status theme read is guarded (no bare top-level localStorage.getItem)', /let theme = "dark";\s*try \{ theme = localStorage\.getItem\("phoenix-theme"\) \|\| theme; \} catch \{\}/.test(statusHtml));
  t('status theme write is guarded', /try \{ localStorage\.setItem\("phoenix-theme", theme\); \} catch \{ \/\*/.test(statusHtml));
  t('openLegalModal removes the Escape listener on EVERY close path', /const esc = \(e\) => \{ if \(e\.key === "Escape"\) close\(\); \};\s*const close = \(\) => \{ backdrop\.remove\(\); document\.removeEventListener\("keydown", esc\); \};/.test(statusHtml));
  t('status /api/status adoption checks response.ok', /if \(!response\.ok\) throw new Error\("status " \+ response\.status\);/.test(statusHtml));
  t('--ease is defined (the transitions animate again)', /--ease: 160ms ease;/.test(statusHtml));
  t('no undefined var(--border) remains', !statusHtml.includes('var(--border)'));
  t('status asset paths are absolute', statusHtml.includes('href="/public/logo.png"') && statusHtml.includes('src: "/public/logo-phoenix.png"') && !statusHtml.includes('href="public/logo.png"') && !statusHtml.includes('src: "public/logo-phoenix.png"'));
}

// P3 batch (server + upload).
{
  t('/upload serves no-store', /app\.get\('\/upload', \(req, res\) => \{[\s\S]{0,400}?res\.setHeader\('Cache-Control', 'no-store'\);/.test(srv));
  t('/health serves no-store', /app\.get\('\/health', \(req, res\) => \{\s*\/\/ Task 396 \(P3 hunt\): live telemetry[\s\S]{0,160}?res\.setHeader\('Cache-Control', 'no-store'\);/.test(srv));
  t('/status/data serves no-store', /app\.get\('\/status\/data', \(req, res\) => \{\s*\/\/ Task 396 \(P3 hunt\): live telemetry[\s\S]{0,120}?res\.setHeader\('Cache-Control', 'no-store'\);/.test(srv));
  t('upload.html paste guards the null getAsFile', /var f = items\[i\]\.type\.indexOf\("image\/"\) === 0 \? items\[i\]\.getAsFile\(\) : null;\s*if \(f\) addItem\(f\);/.test(uploadHtml));
  // memory-§66 law: the literal-version pin drifted on every bump (red since
  // the 1.9.198 wave-2 deploy) — a SHAPE pin, like the health-version rider.
  t('VERSION is a 1.9.x literal', /const VERSION = '1\.9\.\d+';/.test(srv), (srv.match(/const VERSION = '[^']+';/) || [])[0]);
}

// ══ §2 real-server E2E ══════════════════════════════════════════════════════
console.log('§2 real-server E2E (cache discipline + pages)');
const PORT = 7169;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_DIR = path.join(os.tmpdir(), `task396-db-${Date.now()}`);
fs.mkdirSync(DB_DIR, { recursive: true });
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
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB_URL, SECRET_KEY: 'task396-local-e2e' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });

try {
  t('server boots', await waitUp(), bootLog.slice(-300));
  const health = await (await fetch(`${BASE}/health`)).json();
  t('health face ships Cache-Control: no-store', (await fetch(`${BASE}/health`)).headers.get('cache-control') === 'no-store');
  t('server serves a current 1.9.x', /^1\.9\.\d+$/.test(health.version || ''), health.version);
  const sd = await fetch(`${BASE}/status/data`);
  t('/status/data ships no-store', sd.headers.get('cache-control') === 'no-store', sd.headers.get('cache-control'));
  t('/status/data → 200 (unchanged behavior)', sd.status === 200, sd.status);
  const up = await fetch(`${BASE}/upload`);
  t('/upload ships no-store', up.headers.get('cache-control') === 'no-store', up.headers.get('cache-control'));
  t('/upload → 200', up.status === 200, up.status);
  const st = await fetch(`${BASE}/status`);
  t('/status still serves (parity untouched)', st.status === 200, st.status);
  const stHtml = await st.text();
  t('served status page carries the guarded theme read', stHtml.includes('try { theme = localStorage.getItem'));
  t('served status page carries the Escape-leak fix', stHtml.includes('document.removeEventListener("keydown", esc)'));
  const page = await fetch(`${BASE}/configure`);
  t('GET /configure → 200', page.status === 200, page.status);
  const pageHtml = await page.text();
  const servedPin = pageHtml.match(/configure\.js\?v=([0-9a-f]{12})/)?.[1];
  t('served js pin is the Task-354 content buster (differs from the v274 hand pin)', typeof servedPin === 'string' && servedPin.length === 12 && servedPin !== '274', pageHtml.match(/configure\.js\?v=[0-9a-f]*/)?.[0]);
  const jsRes = await fetch(`${BASE}/public/configure.js?v=275`);
  t('GET configure.js?v=275 → 200', jsRes.status === 200, jsRes.status);
  const servedJs = await jsRes.text();
  t('served configure.js carries the dirty-memo fix', servedJs.includes('look, theme, febboxToken]);') && servedJs.includes('out.look = canonJson(parsed)'));
  t('served configure.js carries the sign-out febbox clear', servedJs.includes('setFebboxToken("")'));
} catch (e) {
  t('§2 ran to completion', false, e?.stack || e);
} finally {
  server.kill('SIGTERM');
}

console.log(`\ntask396_hunt_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
