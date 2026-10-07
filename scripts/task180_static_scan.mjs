// Task 180 bug hunt: static scan for identifiers USED but never imported/defined
// (the UqLoad NotFoundError ReferenceError class) + other quick static defects.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = '/home/z/my-project/phoenix-analysis/src';
const files = [];
(function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(js|cjs|mjs)$/.test(f)) files.push(p);
  }
})(SRC);

// known error exports
const errorMod = readFileSync(join(SRC, 'error/index.js'), 'utf8');
const errorExports = [...errorMod.matchAll(/export\s+(?:class|const|function)\s+([A-Za-z_$][\w$]*)/g)].map(m => m[1]);
console.log('error exports:', errorExports.join(', '));

let issues = 0;
for (const file of files) {
  const src = readFileSync(file, 'utf8');
  // collect imported identifiers
  const imported = new Set();
  for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from/g)) {
    for (const name of m[1].split(',')) {
      const n = name.trim().split(/\s+as\s+/).pop().trim();
      if (n) imported.add(n);
    }
  }
  for (const m of src.matchAll(/import\s+(\*\s+as\s+)?([A-Za-z_$][\w$]*)\s+from/g)) imported.add(m[2]);

  // collect locally declared identifiers (rough)
  const local = new Set();
  for (const m of src.matchAll(/(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g)) local.add(m[1]);
  for (const m of src.matchAll(/export\s+(?:default\s+)?(?:class|const|function)\s+([A-Za-z_$][\w$]*)/g)) local.add(m[1]);
  // function params are too deep; skip. But catch `new X(` where X is neither imported, local, nor a known global
  const globals = new Set(['URL', 'Error', 'TypeError', 'RangeError', 'SyntaxError', 'RegExp', 'Date', 'Map', 'Set', 'Promise', 'Array', 'Object', 'String', 'Number', 'Boolean', 'JSON', 'Math', 'Buffer', 'AbortController', 'TextEncoder', 'TextDecoder', 'URLSearchParams', 'Intl', 'Symbol', 'WeakMap', 'console', 'process', 'globalThis', 'fetch', 'Headers', 'Request', 'Response', 'FormData', 'AbortSignal', 'URLPattern']);

  for (const m of src.matchAll(/\bnew\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
    const id = m[1];
    if (imported.has(id) || local.has(id) || globals.has(id)) continue;
    if (errorExports.includes(id)) {
      console.log(`MISSING-IMPORT: ${file}: new ${id}(...) not imported (error export exists)`);
      issues++;
    } else {
      console.log(`SUSPECT: ${file}: new ${id}(...) unknown origin`);
      issues++;
    }
  }

  // bare throws of error classes referenced as `throw new X` handled above; also check `X.name === 'Y'`-style comparisons? skip.
  // Check: throw of identifiers not defined (rare) — e.g. `throw notDefinedError`
  for (const m of src.matchAll(/throw\s+([A-Za-z_$][\w$]*)\s*[;,)]/g)) {
    const id = m[1];
    if (imported.has(id) || local.has(id) || globals.has(id)) continue;
    console.log(`SUSPECT-THROW: ${file}: throw ${id} unknown origin`);
    issues++;
  }
}
console.log(`\nscan done: ${files.length} files, ${issues} issue(s)`);
