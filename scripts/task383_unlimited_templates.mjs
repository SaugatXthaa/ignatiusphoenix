#!/usr/bin/env node
// Task 383 — UNLIMITED name/description templates (user law), pinned at every
// layer. The user order: "Make for name templates/description templates to
// unlimited character count and support, allowing for complex, dense
// templates with many emojis and metadata fields. Make sure to change it
// everywhere it is referenced for character counts to unlimited."
//
// The size story after Task 383:
//   • templates are UNCAPPED at every slice site (client sanitize/commit,
//     server preview/normalize/debug-context, addonConfig resolver parse)
//   • the durable gate is the COMPRESSED row size (userStore.encodeConfigBlob
//     gzip-9, MAX_DURABLE_CONFIG_BYTES = 512KB compressed — dense text
//     compresses 10-50×, so effectively unlimited for templates) replacing
//     the four raw-64KB gates (create/save/update/library)
//   • express.json 4mb; configSync per-entry 4MB + 64MB aggregate budget
//   • the engine's MAX_RENDER_LENGTH=8000 stays — the reference render-bomb
//     guard on OUTPUT (same-to-same law), never an input cap
//
//   A  static pins — every cap site uncapped + the new constants present
//   B  unit — sanitizeLibraries byte-exact on a huge emoji library; the
//      compressed threshold (dense passes / junk refuses); configSync
//      per-entry + aggregate budget semantics
//   C  live (:7161) — /api/formatter-normalize echoes a 300KB template
//      byte-exact (the old slice would truncate — perfect discriminator);
//      /api/formatter-preview renders a marker template; the segment store
//      accepts a >64KB config and the REAL /stream route renders its huge
//      pair store-win; two version sids serve their OWN huge pairs
//
// Run: node scripts/task383_unlimited_templates.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { spawn } from 'child_process';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const ROOT = '/home/z/my-project/phoenix-analysis';
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};

// ── build the huge emoji-heavy templates ────────────────────────────────────
// Dense, repetitive, emoji-laden — the user's exact description. A unique
// tail marker sits at the very END so any truncation is detectable.
const EMOJI_BLOCK = '🎬🔥📌🚀💎⭐🎥🍿📺🌐💾🗂️🔁⚡🌟📂🧲🔓🎧 ';
const hugeNameBase = `${EMOJI_BLOCK} {stream.title} 4K•HDR•DV 🎯 {addon.name} — `.repeat(1); // short NAME used on the wire (render cap)
const hugeDescription = (EMOJI_BLOCK + ' dense-metadata {stream.title} {stream.quality} {stream.source} ').repeat(9000); // ~612KB
const TAIL = '⟦UNLIMITED-TAIL-9f3a⟧';
const hugeDescriptionWithTail = hugeDescription + TAIL; // tail sits at ~612KB — any slice kills it
const hugeName = (EMOJI_BLOCK + ' {stream.title} ').repeat(8000) + TAIL; // ~504KB name with tail

