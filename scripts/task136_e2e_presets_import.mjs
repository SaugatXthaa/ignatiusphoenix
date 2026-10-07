// Task 136 — E2E: (1) source presets are TAG-DRIVEN — clicking 4K Cinema /
// Anime / Fast & Light / Regional selects EVERY registry source carrying the
// matching tag (so future tagged sources join automatically), and (2) the
// formatter Editor's Import button reads REAL files picked from the device —
// the file's JSON is parsed and applied, every format lands in the Saved
// library (deduped), bad files fail with a message instead of crashing.
//
// Drives the REAL page on an own-spawned server (:7160) with agent-browser:
//   P1. 4K Cinema count === sources.json tags incl '4K'
//   P2. Anime count === tags incl 'Anime' || animeOnly || contentTypes anime (+4khdhub extra)
//   P3. Fast & Light count === tags incl 'Fast' (vidfast/videasyto now tagged)
//   P4. Regional count === tags incl Regional|Hindi|Persian
//   P5. chip gets the is-active state; Everything === full registry
//   F1. import {name,description} file → applied to editor + saved (1 row)
//   F2. import templates-file (2 formats) → 3 rows, first applied
//   F3. re-import same file → "Already in your saved formats", rows unchanged
//   F4. bad file → "not valid JSON" message, no crash, rows unchanged
//   F5. imported config reaches buildConfig (autosave localStorage)
// Run: node scripts/task136_e2e_presets_import.mjs
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';

const PORT = 7160;
const BASE = `http://127.0.0.1:${PORT}`;
const AB = ['agent-browser', '--session', 't136'];

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); console.log(`  FAIL ${name} → ${String(got).slice(0, 300)}`); }
}
function ab(...args) {
  return execFileSync(AB[0], [...AB.slice(1), ...args], { encoding: 'utf8', timeout: 45000 });
}
// eval returns strings JSON-quoted — strip the wrapper for comparisons
const ev = (expr) => ab('eval', expr).trim().replace(/^"|"$/g, '');
function abTry(...args) { try { return ab(...args); } catch (e) { return String(e.stderr || e.stdout || e); } }
async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
const selectedCount = () => Number(ab('eval', `document.querySelectorAll('.provider-card[aria-pressed="true"]').length`).trim());
const selectedIds = () => {
  const raw = ab('eval', `JSON.stringify(Array.from(document.querySelectorAll('.provider-card[aria-pressed="true"] .provider-name')).map(e => e.textContent))`);
  return JSON.parse(raw.trim());
};
function clickChip(label) {
  ab('eval', `(() => { const b = Array.from(document.querySelectorAll('.preset-bar .preset-chip')).find(x => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) throw new Error('chip not found: ${label}'); b.click(); return 'ok'; })()`);
}

const server = spawn('node', ['src/index.js'], {
  cwd: '/home/z/my-project/phoenix-analysis',
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });

