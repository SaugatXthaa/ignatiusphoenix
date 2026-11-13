#!/usr/bin/env node
// Task 463 — the configure-UI light/dark bulb suite.
//
// The user report: "light and dark mode bulb in configuration ui doesn't
// work, no matter how much user press it does nothing."
//
// Reproduced live (headless browser, pre-fix): with a bg override active
// (Dark grey), three bulb presses flipped the base-theme STATE while
// applyLookToDom kept pinning the rendered tone to the override's luminance
// (bgTone) — pixel-identical page forever, and the aria-label desynced from
// the canvas. The preset branch had the same blind spot (it read only the
// preset's own tone, never the canvas).
//
// Fix: effectiveLookTone() mirrors the applier's tone math (bgTone ||
// presetTone || baseTheme); quickThemeNext() snapshots the current look into
// its tone slot and restores the remembered opposite-tone look (or
// synthesizes glacier/oled on the stock canvas when none exists). The stock
// design keeps the pre-Task-463 plain flip byte-identically.
//
// Part A: static pins (handler shape, label truth, stock-path guard).
// Part B: behavioral — the REAL helpers are extracted from configure.js and
//   executed in a vm sandbox (no regex-mirrored math: the actual code runs).
import { readFileSync } from 'fs';
import vm from 'vm';

const ROOT = '/home/z/my-project/phoenix-analysis';
const js = readFileSync(`${ROOT}/public/configure.js`, 'utf8');