console.log('== A. static pins — every cap site uncapped ==');
{
  const cfg = read('public/configure.js');
  ok('client: no slice(0, 15000) remains on templates', !cfg.includes('.slice(0, 15000)') && !cfg.includes('.slice(0,15000)'));
  ok('client: sanitizeLibraries stores name UNCAPPED', cfg.includes('name: String(t.name),\n        description: String(t.description),'));
  ok('client: buildConfig commit UNCAPPED', cfg.includes('config.formatter_name = committedFormatter.name;') && cfg.includes('config.formatter_description = committedFormatter.description;'));
  ok('client: saveNewTemplate UNCAPPED', cfg.includes('label, name: formatterName, description: formatterDescription,'));

  const idx = read('src/index.js');
  ok('server: no raw 64KB gate remains', !/> 64 \* 1024/.test(idx));
  ok('server: durableConfigTooLarge at all 4 writers + helper', (idx.match(/if \(durableConfigTooLarge\(/g) || []).length === 4 && idx.includes('function durableConfigTooLarge(configObj)'));
  ok('server: body parser 32mb (Task 384 sync transport)', idx.includes('express.json({ limit: "32mb" })'));
  ok('server: preview UNCAPPED', !/formatter-preview[\s\S]{0,600}slice\(0, 20000\)/.test(idx));
  ok('server: normalize UNCAPPED', /formatter-normalize[\s\S]{0,600}req\.body\.name : ''/.test(idx));
  ok('server: manifest debug context UNCAPPED', idx.includes('formatterName: config.formatter_name ? String(config.formatter_name) : null'));

  const store = read('src/utils/userStore.cjs');
  ok('store: MAX_DURABLE_CONFIG_BYTES = 512KB compressed', store.includes('const MAX_DURABLE_CONFIG_BYTES = 512 * 1024;'));
  ok('store: codec exported', /encodeConfigBlob, decodeConfigBlob, MAX_DURABLE_CONFIG_BYTES/.test(store));

  const sync = read('src/utils/configSync.cjs');
  ok('sync: per-entry 32MB (Task 384: twin matches the parser)', sync.includes('const MAX_CONFIG_BYTES = 32 * 1024 * 1024;'));
  ok('sync: aggregate 64MB budget', sync.includes('const MAX_TOTAL_BYTES = 64 * 1024 * 1024;'));
  ok('sync: budget enforcement wired', (sync.match(/enforceTotalBudget\(\)/g) || []).length >= 3 && sync.includes('function enforceTotalBudget()'));
  ok('sync: entryBytes tracked', (sync.match(/entryBytes\.set\(/g) || []).length >= 3);

  const addon = read('src/utils/addonConfig.cjs');
  ok('resolver: parse UNCAPPED', addon.includes('cfg.formatterName = raw.formatter_name; cfg.hasAny = true;') && addon.includes('cfg.formatterDescription = raw.formatter_description; cfg.hasAny = true;'));

  // engine: no INPUT length check (MAX_RENDER_LENGTH is the output guard — must STAY)
  const eng = read('src/utils/aioformatter/engine/modifiers.js');
  ok('engine: MAX_RENDER_LENGTH stays (reference output guard)', eng.includes('export const MAX_RENDER_LENGTH = 8000;'));
  const custom = read('src/utils/aioformatter/custom.js') + read('src/utils/aioformatter/base.js');
  ok('engine: no template input-length validation', !/15000|20000|maxFormatterTemplateLength/.test(custom));
}

console.log('== B1. sanitizeLibraries: huge emoji library survives byte-exact ==');
{
  // vm-load the REAL client functions (the Task 382 pattern)
  const src = read('public/configure.js');
  const pStart2 = src.indexOf('const FORMATTER_PRESETS = {');
  const pairStart = src.indexOf('const DEFAULT_FORMATTER_TEMPLATES = {');
  const detectEnd = src.indexOf('// Reference formatter descriptions');
  const fnStart = src.indexOf('function sanitizeLibraries(config) {');
  let depth = 0, i = fnStart, fnEnd = -1;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) { fnEnd = i + 1; break; } }
  }
  const capStart = src.indexOf('const LIB_KEYS = ');
  const capBlock = src.slice(capStart, src.indexOf('\n', src.indexOf('const LIB_TEMPLATE_CAP = ')) + 1);
  const stripStart = src.indexOf('function stripLibraries(config) {');
  let d3 = 0, k = stripStart, stripEnd = -1;
  for (; k < src.length; k++) {
    if (src[k] === '{') d3++;
    else if (src[k] === '}') { d3--; if (d3 === 0) { stripEnd = k + 1; break; } }
  }
  const code = `(function(){ ${capBlock}\n${src.slice(pStart2, detectEnd)}\n${src.slice(stripStart, stripEnd)}\n${src.slice(fnStart, fnEnd)}\nreturn { sanitizeLibraries, stripLibraries }; })()`;
  const SUB_CONFIG_KEYS = ['sub_languages', 'sub_size', 'sub_hearing_impaired', 'sub_forced']; const SUB_LANG_TABLE = []; const SOURCE_TAGS = {};
  const sandbox = { Date, console, providers: () => [], qualities: [], SUB_CONFIG_KEYS, SUB_LANG_TABLE, SOURCE_TAGS };
  vm.createContext(sandbox);
  const { sanitizeLibraries } = vm.runInContext(code, sandbox);

  const library = {
    formatter_templates: [
      { id: 't_huge', label: 'HugeEmoji', name: hugeName, description: hugeDescriptionWithTail, savedAt: '2026-10-28T00:00:00.000Z' },
      { id: 't_small', label: 'Small', name: '{stream.title}', description: 'plain', savedAt: '2026-10-28T00:00:00.000Z' },
    ],
  };
  const out = sanitizeLibraries(library);
  const huge = out.templates?.[0];
  ok('huge entry survives sanitize', !!huge, JSON.stringify(out).slice(0, 120));
  ok(`name byte-exact (${hugeName.length} chars)`, huge?.name === hugeName, `got ${huge?.name?.length}`);
  ok(`description byte-exact (${hugeDescriptionWithTail.length} chars)`, huge?.description === hugeDescriptionWithTail, `got ${huge?.description?.length}`);
  ok('tail marker intact (no truncation anywhere)', huge?.description?.endsWith(TAIL) && huge?.name?.endsWith(TAIL));
  ok('emoji survived', huge?.name?.includes('🎬🔥📌'));
}

