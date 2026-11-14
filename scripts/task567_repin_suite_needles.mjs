// Task 567: mechanical era re-pin for the chip suites still riding the v=51/546 needles.
// The pins exist to catch ACCIDENTAL byte drift; the Task-567 bump (data-v 52, ?v=52,
// CHIP_V 52, iframe busters 547, configure.js 301) is INTENTIONAL, so the needles move
// with it, and the hard-coded manifest version pins become durable (VERSION-constant
// equality) so the next bump can never stale them again.
import fs from 'node:fs';

const FILES = [
  'scripts/task537_bughunt_e2e.mjs',
  'scripts/task538_badger_laws_e2e.mjs',
  'scripts/task539_smooth_switch_e2e.mjs',
  'scripts/task540_switch_anim_row_e2e.mjs',
  'scripts/task556_badge_ui_laws_e2e.mjs',
  'scripts/task557_badge_speed_laws_e2e.mjs',
];
const DURABLE = `manifest.version === (readFileSync(new URL('../src/index.js', import.meta.url), 'utf8').match(/const VERSION = '([^']+)'/) || [])[1]`;

for (const f of FILES) {
  let s = fs.readFileSync(f, 'utf8');
  const before = s;
  s = s.replaceAll('data-v="51"', 'data-v="52"');
  s = s.replaceAll('\\?v=51', '\\?v=52');
  s = s.replaceAll('?v=51', '?v=52');
  s = s.replaceAll('CHIP_V = "51"', 'CHIP_V = "52"');
  s = s.replaceAll('\\?v=546', '\\?v=547');
  s = s.replaceAll('?v=546', '?v=547');
  s = s.replaceAll('?v=293', '?v=301');
  s = s.replaceAll('?v=300', '?v=301');
  s = s.replaceAll(`manifest.version === '1.9.359'`, DURABLE);
  s = s.replaceAll(`manifest 1.9.359`, 'manifest.version matches the VERSION constant in src/index.js');
  // import fixups for the durable manifest check
  if (s.includes(DURABLE) && !/import \{[^}]*readFileSync/.test(s)) {
    if (/import \{ mkdirSync \} from 'node:fs';/.test(s)) s = s.replace(`import { mkdirSync } from 'node:fs';`, `import { mkdirSync, readFileSync } from 'node:fs';`);
    else if (/import \{ createHash \} from 'node:crypto';/.test(s)) s = s.replace(`import { createHash } from 'node:crypto';`, `import { createHash } from 'node:crypto';\nimport { readFileSync } from 'node:fs';`);
    else if (/^import \{ chromium \} from 'playwright';$/m.test(s)) s = s.replace(`import { chromium } from 'playwright';`, `import { readFileSync } from 'node:fs';\nimport { chromium } from 'playwright';`);
    else { console.error(f, ': needs a readFileSync import — manual fix required'); process.exit(1); }
  }
  if (s !== before) { fs.writeFileSync(f, s); console.log('re-pinned', f); }
  else console.log('no changes', f);
}
