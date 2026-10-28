#!/usr/bin/env node
// Task 387 sweep: which scripts FUNCTIONALLY require the deleted old engine
// (src/utils/formatter.cjs) — i.e. crash on load — vs only mention it in
// comments. Only the crashers are true leftovers.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);

const dir = '/home/z/my-project/phoenix-analysis/scripts';
const files = fs.readdirSync(dir).filter((f) => /\.(mjs|cjs|js)$/.test(f));
const dead = [], alive = [], errors = [];
for (const f of files) {
  const p = path.join(dir, f);
  const src = fs.readFileSync(p, 'utf8');
  if (!/formatter\.cjs/.test(src)) continue;
  // functional require = a require/import statement mentioning formatter.cjs
  const functional = /(?:require\(|from\s+|import\s+)\s*\(?\s*['"`][^'"`]*formatter\.cjs['"]/.test(src) || /require2\(.*formatter\.cjs/.test(src);
  if (!functional) { alive.push({ f, why: 'comment-only' }); continue; }
  // probe: does it resolve?
  try {
    const mod = src.match(/['"`]([^'"`]*formatter\.cjs)['"]/)?.[1];
    if (mod) {
      const resolved = path.resolve(path.dirname(p), mod);
      if (!fs.existsSync(resolved)) { dead.push({ f, mod }); continue; }
    }
    alive.push({ f, why: 'resolves' });
  } catch (e) { errors.push({ f, e: String(e).slice(0, 80) }); }
}
console.log('DEAD (require the deleted formatter.cjs):');
dead.forEach((d) => console.log('  ✗', d.f, '→', d.mod));
console.log('ALIVE (comment-only mentions):');
alive.forEach((a) => console.log('  ✓', a.f, `(${a.why})`));
if (errors.length) console.log('ERRORS:', JSON.stringify(errors));