let pass = 0, fail = 0;
const t = (name, ok, got) => {
  if (ok) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}: ${String(got).slice(0, 300)}`); }
};

// ── extraction: brace-matched function/object lifting ──────────────────────
function extractBlock(src, startMarker) {
  const i = src.indexOf(startMarker);
  if (i < 0) throw new Error(`marker not found: ${startMarker}`);
  const open = src.indexOf('{', i);
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(i, j + 1) + (src[j + 1] === ';' ? ';' : ''); }
  }
  throw new Error(`unbalanced braces at: ${startMarker}`);
}
// const-arrow statements (`const x = () => ({...});`) end at a depth-0 `;`.
function extractStmt(src, startMarker) {
  const i = src.indexOf(startMarker);
  if (i < 0) throw new Error(`marker not found: ${startMarker}`);
  let depth = 0;
  for (let j = src.indexOf('{', i); j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') depth--;
    else if (src[j] === ';' && depth === 0) return src.slice(i, j + 1);
  }
  throw new Error(`unterminated statement at: ${startMarker}`);
}

const parts = ['const LOOK_DEFAULTS = ', 'const LOOK_THEMES = ', 'const LOOK_BGS = '];
for (const n of ['lookHsl2rgb', 'lookLum', 'lookRgb2hex', 'lookHexNow', 'lookHex2rgb', 'lookBgStops', 'effectiveLookTone', 'quickThemeNext']) parts.push(`function ${n}(`);
parts.push('const mix = ');
parts.push('const quickThemeMemEmpty = ');
// Task 477: quickThemeNext reads LOOK_GEO_KEYS — a brace-less array line, so
// it gets its own line-match (extractBlock would swallow quickThemeNext's
// braces and double-declare the function in the sandbox).
const geoLine = js.match(/const LOOK_GEO_KEYS = \[[^\]]*\];/);
if (!geoLine) { console.log('  FAIL helper extraction: LOOK_GEO_KEYS line not found'); process.exit(1); }

let sandboxSrc = '';
try {
  for (const p of parts) {
    sandboxSrc += (p.startsWith('const mix') || p.startsWith('const quickThemeMemEmpty')) ? extractStmt(js, p) + '\n' : extractBlock(js, p) + '\n';
  }
  sandboxSrc += geoLine[0] + '\n';
} catch (e) {
  console.log(`  FAIL helper extraction: ${e.message}`);
  process.exit(1);
}

const ctx = { window: undefined, console };
ctx.window = undefined; // typeof window !== 'undefined' guard must hold
vm.createContext(ctx);
// top-level const/let in a vm Script stay in the script's lexical scope —
// re-export the lifted bindings so the harness can reach them.
vm.runInContext(sandboxSrc +
  ';this.__exports = { LOOK_DEFAULTS, LOOK_THEMES, LOOK_BGS, lookBgStops, effectiveLookTone, quickThemeNext, quickThemeMemEmpty };', ctx);
const { LOOK_DEFAULTS, LOOK_THEMES, LOOK_BGS, lookBgStops, effectiveLookTone, quickThemeNext, quickThemeMemEmpty } = ctx.__exports;

// ── Part A: static pins ─────────────────────────────────────────────────────
console.log('— Part A: static pins —');
// Task 477 re-aim (owner: "Revert back for the only bulb on and off not to
// show unsaved changes fixed to before of that fix… It broke the bulb on and
// off"): Task 475's volatile quickTone layer is REVERTED — the bulb writes
// the REAL look/theme states again (pre-475 law, Task 463 shape). The
// decision/paint math (Task 463/473) is byte-preserved.
t('A1 label announces the CANVAS tone (effectiveLookTone), not the base state',
  /label: effectiveLookTone\(look, theme\) === "dark" \? "Use light mode" : "Use dark mode"/.test(js),
  'label not canvas-aware');
t('A2 stock design keeps the plain flip (no preset AND bg=theme) — Task 473: with the same-tick pre-paint',
  /if \(!look\.theme && look\.bg === "theme"\) \{\s*\n\s*const next = theme === "dark" \? "light" : "dark";\s*\n\s*paintNow\(next\);\s*\n\s*setTheme\(next\);\s*\n\s*return;/.test(js),
  'stock early-return missing');
t('A2b Task 473 INSTANT FLIP: paintNow writes dataset + theme-color BEFORE setState (same meta colors as the [theme] effect)',
  /const paintNow = \(t\) => \{/.test(js) &&
  /document\.documentElement\.dataset\.theme = t;/.test(js) &&
  /content", t === "dark" \? "#101114" : "#f4f6fa"\)/.test(js) &&
  /paintNow\(next\);\s*\n\s*setTheme\(next\);/.test(js) &&
  /paintNow\(nxt\.uiTheme\);\s*\n\s*setLook\(nxt\.look/.test(js),
  'paintNow pre-write shape missing');
t('A3 handler decides via quickThemeNext with the session memory ref',
  js.includes('quickThemeNext(look, theme, quickThemeMemRef.current)') && js.includes('quickThemeMemRef.current = nxt.mem'),
  'handler wiring missing');
t('A4 handler publishes setTheme(uiTheme) — Save stays coherent (config.look.uiTheme)',
  /setLook\(nxt\.look, \{ ok: true, text: nxt\.msg \}\);\s*\n\s*setTheme\(nxt\.uiTheme\);/.test(js),
  'setTheme(nxt.uiTheme) missing');
t('A5 memory ref is memory-only (useRef, no localStorage)',
  js.includes('const quickThemeMemRef = useRef(quickThemeMemEmpty());') &&
  !/quickThemeMemRef[^;]*localStorage/.test(js),
  'memory ref wrong shape');
t('A6 effectiveLookTone guards window (Node-safe, auto resolves only in browser)',
  /typeof window !== "undefined" && window\.matchMedia/.test(extractBlock(js, 'function effectiveLookTone(')),
  'window guard missing');
t('A7 helper tone math mirrors the applier: bgTone || presetTone || baseTheme',
  /return bgTone \|\| \(th \? th\.tone : baseTheme\);/.test(js),
  'tone fallback chain wrong');
// Task 477 (owner, with the revert: "Make all themes and options to follow
// all the settings and option in themes section… roundness and everything as
// per the settings and options for all themes, backgrounds, looks and other
// all option"): the GEOMETRY LAW — every quickTheme result carries the LIVE
// pane settings; the Task-396 dirty law stays pinned too.
{
  t('A8 LOOK_GEO_KEYS covers every Themes-section control (fs/font/surf/rad/dens/anim/animSpd/glow/aur)',
    js.includes('const LOOK_GEO_KEYS = ["fs", "font", "surf", "rad", "dens", "anim", "animSpd", "glow", "aur"];'),
    'geometry key list wrong');
  t('A9 synth branch spreads the live geometry AFTER the tone fields (LOOK_DEFAULTS + glacier/oled + ...geo)',
    /\{ \.\.\.LOOK_DEFAULTS, theme: target === "light" \? "glacier" : "oled", \.\.\.geo, uiTheme: target \}/.test(js),
    'synth shape wrong');
  t('A10 remembered branch re-rides the live geometry (remembered tone + current settings)',
    /\{ \.\.\.remembered, \.\.\.geo, uiTheme: target \}/.test(js),
    'remembered shape wrong');
  t('A11 the dirty compares keep look/theme deps — a REAL themes edit still dirties (Task-396 law)',
    /committedFormatter, committedPreviewInput, sourcesReady, savedTemplates, localVersions, activatedVersionId, activeTemplateId, look, theme, febboxToken, badgePackTick\]\);/.test(js),
    'configDirty deps lost look/theme');
  t('A12 the volatile quickTone layer is fully GONE (Task-475 revert is complete)',
    !js.includes('setQuickTone') && !js.includes('viewLook') && !js.includes('viewTheme') && !js.includes('viewRef'),
    'volatile layer leftover');
}

// ── Part B: behavioral (the real code, executed) ───────────────────────────
console.log('— Part B: behavioral (extracted code executed) —');

t('B0 extraction completeness',
  LOOK_DEFAULTS && LOOK_THEMES && LOOK_BGS && typeof effectiveLookTone === 'function' &&
  typeof quickThemeNext === 'function' && typeof quickThemeMemEmpty === 'function' && typeof lookBgStops === 'function',
  'missing extracted pieces');

const D = { ...LOOK_DEFAULTS }; // stock look

// B1 stock: no preset, bg=theme → base theme passthrough (the flip lane).
t('B1 stock passthrough dark', effectiveLookTone(D, 'dark') === 'dark', effectiveLookTone(D, 'dark'));
t('B1 stock passthrough light', effectiveLookTone({ ...D, theme: null }, 'light') === 'light', effectiveLookTone({ ...D, theme: null }, 'light'));

// B2 presets resolve to their catalog tone.
t('B2 oled preset → dark', effectiveLookTone({ ...D, theme: 'oled' }, 'light') === 'dark', '');
t('B2 glacier preset → light', effectiveLookTone({ ...D, theme: 'glacier' }, 'dark') === 'light', '');
t('B2 graphite preset → dark', effectiveLookTone({ ...D, theme: 'graphite' }, 'light') === 'dark', '');

// B3 THE BUG CLASS: a bg override pins the tone regardless of base/preset.
t('B3 grey override pins dark (base light) — the dead-bulb state',
  effectiveLookTone({ ...D, bg: 'grey' }, 'light') === 'dark',
  effectiveLookTone({ ...D, bg: 'grey' }, 'light'));
t('B3 white override pins light (base dark)',
  effectiveLookTone({ ...D, bg: 'white' }, 'dark') === 'light',
  effectiveLookTone({ ...D, bg: 'white' }, 'dark'));
t('B3 custom dark gradient pins dark',
  effectiveLookTone({ ...D, bg: 'custom', bgA: '#0d4a63', bgB: '#06202e' }, 'light') === 'dark', '');
t('B3 override wins over preset tone too (white over oled)',
  effectiveLookTone({ ...D, theme: 'oled', bg: 'white' }, 'dark') === 'light', '');

// B4 auto resolves through matchMedia (stubbed per case).
{
  const savedWindow = ctx.window;
  ctx.window = { matchMedia: () => ({ matches: true }) };
  t('B4 auto + device light → light', effectiveLookTone({ ...D, theme: 'auto' }, 'dark') === 'light', '');
  ctx.window = { matchMedia: () => ({ matches: false }) };
  t('B4 auto + device dark → dark', effectiveLookTone({ ...D, theme: 'auto' }, 'light') === 'dark', '');
  ctx.window = savedWindow;
}

// B5→B7 the toggle decision: snapshot → synth → restore round trip.
{
  const mem0 = quickThemeMemEmpty();
  const userLook = { ...D, bg: 'grey', uiTheme: 'light' }; // the dead-bulb state (canvas dark, base light)
  // press 1: current tone dark → snapshot dark, no light memory → synth glacier
  const r1 = quickThemeNext(userLook, 'light', mem0);
  t('B5 press1 uiTheme flips to light', r1.uiTheme === 'light', r1.uiTheme);
  t('B5 press1 look is glacier (light preset)', r1.look.theme === 'glacier', r1.look.theme);
  t('B5 press1 synth rides the STOCK canvas (bg=theme) so the flip is visible', r1.look.bg === 'theme', r1.look.bg);
  t('B5 press1 message', r1.msg === 'Light preset on', r1.msg);
  t('B5 press1 snapshot: dark slot = the user look, byte-exact (bg override kept)',
    JSON.stringify(r1.mem.dark) === JSON.stringify({ ...userLook, uiTheme: 'dark' }), JSON.stringify(r1.mem.dark));
  t('B5 press1 light slot still empty (synth, not remembered)', r1.mem.light === null, '');

  // press 2 (now on glacier): current tone light → snapshot light, dark memory exists → restore
  const r2 = quickThemeNext(r1.look, r1.uiTheme, r1.mem);
  t('B6 press2 restores the user look exactly (override intact)',
    JSON.stringify(r2.look) === JSON.stringify({ ...userLook, uiTheme: 'dark' }), JSON.stringify(r2.look));
  t('B6 press2 uiTheme → dark', r2.uiTheme === 'dark', r2.uiTheme);
  t('B6 press2 light slot now holds the glacier look', r2.mem.light && r2.mem.light.theme === 'glacier', '');

  // presses 3-4: stable alternation, nothing destroyed
  const r3 = quickThemeNext(r2.look, r2.uiTheme, r2.mem);
  const r4 = quickThemeNext(r3.look, r3.uiTheme, r3.mem);
  t('B7 press3 → light again (glacier look)', r3.look.theme === 'glacier' && r3.look.bg === 'theme', '');
  t('B7 press4 → the user look again (override intact)',
    JSON.stringify(r4.look) === JSON.stringify({ ...userLook, uiTheme: 'dark' }), '');

  // B8 preset lane: preset active, stock canvas → same memory semantics.
  const graphiteLook = { ...D, theme: 'graphite', uiTheme: 'dark' };
  const p1 = quickThemeNext(graphiteLook, 'dark', quickThemeMemEmpty());
  t('B8 preset dark → synth glacier light', p1.look.theme === 'glacier' && p1.mem.dark.theme === 'graphite', '');
  const p2 = quickThemeNext(p1.look, p1.uiTheme, p1.mem);
  t('B8 second press restores the preset (old code lost it to oled)',
    p2.look.theme === 'graphite', p2.look.theme);

  // B9 light-current lane (white override): flip targets dark.
  const whiteLook = { ...D, bg: 'white', uiTheme: 'light' };
  const w1 = quickThemeNext(whiteLook, 'light', quickThemeMemEmpty());
  t('B9 white canvas flips dark (oled synth)', w1.uiTheme === 'dark' && w1.look.theme === 'oled', `${w1.uiTheme}/${w1.look.theme}`);
  t('B9 white look snapshotted into light slot', w1.mem.light && w1.mem.light.bg === 'white', '');
}

// B10→B12 Task 477 THE GEOMETRY LAW: the opposite-tone look carries the LIVE
// Themes-section settings — the measured 1.9.268 bug was a 38px/Liquid/Roomy
// canvas snapping to stock 10px/Solid/Cozy on the first opposite-tone flip.
{
  const styled = { ...D, rad: 38, surf: 'liquid', dens: 'roomy', font: 'tech', fs: 110, anim: 'breathe', animSpd: 150, glow: true, aur: 55, bg: 'grey', uiTheme: 'light' };
  // B10 synthesis: stock glacier tone, user geometry intact, tone fields per-side.
  const g1 = quickThemeNext(styled, 'light', quickThemeMemEmpty());
  t('B10 synth keeps rad 38', g1.look.rad === 38, g1.look.rad);
  t('B10 synth keeps surf liquid + dens roomy', g1.look.surf === 'liquid' && g1.look.dens === 'roomy', `${g1.look.surf}/${g1.look.dens}`);
  t('B10 synth keeps font tech + fs 110', g1.look.font === 'tech' && g1.look.fs === 110, `${g1.look.font}/${g1.look.fs}`);
  t('B10 synth keeps anim breathe @150 + glow + aur 55', g1.look.anim === 'breathe' && g1.look.animSpd === 150 && g1.look.glow === true && g1.look.aur === 55, '');
  t('B10 synth still rides the stock light tone (glacier, bg=theme — flip visible)', g1.look.theme === 'glacier' && g1.look.bg === 'theme', `${g1.look.theme}/${g1.look.bg}`);
  t('B10 synth accent is the stock DEFAULT (preset-owned, not carried from a bg-override look)',
    g1.look.hue === LOOK_DEFAULTS.hue && g1.look.sat === LOOK_DEFAULTS.sat, `${g1.look.hue}/${g1.look.sat}`);
  t('B10 snapshot keeps the user look byte-exact (grey override pins dark → dark slot)',
    JSON.stringify(g1.mem.dark) === JSON.stringify({ ...styled, uiTheme: 'dark' }), JSON.stringify(g1.mem.dark));
  // B11 remembered restore re-rides the CURRENT geometry after a slider move.
  const moved = { ...g1.look, rad: 20, dens: 'cozy' }; // user drags roundness 38→20 while light
  const g2 = quickThemeNext(moved, g1.uiTheme, g1.mem);
  t('B11 remembered restore takes the NEW rad 20 (no stale snapshot geometry)', g2.look.rad === 20, g2.look.rad);
  t('B11 remembered restore takes the NEW dens cozy', g2.look.dens === 'cozy', g2.look.dens);
  t('B11 remembered restore brings back the user TONE (grey override)', g2.look.bg === 'grey' && g2.uiTheme === 'dark', `${g2.look.bg}/${g2.uiTheme}`);
  t('B11 the moved look is snapshotted into the light slot for the next flip',
    g2.mem.light && g2.mem.light.rad === 20, '');
  // B12 preset lane geometry: a preset look flips with its geometry intact.
  const preset = { ...D, ...{ theme: 'midnight', hue: 278, sat: 95, lit: 76, rad: 30, surf: 'glass' }, uiTheme: 'dark' };
  const p1 = quickThemeNext(preset, 'dark', quickThemeMemEmpty());
  t('B12 preset flip keeps rad 30 + surf glass', p1.look.rad === 30 && p1.look.surf === 'glass', `${p1.look.rad}/${p1.look.surf}`);
  t('B12 preset flip to stock glacier (preset tone not carried into the synth)', p1.look.theme === 'glacier', p1.look.theme);
}

console.log(`\ntask463_bulb_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
