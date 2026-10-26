#!/usr/bin/env node
// Task 364 — r35 effective-canvas ink unit battery (configure UI Themes).
// User report (img_5265…5273 batch): "after applying themes and all styles
// options the titles and options are not properly visible … fix for all
// themes and custom gradients colors setting options to show texts, options,
// settings and boxes." Measured on prod 1.9.160: picking the Ice bg (light
// canvas) kept the DARK ink (--lk-text #f4f7fb on #ffffff) — every label,
// pill, description and card title went white-on-white; a custom gradient
// with a light end washed the text at that end for every scroll position
// (the canvas is viewport-fixed). Root cause: lookPaletteFor()/applyLookToDom
// keyed the ink on the THEME/dashboard tone only and never consulted the
// painted canvas (LOOK_BGS[*].tone existed but had no consumer).
// The r35 fix, pinned here:
//   • lookHex2rgb / lookBgStops / lookReadabilityScrim exist and are pure
//   • lookPaletteFor takes forceTone (canvas tone) — presets keep theirs,
//     bg overrides follow the canvas, stock defaults fall back to baseTheme
//     (byte-identical at defaults — zero-drift doctrine)
//   • scrim geometry: same angle + stop percent hints as the canvas; dark
//     ink veils stops >0.22 (cap .62), light ink veils stops <0.44 keyed on
//     the MUTED shade (cap .5); no scrim for solids/single-stop bgs
//   • applyLookToDom publishes --lk-bgscrim + data-look-scrim, patches the
//     surfaces off the canvas average when an override is active, and sets
//     data-theme to the effective tone
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log(`  ✓ ${name}`); } catch (e) { fail++; console.error(`  ✗ ${name}: ${e?.message || e}`); } };

const js = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const slice = (a, b) => {
  const i = js.indexOf(a);
  assert.ok(i >= 0, `marker not found: ${a}`);
  const j = js.indexOf(b, i);
  assert.ok(j > i, `end marker not found: ${b}`);
  return js.slice(i, j);
};

// The look-engine constants + pure functions, evaluated standalone.
const engineSrc = [
  slice('const LOOK_THEMES', 'const LOOKS'),
  slice('const LOOKS', '// r29: the vertical'),
  slice('// ── color helpers', 'function parseLookConfig'),
  slice('const lookIsDefault', '// ── the DOM applier'),
].join('\n');
const engine = new Function(`${engineSrc}; return { LOOK_THEMES, LOOK_BGS, PHOENIX_PALETTE, mix, lookHsl2rgb, lookLum, lookRgb2hex, lookHex2rgb, lookBgStops, lookReadabilityScrim, lookPaletteFor };`)();
const { LOOK_BGS, PHOENIX_PALETTE, lookLum, lookHex2rgb, lookBgStops, lookReadabilityScrim, lookPaletteFor } = engine;

// ── 1. lookHex2rgb ──
t('lookHex2rgb: 6-digit', () => assert.deepEqual(lookHex2rgb('#0d4a63'), [13, 74, 99]));
t('lookHex2rgb: 3-digit expands', () => assert.deepEqual(lookHex2rgb('#fff'), [255, 255, 255]));
t('lookHex2rgb: 8-digit drops alpha', () => assert.deepEqual(lookHex2rgb('#0d4a63ff'), [13, 74, 99]));
t('lookHex2rgb: garbage → black (never throws)', () => assert.deepEqual(lookHex2rgb('#zz'), [0, 0, 0]));

// ── 2. lookBgStops ──
t('bg=theme → null stops (no override)', () => assert.equal(lookBgStops({ bg: 'theme' }), null));
t('unknown bg → null stops', () => assert.equal(lookBgStops({ bg: 'nope' }), null));
t('custom → [bgA, bgB]', () => assert.deepEqual(lookBgStops({ bg: 'custom', bgA: '#06202e', bgB: '#e8a07a' }), [{ hex: '#06202e' }, { hex: '#e8a07a' }]));
t('sunset preset → 3 stops with 55% hint carried', () => {
  const s = lookBgStops({ bg: 'sunset' });
  assert.equal(s.length, 3);
  assert.deepEqual(s.map((x) => x.hex), ['#2a0f2e', '#7a2850', '#e0705a']);
  assert.equal(s[1].pct, 55);
});
t('solid black → single stop (scrim will skip)', () => assert.deepEqual(lookBgStops({ bg: 'black' }), [{ hex: '#000' }]));

