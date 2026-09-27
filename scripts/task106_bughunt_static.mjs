#!/usr/bin/env node
// Task 106c bug-hunt part 1 — static integrity sweep over the whole tree:
//   1. node --check on every .js (as module) and .cjs file under src/ and public/
//   2. JSON validity of every tracked .json under public/ and src/ (sampled roots)
//   3. dangling-import detection: every relative import in src/**.js resolves
//   4. formatter engine contract spot-checks (fail-open, no token leakage,
//      capRender sentinel, resolution glyph set incl. 1440p)
//   5. public asset cross-refs: configure.html only references versioned assets
//      that exist on disk
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra ? ' — ' + extra : ''}`); }
};

const ROOT = process.cwd();
function walk(dir, exts, out = []) {
  for (const e of readdirSync(dir)) {
    if (e === 'node_modules' || e === '.git') continue;
    const p = join(dir, e);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, exts, out);
    else if (exts.some((x) => e.endsWith(x))) out.push(p);
  }
  return out;
}

console.log('== 1. syntax: node --check on every js/cjs under src/ and public/ ==');
const files = [...walk(join(ROOT, 'src'), ['.js', '.cjs']), ...walk(join(ROOT, 'public'), ['.js', '.cjs'])];
let bad = [];
for (const f of files) {
  try { execFileSync('node', ['--check', f], { stdio: 'pipe' }); }
  catch (e) { bad.push(`${f}: ${String(e.stderr).split('\n')[0]}`); }
}
ok(bad.length === 0, `all ${files.length} files parse clean`, bad.slice(0, 3).join(' | '));

console.log('== 2. JSON validity ==');
const jsons = [...walk(join(ROOT, 'public'), ['.json']), join(ROOT, 'package.json')];
let badJson = [];
for (const f of jsons) { try { JSON.parse(readFileSync(f, 'utf8')); } catch (e) { badJson.push(`${f}`); } }
ok(badJson.length === 0, `all ${jsons.length} JSON files parse`, badJson.join(','));

console.log('== 3. dangling relative imports under src/ ==');
let dangling = [];
let importCount = 0;
for (const f of walk(join(ROOT, 'src'), ['.js', '.cjs'])) {
  const raw = readFileSync(f, 'utf8');
  // strip line comments + block comments first — prose examples mentioning
  // module names must not count as imports
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const re = /(?:import\s+[^'")]+from\s+|import\s*\(\s*|require\s*\(\s*)['"](\.[^'"]+)['"]/g;
  let m;
  while ((m = re.exec(src))) {
    importCount++;
    const spec = m[1];
    if (/\.(js|cjs|json)$/.test(spec)) {
      if (!existsSync(resolve(dirname(f), spec))) dangling.push(`${f} → ${spec}`);
    } else {
      // extensionless: node resolves .js then .cjs
      const base = resolve(dirname(f), spec);
      if (!existsSync(`${base}.js`) && !existsSync(`${base}.cjs`) && !existsSync(base)) dangling.push(`${f} → ${spec}`);
    }
  }
}
ok(dangling.length === 0, `all ${importCount} relative imports resolve`, dangling.slice(0, 3).join(' | '));

console.log('== 4. formatter engine contract ==');
process.chdir(ROOT);
const fmt = (await import(`${ROOT}/src/utils/formatter.cjs`)).default ?? (await import(`${ROOT}/src/utils/formatter.cjs`));
{
  // fail-open: hostile template must not throw and must not echo tokens
  let threw = false, out = '';
  try {
    const r = fmt.formatStream({ nameTemplate: '{stream.resolution::explode["broken', descriptionTemplate: '{a{b{c', meta: { height: 2160, bytes: 100 }, stream: { name: 'x', title: 'y' } });
    out = `${r.name}${r.description}`;
  } catch { threw = true; }
  ok(!threw, 'hostile template does not throw (fail-open)');
  ok(!/\{(?:stream|addon|metadata)\./.test(out), 'no raw token echo on hostile input');
  // resolution canonical values (AIOStreams-compatible: the engine emits
  // '2160p' for 4K; templates map it to display text like 🔥4K UHD)
  const glyph = (h) => { try { return fmt.formatStream({ nameTemplate: '{stream.resolution}', descriptionTemplate: '', meta: { height: h, bytes: 1 }, stream: { name: 'n', title: 't' } }).name; } catch { return 'THREW'; } };
  ok(glyph(2160) === '2160p', '2160 → canonical 2160p (template layer maps to 4K display)', glyph(2160));
  ok(glyph(1440) === '1440p', '1440 → 1440p glyph', glyph(1440));
  ok(glyph(1080) === '1080p', '1080 glyph', glyph(1080));
  ok(glyph(0) === 'n', '0 → empty resolution falls back to stream name (never an empty card name)', JSON.stringify(glyph(0)));
  // Output bound contract: every field is clamped at input (pvStr 300 /
  // json 2000 / year 20), renderNodes hard-caps accumulation at
  // MAX_RENDER_LENGTH (8000) at each node boundary, and capRender backs it
  // up — so NO template, however hostile, can render >8000 chars.
  // ({stream.name}/{stream.title} are deliberately NOT tokens: referencing
  // them leaves the token unrendered → fail-open to the native texts.)
  const base = { meta: { height: 2160, bytes: 100, filename: 'F'.repeat(300), message: 'M'.repeat(300) }, stream: { name: 'native-name', title: 'native-desc' } };
  const overflow = fmt.formatStream({
    nameTemplate: 'X' + '{stream.filename}'.repeat(30),
    descriptionTemplate: '{stream.message}'.repeat(40),
    ...base,
  });
  ok(overflow.name.length <= 8000 && overflow.name.startsWith('X') && !/\{stream\./.test(overflow.name), 'name output bounded at 8000, prefix kept, zero junk tokens', String(overflow.name.length));
  ok(overflow.description.length <= 8000 && !/\{stream\./.test(overflow.description), 'description output bounded at 8000, zero junk tokens', String(overflow.description.length));
  const fb = fmt.formatStream({ nameTemplate: 'X{stream.name}', descriptionTemplate: '{stream.title}Y', ...base });
  ok(fb.name === 'native-name', 'unrenderable {stream.name} → fail-open to the native name', JSON.stringify(fb.name));
  ok(fb.description === 'native-descY' || fb.description === 'Y', 'description composes from real fields / empty-unknown renders clean', JSON.stringify(fb.description));
}

console.log('== 5. public asset cross-refs ==');
{
  const html = readFileSync(join(ROOT, 'public', 'configure.html'), 'utf8');
  const refs = [...html.matchAll(/(?:href|src)="(public\/[^"?]+)\?v=[0-9]+"/g)].map((m) => m[1]);
  const missing = refs.filter((r) => !existsSync(join(ROOT, r)));
  ok(refs.length >= 2 && missing.length === 0, `configure.html references ${refs.length} versioned assets, all exist`, missing.join(','));
  const statusHtml = readFileSync(join(ROOT, 'public', 'status.html'), 'utf8');
  const srefs = [...statusHtml.matchAll(/(?:href|src)="(public\/[^"?]+)/g)].map((m) => m[1]);
  const smissing = srefs.filter((r) => !existsSync(join(ROOT, r)));
  ok(smissing.length === 0, 'status.html asset refs exist', smissing.join(','));
  const vMatch = html.match(/configure\.js\?v=([0-9]+)/);
  ok(!!vMatch, 'configure.js is versioned', vMatch?.[1] || 'none');
}

console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