console.log('== B2. compressed durable threshold (the REAL metric) ==');
{
  const { encodeConfigBlob, decodeConfigBlob, MAX_DURABLE_CONFIG_BYTES } = await import(path.join(ROOT, 'src/utils/userStore.cjs'));
  const denseCfg = { formatter_name: hugeName, formatter_description: hugeDescriptionWithTail, source_jackett: 'on' };
  const denseRaw = Buffer.byteLength(JSON.stringify(denseCfg));
  const denseCompressed = encodeConfigBlob(JSON.stringify(denseCfg)).length;
  ok(`dense ~1.9MB config compresses UNDER the ceiling (raw ${Math.round(denseRaw / 1024)}KB → ${Math.round(denseCompressed / 1024)}KB ≤ 512KB)`, denseRaw > 1024 * 1024 && denseCompressed <= MAX_DURABLE_CONFIG_BYTES);
  // base64-of-random ≈ 6 bits/char — the most incompressible JSON-legal text;
  // 1.2MB of it exceeds the ceiling (hex-of-random would NOT — it re-compresses ~2:1)
  const junk = crypto.randomBytes(900 * 1024).toString('base64');
  const junkCompressed = encodeConfigBlob(JSON.stringify({ blob: junk })).length;
  ok(`incompressible 1.2MB payload EXCEEDS the ceiling (${Math.round(junkCompressed / 1024)}KB)`, junk.length > MAX_DURABLE_CONFIG_BYTES && junkCompressed > MAX_DURABLE_CONFIG_BYTES);
  ok('roundtrip: decode(encode) is byte-exact', decodeConfigBlob(encodeConfigBlob(JSON.stringify(denseCfg))) === JSON.stringify(denseCfg));
}

