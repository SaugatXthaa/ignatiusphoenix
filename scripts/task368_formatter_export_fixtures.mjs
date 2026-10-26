// Task 368 fixtures — cross-addon formatter export compatibility.
//
// Proves, against the SHIPPED public/configure.js bytes:
//   1. exportTemplateFile (Saved-tab ⤓) emits the bare { name, description }
//      pair — normalised through /api/formatter-normalize (Task 369: the
//      fetch stub below calls the REAL server-side crossAddonTemplate, so
//      the captured bytes are the shipped rewrite truth) — and the REAL
//      validators of the consumers the owner tested (img_5284 AIOStreams /
//      img_5285-86 duck-tools quackstart) ACCEPT it.
//   2. The OLD pre-368 envelope (the owner's phoenix-format-mine.json) is
//      REJECTED by those same validators — the reported bug, replayed.
//   3. exportFormatterFile (Editor Export JSON) rides the same normaliser.
//   4. OUR import side (templatesFromFormatterJson + normalizeTemplateEntry,
//      extracted from the shipped file) accepts every foreign shape:
//      AIOStreams {name,description}, array, legacy {templates:[…]}, the
//      owner's real formatter.json, and our own new export (round-trip).
//   5. Task 369: PhoeniX-exclusive tokens are rewritten to reference-registry
//      tokens in the downloaded file ({stream.source} → {addon.name}).
//
// Validator sources (pinned this task):
//   • AIOStreams packages/frontend/src/components/menu/formatter/formatter-selection.tsx
//       handleImport(data): if (typeof data.name === 'string' &&
//       typeof data.description === 'string') success else 'Invalid formatter format'
//   • duck-tools.pages.dev quackstart.bundle.js (LIVE bytes, fetched 2026-10-26)
//       const def = JSON.parse(evt.target.result);
//       if (!def.name || !def.description) throw new Error("Missing name or description");

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const configureSrc = readFileSync(join(ROOT, 'public', 'configure.js'), 'utf8');
const uploadFormatterJson = join(ROOT, 'scripts', 'fixtures', 'task368', 'community-formatter.json');
const uploadPhoenixMine = join(ROOT, 'scripts', 'fixtures', 'task368', 'legacy-phoenix-envelope.json');

