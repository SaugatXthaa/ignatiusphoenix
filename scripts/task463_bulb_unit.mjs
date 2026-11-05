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

let sandboxSrc = '';
try {
  for (const p of parts) {
    sandboxSrc += (p.startsWith('const mix') || p.startsWith('const quickThemeMemEmpty')) ? extractStmt(js, p) + '\n' : extractBlock(js, p) + '\n';
  }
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
// Task 475 re-aim: the bulb flip is VOLATILE — it writes the quickTone slot
// (viewLook/viewTheme), never the real look/theme states, so the config
// dirty compares never see the bulb (owner: no "Unsaved changes" for a tone
// flip). The decision/paint math (Task 463/473) is unchanged on the VIEW pair.
t('A1 label announces the CANVAS tone (effectiveLookTone on the VIEW pair), not the base state',
  /label: effectiveLookTone\(viewLook, viewTheme\) === "dark" \? "Use light mode" : "Use dark mode"/.test(js),
  'label not canvas-aware');
t('A2 stock design keeps the plain flip (no preset AND bg=theme on the PAINTED pair) — Task 473: with the same-tick pre-paint',
  /if \(!viewLook\.theme && viewLook\.bg === "theme"\) \{\s*\n\s*const next = viewTheme === "dark" \? "light" : "dark";\s*\n\s*paintNow\(next\);\s*\n\s*setQuickTone\(\{ look: viewLook, theme: next \}\);\s*\n\s*return;/.test(js),
  'stock early-return missing');
t('A2b Task 473 INSTANT FLIP: paintNow writes dataset + theme-color BEFORE setState (same meta colors as the [viewTheme] effect)',
  /const paintNow = \(t\) => \{/.test(js) &&
  /document\.documentElement\.dataset\.theme = t;/.test(js) &&
  /content", t === "dark" \? "#101114" : "#f4f6fa"\)/.test(js) &&
  /paintNow\(next\);\s*\n\s*setQuickTone\(\{ look: viewLook, theme: next \}\);/.test(js) &&
  /paintNow\(nxt\.uiTheme\);\s*\n\s*setQuickTone\(\{ look: nxt\.look, theme: nxt\.uiTheme \}\);/.test(js),
  'paintNow pre-write shape missing');
t('A3 handler decides via quickThemeNext on the VIEW pair with the session memory ref',
  js.includes('quickThemeNext(viewLook, viewTheme, quickThemeMemRef.current)') && js.includes('quickThemeMemRef.current = nxt.mem'),
  'handler wiring missing');
t('A4 handler publishes into the VOLATILE slot + the Themes status line — Save stays coherent (config.look untouched by the bulb)',
  /setQuickTone\(\{ look: nxt\.look, theme: nxt\.uiTheme \}\);\s*\n\s*setLookMsg\(\{ ok: true, text: nxt\.msg \}\);/.test(js),
  'volatile publish missing');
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
// Task 475 THE VOLATILE LAW: the bulb handler must NEVER write the real
// look/theme states (that is exactly the dirty-bug class), and every paint
// consumer must ride the VIEW pair.
{
  const handler = extractBlock(js, 'onClick: () => {\n              // Task 473 INSTANT FLIP');
  t('A8 bulb handler never writes the real states (no setTheme/setLook in the handler)',
    !/setTheme\(/.test(handler) && !/setLook\(/.test(handler) && /setQuickTone\(/.test(handler),
    'handler touches real states');
  t('A9 view pair drives the paint effect + the embed theme sync (localStorage channel)',
    /applyLookToDom\(viewLook, viewTheme\);\s*\n\s*\}, \[viewLook, viewTheme\]\);/.test(js) &&
    /document\.documentElement\.dataset\.theme = viewTheme;/.test(js) &&
    /localStorage\.setItem\("phoenix-theme", viewTheme\)/.test(js),
    'paint consumers not view-paired');
  t('A10 explicit look edits clear the override (setLook wrapper) + Themes tab entry returns the canvas to the real look',
    /const setLook = useCallback\(\(next, msg\) => \{\s*\n\s*setQuickTone\(null\);/.test(js) &&
    /if \(activeTab === "themes"\) setQuickTone\(null\);/.test(js),
    'override-clearing law missing');
  t('A11 the dirty compares keep look/theme deps — a REAL themes edit still dirties (Task-396 law)',
    /committedFormatter, sourcesReady, look, theme, febboxToken\]\);/.test(js),
    'configDirty deps lost look/theme');
  t('A12 the quickTone slot is memory-only state (no persistence anywhere)',
    /const \[quickTone, setQuickTone\] = useState\(null\);/.test(js) &&
    !/quickTone[^;]*localStorage/.test(js),
    'quickTone persistence leaked');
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

console.log(`\ntask463_bulb_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