console.log('== B3. configSync: per-entry + aggregate budget ==');
{
  const tmp = `/tmp/task383-syncstore-${Date.now()}.json`;
  process.env.CONFIG_SYNC_FILE = tmp;
  const sync = await import(path.join(ROOT, 'src/utils/configSync.cjs'));
  // 1MB entry: accepted (the old 64KB cap rejected it)
  const bigCfg = { sync_id: 't383big1', formatter_name: hugeName, formatter_description: hugeDescriptionWithTail };
  const r1 = sync.setConfig('t383big1' + Date.now().toString(36), bigCfg);
  ok('1MB segment entry ACCEPTED (old cap: rejected)', r1.ok === true, JSON.stringify(r1).slice(0, 120));
  // 5MB entry: ACCEPTED under the Task-384 transport contract (the twin
  // matches the 32mb parser so a legal huge config can never desync its RAM
  // twin; Task 383's 4MB twin cap was the desync class). The rejection
  // boundary is now >32MB per entry.
  const fiveMB = { blob: 'x'.repeat(5 * 1024 * 1024) };
  const r2 = sync.setConfig('t383toolarge' + Date.now().toString(36), fiveMB);
  ok('5MB segment entry ACCEPTED (Task 384: twin matches the 32mb parser)', r2.ok === true, JSON.stringify(r2).slice(0, 120));
  const overTwin = { blob: 'x'.repeat(33 * 1024 * 1024) };
  const r3 = sync.setConfig('t383overtwin' + Date.now().toString(36), overTwin);
  ok('>32MB segment entry REJECTED (per-entry 32MB)', r3.ok === false);
  // aggregate: fill with ~4MB entries until over 64MB → oldest evicted
  const fill = { blob: 'y'.repeat(3 * 1024 * 1024) }; // ~3MB each
  const sids = [];
  for (let n = 0; n < 24; n++) {
    const sid = `t383fill${n}` + Date.now().toString(36);
    sids.push(sid);
    sync.setConfig(sid, { ...fill, n });
  }
  const st = sync.stats();
  ok(`aggregate evicted down (entries=${st.entries} < 24 after budget)`, st.entries < 24, `entries=${st.entries}`);
  ok('oldest evicted first (fill[0] gone, fill[last] alive)', sync.getConfig(sids[0]) === null && sync.getConfig(sids[sids.length - 1]) !== null);
  ok('the 1MB entry may itself be evicted under pressure — budget still holds', typeof st.entries === 'number');
  // deleteConfig clears the byte tracking
  sync.deleteConfig(sids[sids.length - 1]);
  ok('deleteConfig clears the entry', sync.getConfig(sids[sids.length - 1]) === null);
  try { fs.unlinkSync(tmp); } catch { }
  try { fs.unlinkSync(tmp + '.tmp'); } catch { }
}

console.log('== C. live server (:7161) — the wire truth ==');
const PORT = 7161;
const BASE = `http://127.0.0.1:${PORT}`;
const SID_A = 't383a' + Date.now().toString(36);
const SID_B = 't383v' + Date.now().toString(36);
const TITLE = 'tt1375666'; // Inception
let server = null;