let pass = 0, fail = 0;
async function t(label, fn) {
  try { await fn(); pass++; console.log(`  ok  ${label}`); }
  catch (e) { fail++; console.log(`FAIL  ${label}\n      ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

// ── helper: brace-balanced extraction of a function from the shipped source ──
function extractFn(name) {
  const marker = `function ${name}(`;
  const start = configureSrc.indexOf(marker);
  assert(start >= 0, `shipped configure.js must define ${name}`);
  let depth = 0, i = configureSrc.indexOf('{', start);
  for (let j = i; j < configureSrc.length; j++) {
    if (configureSrc[j] === '{') depth++;
    else if (configureSrc[j] === '}') { depth--; if (!depth) { i = j; break; } }
  }
  return configureSrc.slice(start, i + 1);
}

// ── 1. replay the shipped exportTemplateFile with DOM stubs, capture bytes ──
// Task 369: the download path is async (downloadCrossAddonFormat → POST
// /api/formatter-normalize → Blob). The fetch stub mirrors the SERVER route
// exactly by invoking the REAL crossAddonTemplate (src/utils/formatter.cjs) —
// the route is a thin wrapper over that call — so the captured Blob is the
// shipped byte truth, rewrite included.
import { createRequire } from 'node:module';
const require2 = createRequire(import.meta.url);
const crossAddon = require2(join(ROOT, 'src', 'utils', 'formatter.cjs')).crossAddonTemplate;

function runShippedExportCaptureBlob(entry) {
  const exportSrc = extractFn('exportTemplateFile');
  // extractFn starts its slice at `function`, which would drop the `async `
  // prefix and leave the body's awaits outside an async context
  const dlSrc = 'async ' + extractFn('downloadCrossAddonFormat');
  const seen = { blob: null, anchor: null };
  const docStub = {
    createElement: () => (seen.anchor = { href: '', download: '', click() {}, remove() {} }),
    body: { appendChild() {} },
  };
  const urlStub = {
    createObjectURL: (b) => { seen.blob = b; return 'blob:stub'; },
    revokeObjectURL() {},
  };
  const msgs = [];
  const factory = new Function(
    'savedTemplates', 'setTemplateLibraryMsg', 'Blob', 'URL', 'document', 'fetch',
    `${exportSrc}\n${dlSrc}\n;return [exportTemplateFile, downloadCrossAddonFormat];`
  );
  const fetchStub = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => ({
        ok: true,
        name: crossAddon(body.name),
        description: crossAddon(body.description),
      }),
    };
  };
  const [exportTemplateFile] = factory([entry], (m) => msgs.push(m), Blob, urlStub, docStub, fetchStub);
  exportTemplateFile(entry.id);
  return {
    get done() { return seen.blob !== null; },
    settle: async () => { for (let i = 0; i < 8 && !seen.blob; i++) await new Promise((r) => setTimeout(r, 10)); },
    get blob() { return seen.blob; }, get anchor() { return seen.anchor; }, msgs,
  };
}

// ── 2. the REAL consumer validators, replayed verbatim ──
// AIOStreams handleImport — exact condition from formatter-selection.tsx (HEAD).
function aiostreamsAccepts(obj) {
  const data = obj;
  return typeof data.name === 'string' && typeof data.description === 'string';
}
// quackstart upload — exact lines from the LIVE bundle.
function quackstartAccepts(fileText) {
  try {
    const def = JSON.parse(fileText);
    if (!def.name || !def.description) throw new Error('Missing name or description');
    return true;
  } catch { return false; }
}

const ENTRY = {
  id: 't17914367054538ap1',
  label: 'Mine',
  name: "{stream.resolution::=2160p[\"🔥 4K UHD\"||\"\"]} • {addon.name}",
  description: "{stream.title::exists[\"🎬 {stream.title} \"||\"\"]}🛰️ Source {stream.source}",
  savedAt: '2026-10-08T05:48:13.059Z',
};

console.log('── saved-tab export emits the cross-addon pair ──');
let exported = null;
let exportedText = '';
await t('exportTemplateFile produces EXACTLY { name, description } — blob byte-truth (normalised)', async () => {
  const r = runShippedExportCaptureBlob(ENTRY);
  await r.settle();
  assert(r.blob instanceof Blob, 'createObjectURL must receive a Blob');
  exported = r;
  exportedText = await r.blob.text();
  const obj = JSON.parse(exportedText);
  assert(JSON.stringify(Object.keys(obj)) === JSON.stringify(['name', 'description']),
    `top-level keys must be exactly [name, description], got ${Object.keys(obj)}`);
  assert(obj.name === ENTRY.name,
    'reference-only name template must pass through byte-identical');
  assert(obj.description.includes('{addon.name}') && !obj.description.includes('{stream.source}'),
    `PhoeniX-exclusive {stream.source} must be rewritten to {addon.name}, got ${JSON.stringify(obj.description)}`);
});
await t('download name still carries the label + unique stamp (Task 213)', () => {
  assert(exported?.anchor, 'anchor captured');
  assert(/^phoenix-format-mine-\d{8}-\d{6}\.json$/.test(exported.anchor.download),
    `unexpected download name: ${exported.anchor.download}`);
});
await t('success toast still names the format', () => {
  assert(exported.msgs[0] === 'Exported "Mine" — ready to import into AIOStreams and friends.', `msgs=${JSON.stringify(exported.msgs)}`);
});

await t('AIOStreams validator ACCEPTS the new export', () => {
  const obj = JSON.parse(exportedText);
  assert(aiostreamsAccepts(obj), 'aiostreams handleImport would toast Invalid formatter format');
});
await t('quackstart validator ACCEPTS the new export', () => {
  assert(quackstartAccepts(exportedText), 'quackstart would throw Missing name or description');
});

console.log('── the OLD envelope is the bug, replayed on real validators ──');
const oldEnvelope = JSON.parse(readFileSync(uploadPhoenixMine, 'utf8'));
await t('owner file phoenix-format-mine.json has the wrapped shape', () => {
  assert(oldEnvelope.kind === 'formatter-templates' && Array.isArray(oldEnvelope.templates),
    'expected {app, kind: formatter-templates, templates:[…]}');
});
await t('AIOStreams validator REJECTS the old envelope (img_5284)', () => {
  assert(!aiostreamsAccepts(oldEnvelope), 'old envelope unexpectedly accepted');
});
await t('quackstart validator REJECTS the old envelope (img_5285)', () => {
  assert(!quackstartAccepts(JSON.stringify(oldEnvelope)), 'old envelope unexpectedly accepted');
});
await t('owner working formatter.json passes BOTH validators (baseline)', () => {
  const text = readFileSync(uploadFormatterJson, 'utf8');
  const obj = JSON.parse(text);
  assert(aiostreamsAccepts(obj), 'aiostreams must accept the working example');
  assert(quackstartAccepts(text), 'quackstart must accept the working example');
  assert(JSON.stringify(Object.keys(obj)) === JSON.stringify(['name', 'description']),
    'working example is the bare pair — our export must match its shape');
});

console.log('── editor export (Task 103) rides the Task 369 normaliser — regression guard ──');
await t('exportFormatterFile posts the editor pair to the normaliser', () => {
  const src = extractFn('exportFormatterFile');
  assert(src.includes('{ name: formatterName, description: formatterDescription }'),
    'editor export payload changed unexpectedly');
  assert(src.includes('downloadCrossAddonFormat'), 'editor export must ride the shared downloader');
  assert(!src.includes('kind:'), 'editor export must stay unwrapped');
});

console.log('── our import side: every foreign + own shape (bidirectional) ──');
// extract the two shipped import helpers and eval them
const tffSrc = extractFn('templatesFromFormatterJson');
const nteSrc = extractFn('normalizeTemplateEntry');
const sandbox = new Function(`${tffSrc}\n${nteSrc}\nreturn { templatesFromFormatterJson, normalizeTemplateEntry };`);
const { templatesFromFormatterJson, normalizeTemplateEntry } = sandbox();

await t('AIOStreams export {name, description} imports into the editor', () => {
  const res = templatesFromFormatterJson({ name: 'A', description: 'B' }, 'formatter');
  assert(!res.error && res.templates.length === 1 && res.templates[0].name === 'A', JSON.stringify(res));
});
await t('array shape [{name,description},…] imports', () => {
  const res = templatesFromFormatterJson([{ name: 'A', description: 'B' }, { name: 'C', description: 'D' }], 'x');
  assert(!res.error && res.templates.length === 2, JSON.stringify(res));
});
await t('legacy pre-368 saved-tab files still import (forever)', () => {
  const legacy = { app: 'PhoeniX', kind: 'formatter-templates', version: 1, exportedAt: 'z', templates: [{ label: 'Mine', name: 'N', description: 'D', savedAt: 's' }] };
  const res = templatesFromFormatterJson(legacy, 'fallback');
  assert(!res.error && res.templates.length === 1 && res.templates[0].label === 'Mine', JSON.stringify(res));
});
await t('owner real formatter.json imports into the editor', () => {
  const obj = JSON.parse(readFileSync(uploadFormatterJson, 'utf8'));
  const res = templatesFromFormatterJson(obj, 'formatter');
  assert(!res.error && res.templates.length === 1, JSON.stringify(res));
  assert(res.templates[0].description.includes('stream.title'), 'template body preserved');
});
await t('OUR new export file round-trips through our import', () => {
  const obj = JSON.parse(exportedText);
  const res = templatesFromFormatterJson(obj, 'phoenix-format-mine-20261008-0548');
  assert(!res.error && res.templates.length === 1 && res.templates[0].name === ENTRY.name, JSON.stringify(res));
  assert(res.templates[0].description === JSON.parse(exportedText).description,
    'round-trip must preserve the normalised description byte-for-byte');
});
await t('saved-tab normalizeTemplateEntry accepts the bare pair too', () => {
  const e = normalizeTemplateEntry({ name: 'A', description: 'B' }, 0);
  assert(e && e.name === 'A' && typeof e.id === 'string' && e.label === 'Imported 1', JSON.stringify(e));
});
await t('saved-tab import of the owner real formatter.json yields 1 entry', () => {
  const obj = JSON.parse(readFileSync(uploadFormatterJson, 'utf8'));
  const e = normalizeTemplateEntry(obj, 3);
  assert(e && e.name === obj.name && e.label === 'Imported 4', JSON.stringify(e?.label));
});
await t('junk / empty shapes still error cleanly', () => {
  assert(templatesFromFormatterJson({}, 'x').error, 'empty object must error');
  assert(templatesFromFormatterJson({ name: '', description: '' }, 'x').error, 'empty pair must error');
  assert(templatesFromFormatterJson('nope', 'x').error, 'string must error');
  assert(normalizeTemplateEntry({ name: '', description: '' }, 0) === null, 'empty pair must drop');
});

console.log('── shipped-byte guards ──');
await t('no producer of the old envelope remains in configure.js', () => {
  assert(!configureSrc.includes('kind: "formatter-templates"'),
    'the PhoeniX envelope producer must be gone from the shipped file');
});
await t('new export docs the two validator conditions', () => {
  assert(configureSrc.includes("Invalid formatter format") && configureSrc.includes("Missing name or description"),
    'Task 368 comment must pin both consumer errors');
});
await t('configure.js parses (node --check equivalence)', async () => {
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, ['--check', join(ROOT, 'public', 'configure.js')]);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