try {
  t('server boots', await waitUp(), bootLog.slice(-400));

  // ── expected preset membership straight from the registry the page reads ──
  const reg = await (await fetch(`${BASE}/sources.json`)).json();
  const ids = reg.map((s) => s.id);
  const exp4k = reg.filter((s) => s.tags.includes('4K')).map((s) => s.id);
  const expAnime = reg.filter((s) => s.tags.includes('Anime') || s.animeOnly === true || (Array.isArray(s.contentTypes) && s.contentTypes.includes('anime'))).map((s) => s.id);
  if (ids.includes('4khdhub') && !expAnime.includes('4khdhub')) expAnime.push('4khdhub'); // legacy extra
  const expFast = reg.filter((s) => s.tags.includes('Fast')).map((s) => s.id);
  const expRegional = reg.filter((s) => s.tags.includes('Regional') || s.tags.includes('Hindi') || s.tags.includes('Persian')).map((s) => s.id);
  t('registry sane (>50 sources)', ids.length > 50, `${ids.length}`);
  t('tag data non-trivial (4K/Anime/Regional/Fast all populated)', exp4k.length > 5 && expAnime.length > 10 && expRegional.length > 5 && expFast.length >= 4,
    `4K=${exp4k.length} Anime=${expAnime.length} Regional=${expRegional.length} Fast=${expFast.length}`);
  t('vidfast + videasyto carry Fast (parity with old curated list)', expFast.includes('vidfast') && expFast.includes('videasyto'), expFast.join(','));

  // ── browser: real page ──
  ab('set', 'viewport', '1280', '900');
  ab('open', `${BASE}/configure`);
  abTry('wait', '--fn', `document.querySelectorAll('.nav-item').length >= 7`, '--timeout', '20000');

  // go to the Sources tab (sidebar nav buttons carry a badge span — match the
  // FIRST inner span, which is the label)
  const navClick = (label) => ab('eval', `(() => { const b = Array.from(document.querySelectorAll('.nav-item')).find(x => (x.querySelector('span')?.textContent || '').trim() === ${JSON.stringify(label)}); if (!b) throw new Error('nav not found: ${label}'); b.click(); return 'ok'; })()`);
  navClick('Sources');
  abTry('wait', '--fn', `document.querySelectorAll('.preset-bar .preset-chip').length >= 5`, '--timeout', '10000');

  // negative check helper: find a provider card by its LABEL (cards show
  // s.label, not the id), read aria-pressed
  const labelOf = new Map(reg.map((s) => [s.id, s.label || s.id]));
  const cardPressed = (id) => ev(`(() => { const c = Array.from(document.querySelectorAll('.provider-card')).find(x => x.querySelector('.provider-name')?.textContent === ${JSON.stringify(labelOf.get(id))}); return c ? c.getAttribute('aria-pressed') : 'nocard'; })()`);

  for (const [label, expected] of [
    ['4K Cinema', exp4k], ['Anime', expAnime], ['Fast & Light', expFast], ['Regional / South Asian', expRegional],
  ]) {
    clickChip(label);
    const ok = abTry('wait', '--fn', `document.querySelectorAll('.provider-card[aria-pressed="true"]').length === ${expected.length}`, '--timeout', '8000');
    const got = selectedCount();
    t(`P: "${label}" selects all ${expected.length} tagged sources`, ok.includes('true') || got === expected.length, `got ${got}`);
    // exact membership: a registry source OUTSIDE the preset must stay off
    const outsider = reg.find((s) => !expected.includes(s.id));
    t(`P: "${label}" excludes non-members (e.g. ${outsider.id})`, cardPressed(outsider.id) === 'false', cardPressed(outsider.id));
  }
  // chip active state after clicking 4K Cinema again
  clickChip('4K Cinema');
  const isActive = ab('eval', `Array.from(document.querySelectorAll('.preset-bar .preset-chip')).find(x => x.textContent.trim() === '4K Cinema').classList.contains('is-active')`);
  t('P: clicked chip carries is-active', isActive.trim() === 'true', isActive);
  clickChip('Everything');
  const everything = abTry('wait', '--fn', `document.querySelectorAll('.provider-card[aria-pressed="true"]').length === ${ids.length}`, '--timeout', '8000');
  t('P: Everything === full registry', everything.includes('true') || selectedCount() === ids.length, `${selectedCount()}/${ids.length}`);

  // ── formatter file import ──
  // Task 203 semantics: EDITOR import is APPLY-ONLY — the pair lands in the
  // editor and goes live for streams, the Saved library is untouched until
  // the editor's Save tool is used. The SAVED tab's own Import keeps its
  // direct-to-library auto-add path.
  navClick('Formatter');
  abTry('wait', '--fn', `Array.from(document.querySelectorAll('button')).some(x => x.textContent.trim() === 'Import')`, '--timeout', '10000');
  // Editor tab is the default formatter sub-tab. The click that OPENS the
  // picker can't be automated (native dialog) — the input itself is what we
  // exercise, exactly as the change handler receives it.

  // fresh ref per upload — React re-renders the editor tab on every switch,
  // so re-snapshot and grab the file input's ref ("Choose Files") each time
  const revealInput = () => ab('eval', `(() => { const i = document.querySelector('input[type="file"]'); if (!i) return 'noinput'; i.removeAttribute('aria-hidden'); i.style.display = 'block'; i.style.opacity = '0.01'; return 'ok'; })()`);
  const uploadFile = (path) => {
    const snap = ab('snapshot', '-i');
    const ref = snap.split('\n').find((l) => /Choose Files?/i.test(l))?.match(/ref=(e\d+)/)?.[1];
    if (!ref) throw new Error('file input ref not found in snapshot');
    ab('upload', `@${ref}`, path);
  };
  const gotoEditorTab = () => {
    ab('eval', `(() => { const b = Array.from(document.querySelectorAll('.segmented-btn')).find(x => x.textContent.trim() === 'Editor'); if (b) b.click(); return 'ok'; })()`);
    abTry('wait', '--fn', `Array.from(document.querySelectorAll('button')).some(x => x.textContent.trim() === 'Import')`, '--timeout', '5000');
  };
  const gotoSavedTab = () => {
    ab('eval', `(() => { const b = Array.from(document.querySelectorAll('.segmented-btn')).find(x => x.textContent.trim() === 'Saved'); if (b) b.click(); return 'ok'; })()`);
    abTry('wait', '--fn', `document.body.textContent.includes('Save as many formats as you like')`, '--timeout', '5000');
    return Number(ev(`document.querySelectorAll('[role="option"]').length`));
  };

  // F1 — shared formatter shape {name, description}: apply-only
  fs.writeFileSync('/tmp/t136_shared.json', JSON.stringify({ name: '{source.name} · T136', description: '{stream.size::bytes} T136' }, null, 2));
  revealInput();
  const snapLine = ab('snapshot', '-i').split('\n').find((l) => /Choose Files/i.test(l)) || '';
  t('F: hidden file input referenceable', /ref=e\d+/.test(snapLine), snapLine.trim());
  uploadFile('/tmp/t136_shared.json');
  abTry('wait', '--fn', `document.querySelectorAll('textarea')[0].value.includes('T136')`, '--timeout', '8000');
  const nameVal = ev(`document.querySelectorAll('textarea')[0].value`);
  const descVal = ev(`document.querySelectorAll('textarea')[1].value`);
  t('F1: imported name template applied to editor', nameVal === '{source.name} · T136', nameVal);
  t('F1: imported description template applied', descVal === '{stream.size::bytes} T136', descVal);
  t('F1: import confirmation message shown', ab('eval', `document.body.textContent.includes('Imported 1 format from 1 file')`).trim() === 'true', 'message');
  t('F1: message tells the user to press Save', ab('eval', `document.body.textContent.includes('Press Save to add them to Saved formats')`).trim() === 'true', 'message');
  t('F1: editor import does NOT auto-add to Saved', gotoSavedTab() === 0, '0 rows expected');

  // F1b — only the editor's Save tool adds the imported pair to Saved
  gotoEditorTab();
  ab('eval', `(() => { const b = Array.from(document.querySelectorAll('button.tool-button.is-primary')).find(x => x.textContent.trim() === 'Save'); if (!b) return 'nosave'; b.click(); return 'ok'; })()`);
  abTry('wait', '--fn', `!!document.querySelector('input[aria-label="Format name"]')`, '--timeout', '8000');
  ab('eval', `(() => { const i = document.querySelector('input[aria-label="Format name"]'); const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; setter.call(i, 'T136 Saved'); i.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; })()`);
  ab('eval', `(() => { const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === 'Save format'); if (!b) return 'noconfirm'; b.click(); return 'ok'; })()`);
  abTry('wait', '--fn', `document.querySelectorAll('[role="option"]').length === 1`, '--timeout', '8000');
  t('F1b: editor Save tool adds the imported pair to Saved', gotoSavedTab() === 1, '1 row expected');

  // F2 — templates-library shape with two formats: still apply-only
  gotoEditorTab();
  revealInput();
  fs.writeFileSync('/tmp/t136_multi.json', JSON.stringify({ app: 'PhoeniX', kind: 'formatter-templates', version: 1, templates: [
    { id: 'x1', label: 'T136 Format A', name: 'A{name}', description: 'Adesc' },
    { id: 'x2', label: 'T136 Format B', name: 'B{name}', description: 'Bdesc' },
  ] }));
  uploadFile('/tmp/t136_multi.json');
  abTry('wait', '--fn', `document.querySelectorAll('textarea')[0].value === 'A{name}'`, '--timeout', '8000');
  const editorVal = ev(`document.querySelectorAll('textarea')[0].value`);
  const rows2 = gotoSavedTab();
  const activeRow = ev(`(document.querySelector('[role="option"][aria-selected="true"]')?.textContent || '')`);
  t('F2: 2-template file adds NOTHING to Saved (still 1 row)', rows2 === 1, `${rows2} rows`);
  t('F2: no saved row is marked active after apply-only import', !activeRow.includes('T136'), activeRow || 'none');
  t('F2: imported pair still applied in the editor', editorVal === 'A{name}', editorVal);

  // F3 — re-import the SAME file: applies again, library unchanged
  gotoEditorTab();
  revealInput();
  uploadFile('/tmp/t136_multi.json');
  abTry('wait', '--fn', `document.body.textContent.includes('Imported 2 formats from 1 file')`, '--timeout', '8000');
  t('F3: re-import applies again without adding rows', gotoSavedTab() === 1, '1 row expected');

  // F4 — bad file: error message, no crash, rows unchanged
  gotoEditorTab();
  revealInput();
  fs.writeFileSync('/tmp/t136_bad.txt', 'this is not json {{{');
  uploadFile('/tmp/t136_bad.txt');
  const badMsg = abTry('wait', '--fn', `document.body.textContent.includes('not valid JSON')`, '--timeout', '8000');
  t('F4: invalid file shows error message', badMsg.includes('true') || ev(`document.body.textContent.includes('not valid JSON')`) === 'true', 'message');
  t('F4: bad file adds nothing', gotoSavedTab() === 1, '1 row expected');
  const pageAlive = ev(`(() => { const b = Array.from(document.querySelectorAll('.nav-item')).find(x => (x.querySelector('span')?.textContent || '').trim() === 'Sources'); return b ? 'alive' : 'dead'; })()`) === 'alive';
  t('F4: page still interactive after bad file', pageAlive, 'page state');

  // F5 — Task 203/201: an editor import persists NOTHING until the user
  // presses Save — no localStorage config carry, no server write.
  const lsCfg = ev(`(function(){ for (const k of Object.keys(localStorage)) { try { const v = JSON.parse(localStorage.getItem(k)); if (v && typeof v === 'object' && v.formatter_name === 'A{name}') return 'carried'; } catch {} } return 'missing'; })()`);
  t('F5: imported templates are NOT auto-persisted', lsCfg === 'missing', lsCfg);

  // F6 — the Saved tab's OWN Import keeps the direct-to-library auto-add
  // path (importTemplatesFile): the file lands in the library immediately.
  revealInput();
  fs.writeFileSync('/tmp/t136_saved_import.json', JSON.stringify({ name: 'S{name}', description: 'Sdesc' }, null, 2));
  uploadFile('/tmp/t136_saved_import.json');
  abTry('wait', '--fn', `document.body.textContent.includes('Imported 1 template')`, '--timeout', '8000');
  t('F6: Saved-tab import auto-adds to the library', Number(ev(`document.querySelectorAll('[role="option"]').length`)) === 2, '2 rows expected');

  // no console errors during the whole session
  const errs = abTry('errors');
  t('no page errors', !/Error:/i.test(errs) || errs.trim().split('\n').filter((l) => /Error:/i.test(l)).length === 0, errs.slice(0, 200));

  ab('close');
} catch (e) {
  fail += 1;
  failures.push({ name: 'harness', got: String(e).slice(0, 400) });
  console.log('  FAIL harness →', String(e).slice(0, 400));
  abTry('close');
} finally {
  server.kill('SIGTERM');
}

console.log(`\ntask136 e2e: ${pass} pass, ${fail} fail`);
if (fail) { console.log(JSON.stringify(failures, null, 2)); process.exit(1); }