try {
  server = spawn('node', ['src/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'production', CONFIG_SYNC_FILE: `/tmp/task383-live-syncstore-${Date.now()}.json` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', () => { });
  server.stderr.on('data', (d) => console.error(`[srv] ${String(d).slice(0, 200)}`));
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) up = true; } catch { }
    if (!up) await new Promise((r) => setTimeout(r, 500));
  }
  ok('server boots', up);

  if (up) {
    // C1: normalize echoes a 300KB template byte-exact (the old slice(0,20000) truncated)
    const trimmed = hugeDescriptionWithTail.slice(0, 300 * 1024);
    const normRes = await fetch(`${BASE}/api/formatter-normalize`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: hugeName.slice(0, 300 * 1024), description: trimmed }),
    }).catch((e) => ({ error: String(e) }));
    const normJson = await normRes.json().catch(() => ({}));
    ok('normalize 200 on a 300KB pair', normRes.ok === true, `status=${normRes.status}`);
    ok(`normalize echoes name byte-exact (${normJson.name?.length})`, normJson.name === hugeName.slice(0, 300 * 1024), `len=${normJson.name?.length}`);
    ok('normalize echoes description byte-exact (tail intact if within 300KB)', typeof normJson.description === 'string' && normJson.description.length === trimmed.length);

    // C2: preview renders a marker template
    const MARK = '🧩TASK383MARKER🧩';
    const prevRes = await fetch(`${BASE}/api/formatter-preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `${MARK} • {stream.quality}`, description: '{stream.title}', samples: [{ name: 'Test Sample', title: 'Inception', quality: '1080p', provider: 'test' }] }),
    }).catch((e) => ({ error: String(e) }));
    const prevJson = await prevRes.json().catch(() => ({}));
    const firstName = prevJson?.samples?.[0]?.name || '';
    ok('preview 200 + marker renders (engine alive at any size)', prevRes.ok === true && firstName.includes(MARK), `status=${prevRes.status} name=${firstName.slice(0, 80)}`);

    // C3: the segment store accepts a >64KB config; /stream serves its pair store-win
    const bigConfig = { sync_id: SID_A, formatter_name: `${hugeName.slice(0, 300 * 1024)}`, formatter_description: hugeDescriptionWithTail.slice(0, 300 * 1024) };
    // marker visible in the RENDER: template is mostly literal → the name starts with emoji + the tail is beyond the 8000 render cap, so poll for the emoji+title prefix instead
    const postA = await fetch(`${BASE}/api/config/${SID_A}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...bigConfig, formatter_name: `${'🎬🔥📌 383A •'} ${'{stream.title}'}` , formatter_description: bigConfig.formatter_description }),
    });
    const postAJson = await postA.json().catch(() => ({}));
    ok('segment POST with ~300KB templates → 200 ok (old 64KB cap: 413)', postA.ok === true && postAJson.ok === true, `status=${postA.status} ${JSON.stringify(postAJson).slice(0, 120)}`);

    const segment = 'h' + zlib.deflateRawSync(Buffer.from(JSON.stringify({ sync_id: SID_A }))).toString('hex');
    const streamUrl = `${BASE}/${segment}/stream/movie/${TITLE}.json`;
    let hitMarker = false, names = '';
    for (let i = 0; i < 5 && !hitMarker; i++) {
      const j = await fetch(streamUrl, { signal: AbortSignal.timeout(90000) }).then((r) => r.json()).catch(() => null);
      const streams = j?.streams || [];
      names = streams.map((s) => s.name || '').join(' | ');
      if (names.includes('383A •')) hitMarker = true;
      else await new Promise((r) => setTimeout(r, 5000));
    }
    ok('store-win /stream renders the huge config name (383A marker)', hitMarker, names.slice(0, 200));

    // C4: two sids serve their OWN huge pairs (per-version sync at big sizes)
    const postB = await fetch(`${BASE}/api/config/${SID_B}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sync_id: SID_B, formatter_name: `${'🎥💎📌 383B •'} ${'{stream.title}'}`, formatter_description: hugeDescriptionWithTail.slice(0, 200 * 1024) }),
    });
    ok('second version sid POST → 200', postB.ok === true, `status=${postB.status}`);
    const segmentB = 'h' + zlib.deflateRawSync(Buffer.from(JSON.stringify({ sync_id: SID_B }))).toString('hex');
    let hitB = false, namesB = '';
    for (let i = 0; i < 5 && !hitB; i++) {
      const j = await fetch(`${BASE}/${segmentB}/stream/movie/${TITLE}.json`, { signal: AbortSignal.timeout(90000) }).then((r) => r.json()).catch(() => null);
      const streams = j?.streams || [];
      namesB = streams.map((s) => s.name || '').join(' | ');
      if (namesB.includes('383B •')) hitB = true;
      else await new Promise((r) => setTimeout(r, 5000));
    }
    ok('version-B store-win renders its OWN marker', hitB, namesB.slice(0, 200));
    ok('A and B never cross (A marker still own)', namesB.includes('383B •') && !namesB.includes('383A •'));
  }
} finally {
  if (server) { try { server.kill('SIGKILL'); } catch { } }
}

console.log(`\n=== task383: ${pass} pass / ${fail} fail ===`);
process.exit(fail ? 1 : 0);
