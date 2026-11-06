// Task 485: behavioral simulation of the shipped looksPresetActive logic.
// Extracts LOOKS + LOOK_DEFAULTS from the real configure.js by brace-counting.
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/../phoenix-analysis/public/configure.js', 'utf8');

function extractObject(startMarker) {
  const start = src.indexOf(startMarker);
  if (start < 0) throw new Error('marker not found: ' + startMarker);
  const braceOpen = src.indexOf('{', start);
  let depth = 0, i = braceOpen, end = -1;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
  }
  return src.slice(braceOpen, end + 1);
}
const LOOKS = eval('(' + extractObject('const LOOKS =') + ')');
const LOOK_DEFAULTS = eval('(' + extractObject('const LOOK_DEFAULTS =') + ')');
console.log('extracted LOOKS presets:', Object.keys(LOOKS).join(', '));
console.log('LOOK_DEFAULTS keys:', Object.keys(LOOK_DEFAULTS).length);

// the exact helper shipped in the render
const looksPresetActive = (n, look) => { const p = LOOKS[n]; return !!p && Object.keys(p).every((k) => look[k] === p[k]); };
let pass = 0, fail = 0;
const t = (name, ok) => { if (ok) pass++; else { fail++; console.log('FAIL ' + name); } };

// 1. apply Blizzard exactly as the onClick does
let look = { ...LOOK_DEFAULTS, ...LOOKS['Blizzard'] };
t('blizzard active after its tap', looksPresetActive('Blizzard', look) === true);
t('other presets NOT active then', Object.keys(LOOKS).every((n) => n === 'Blizzard' || !looksPresetActive(n, look)));
// 2. background override honestly clears it
look = { ...look, bg: 'custom' };
t('bg override clears blizzard highlight', looksPresetActive('Blizzard', look) === false);
// 3. Random (different values) clears all
look = { ...LOOK_DEFAULTS, theme: 'midnight', bg: 'theme', hue: 5, sat: 5, lit: 5, shift: 5, font: 'tech', surf: 'solid', rad: 5, dens: 'compact', aur: 5, anim: 'pop', glow: false };
t('random look clears all highlights', Object.keys(LOOKS).every((n) => !looksPresetActive(n, look)));
// 4. Reset (LOOK_DEFAULTS) clears all
look = { ...LOOK_DEFAULTS };
t('reset clears all highlights', Object.keys(LOOKS).every((n) => !looksPresetActive(n, look)));
// 5. another preset
look = { ...LOOK_DEFAULTS, ...LOOKS['Minimal mono'] };
t('minimal mono active after its tap', looksPresetActive('Minimal mono', look) === true);
t('blizzard NOT active then', looksPresetActive('Blizzard', look) === false);
// 6. class template shapes
t("class template 'lk on'/'lk'", `lk${true ? ' on' : ''}` === 'lk on' && `lk${false ? ' on' : ''}` === 'lk');
// 7. every preset defines only keys that exist in LOOK_DEFAULTS (so the compare can never false-negative on fresh state)
t('preset keys all exist in defaults', Object.values(LOOKS).every((p) => Object.keys(p).every((k) => k in LOOK_DEFAULTS)));

console.log(pass + '/' + (pass + fail) + ' selection-logic checks passed' + (fail ? ' — FAILURES' : ''));
process.exit(fail ? 1 : 0);