// ── 3. lookPaletteFor forceTone ──
t('stock + no forceTone → dark ink (zero drift)', () => assert.equal(lookPaletteFor({ theme: null }, 'dark').text, PHOENIX_PALETTE.dark.text));
t('stock + forceTone light (Ice) → light ink #151821', () => assert.equal(lookPaletteFor({ theme: null }, 'dark', 'light').text, '#151821'));
t('stock + forceTone light keeps stock accent byte-parity at defaults', () => {
  const pal = lookPaletteFor({ theme: null, hue: 219, sat: 100, lit: 83, shift: 40 }, 'dark', 'light');
  assert.equal(pal.accent, PHOENIX_PALETTE.light.accent);
  assert.equal(pal.accent2, PHOENIX_PALETTE.light.accent2);
});
t('oled preset + light canvas → light ink (canvas wins)', () => {
  const pal = lookPaletteFor({ theme: 'oled', hue: 219, sat: 100, lit: 83, shift: 40 }, 'dark', 'light');
  assert.equal(pal.text, '#0b1a2e');
});
t('oled preset + dark canvas → dark ink (preset tone kept)', () => {
  const pal = lookPaletteFor({ theme: 'oled', hue: 219, sat: 100, lit: 83, shift: 40 }, 'dark', 'dark');
  assert.equal(pal.text, '#eef5ff');
});
t('no forceTone on preset → preset tone (unchanged legacy path)', () => {
  const pal = lookPaletteFor({ theme: 'glacier', hue: 205, sat: 90, lit: 58, shift: 40 }, 'dark');
  assert.equal(pal.text, '#0b1a2e');
});

// ── 4. lookReadabilityScrim ──
const lum = (hx) => lookLum(lookHex2rgb(hx));
t('stock/theme bg → no scrim', () => assert.equal(lookReadabilityScrim({ bg: 'theme' }, null, null, 'dark'), null));
t('solid bg (1 stop) → no scrim', () => assert.equal(lookReadabilityScrim({ bg: 'black' }, lookBgStops({ bg: 'black' }), [lum('#000')], 'dark'), null));
t('owner custom dark→light: dark ink, veil 0→0.62 at 160°', () => {
  const stops = lookBgStops({ bg: 'custom', bgA: '#06202e', bgB: '#e8a07a' });
  const lums = stops.map((s) => lum(s.hex));
  const scrim = lookReadabilityScrim({ bg: 'custom', bgA: '#06202e', bgB: '#e8a07a', bgAng: 160 }, stops, lums, 'dark');
  assert.equal(scrim, 'linear-gradient(160deg,rgba(8,12,20,0.000),rgba(8,12,20,0.620))');
});
t('owner lighter custom: light ink, white veil 0.44→0 at the teal end', () => {
  const stops = lookBgStops({ bg: 'custom', bgA: '#0d4a63', bgB: '#e8a07a' });
  const lums = stops.map((s) => lum(s.hex));
  const avg = lums.reduce((a, b) => a + b, 0) / 2;
  assert.ok(avg > 0.45, 'sanity: this gradient must tip light');
  const scrim = lookReadabilityScrim({ bg: 'custom', bgA: '#0d4a63', bgB: '#e8a07a', bgAng: 160 }, stops, lums, 'light');
  assert.equal(scrim, 'linear-gradient(160deg,rgba(255,255,255,0.440),rgba(255,255,255,0.000))');
});
t('sunset preset: percent hints reused (0 / 55% / 100%)', () => {
  const stops = lookBgStops({ bg: 'sunset' });
  const lums = stops.map((s) => lum(s.hex));
  const scrim = lookReadabilityScrim({ bg: 'sunset' }, stops, lums, 'dark');
  assert.equal(scrim, 'linear-gradient(160deg,rgba(8,12,20,0.000),rgba(8,12,20,0.089) 55%,rgba(8,12,20,0.620))');
});
t('Ice (light gradient): no stop washes light ink → no scrim', () => {
  const stops = lookBgStops({ bg: 'ice' });
  const lums = stops.map((s) => lum(s.hex));
  assert.equal(lookReadabilityScrim({ bg: 'ice' }, stops, lums, 'light'), null);
});
t('custom black→white: light ink (avg .5), black end veiled at cap .5', () => {
  const stops = lookBgStops({ bg: 'custom', bgA: '#000000', bgB: '#ffffff' });
  const lums = stops.map((s) => lum(s.hex));
  const scrim = lookReadabilityScrim({ bg: 'custom', bgA: '#000000', bgB: '#ffffff', bgAng: 90 }, stops, lums, 'light');
  assert.equal(scrim, 'linear-gradient(90deg,rgba(255,255,255,0.500),rgba(255,255,255,0.000))');
});
t('arctic preset: bottom stop #1b86a3 (lum .44) washes white text → veiled', () => {
  const stops = lookBgStops({ bg: 'arctic' });
  const lums = stops.map((s) => lum(s.hex));
  assert.ok(lums[2] > 0.22, 'sanity: arctic bottom stop is bright');
  const scrim = lookReadabilityScrim({ bg: 'arctic' }, stops, lums, 'dark');
  assert.equal(scrim, 'linear-gradient(160deg,rgba(8,12,20,0.000),rgba(8,12,20,0.134) 55%,rgba(8,12,20,0.569))');
});

// ── 5. applyLookToDom wiring (structure — browser E2E covers behavior) ──
t('applier sets data-theme from effTone (canvas tone), not wantedTheme(base)', () => {
  assert.ok(/R\.dataset\.theme !== effTone\) R\.dataset\.theme = effTone/.test(js), 'data-theme must follow the effective tone');
  assert.ok(!js.includes('const wantedTheme'), 'the old wantedTheme gate is replaced');
});
t('applier publishes --lk-bgscrim + data-look-scrim', () => {
  assert.ok(js.includes('S.setProperty("--lk-bgscrim", scrim || "none")'));
  assert.ok(js.includes('R.dataset.lookScrim = scrim ? "on" : "off"'));
});
t('applier passes effTone into lookPaletteFor', () => {
  assert.ok(/lookPaletteFor\(\{ \.\.\.look, theme: themeKey \}, baseTheme, effTone\)/.test(js));
});
t('bg override patches surfaces off the canvas average', () => {
  assert.ok(/if \(stopLums\) \{[\s\S]*?const avgHex[\s\S]*?surface2: light \? mix\(avgHex, true, 0\.25\) : mix\(avgHex, true, 0\.10\)/.test(js));
});
t('scrim is DERIVED ONLY — never persisted into the look config', () => {
  assert.ok(!/'\bscrim\b'\s*:/.test(js.slice(js.indexOf('const LOOK_DEFAULTS'), js.indexOf('function lookHsl2rgb'))), 'LOOK_DEFAULTS must not carry a scrim key');
  const pc = slice('function parseLookConfig', 'const lookIsDefault');
  assert.ok(!/scrim/.test(pc), 'parseLookConfig must not read a scrim key');
});
t('canvas layer paints the scrim under the gradient (configure.css)', () => {
  const css = readFileSync(new URL('../public/configure.css', import.meta.url), 'utf8');
  assert.ok(/\.look-bg \{[^}]*background: var\(--lk-bgscrim, none\), var\(--lk-bgimg/.test(css), '.look-bg must layer scrim over gradient');
  assert.ok(css.includes('html[data-look-scrim="on"] body'));
  assert.ok(css.includes('html[data-look-scrim="on"][data-theme="light"] body'));
});

console.log(`\ntask364_look_ink_fixtures: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
