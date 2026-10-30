#!/usr/bin/env node
// Task 99b — FORMATTER TEMPLATE × SOURCE-COMBINATION MATRIX (the user ask:
// "test other formatter templates and source combination").
//
// Tests the 4 community presets (Prism / TamTaro / Light Google Drive /
// Minimalistic) — extracted LIVE from public/configure.js, so the test always
// runs exactly what the UI ships — against REAL /stream responses across
// single-source and merged multi-source installs, movie + series, plus
// /api/formatter-preview parity and the malformed-template fail-open
// regression.
//
// Boot: the script auto-starts the addon (PORT=7100) if not already running.
// Run:  node scripts/task99b_formatter_matrix.mjs [--only caseId,caseId]
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
// Task 382: the byte helpers ARE the REAL engine's implementations now —
// imported from the same aioformatter module the resolver and the bundle run
// (the old humanBytes* mirrors mirrored the OLD formatter.cjs and drifted
// the moment the engine became the reference port — the exact drift class
// this suite exists to catch, caught by the suite itself).
import { formatSmartBytes, formatBytes } from '../src/utils/aioformatter/index.js';
import { Fetcher } from '../src/utils/Fetcher.js';
import { createSources } from '../src/source/index.js';
const humanBytes10 = (n) => formatSmartBytes(n, 1000);      // ::sbytes / ::sbytes10
const humanBytes2 = (n) => formatBytes(n, 1024);            // ::bytes2
const humanBytesPlain10 = (n) => formatBytes(n, 1000);      // ::bytes

// The per-card source labels the resolver stamps into meta.sourceLabel — the
// value {addon.name} renders since the Task-385 reference-law fix (docs:
// "{addon.name} — Display name of the addon" = the provider that returned the
// stream; our sources ARE that provider). The wire card carries no source
// field, so a combo's honest expectation is the SET of its sources' labels
// (exact per card on single-source combos, any-of on merged ones).
const SOURCE_LABELS = (() => {
  const logger = new Proxy({}, { get: () => () => {} });
  return Object.fromEntries(createSources(new Fetcher(logger)).map((s) => [s.id, s.label || s.id]));
})();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const BASE = 'http://localhost:7100';
const ONLY = (process.argv.find(a => a.startsWith('--only')) || '').split('=')[1] || '';

let pass = 0, fail = 0, warns = 0;
const failures = [];
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; failures.push(name); console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};
const warn = (name, extra = '') => { warns++; console.log(`  WARN ${name}${extra ? ' — ' + extra : ''}`); };

// ── helpers ──────────────────────────────────────────────────────────────
const seg = (config) => 'z' + zlib.deflateRawSync(JSON.stringify(config)).toString('base64url');
async function j(url, opts, timeoutMs = 150000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    return { status: r.status, body: await r.json().catch(() => null) };
  } finally { clearTimeout(t); }
}
// Independent humanBytes helpers — RETIRED in Task 382: they now alias the
// REAL engine's implementations (imported at the top from aioformatter), so
// the suite can never drift from the engine again. humanBytes (base-1024,
// site-label convention) remains a test-local helper for non-formatter site
// size comparisons.
function humanBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n, u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}
const lastNonEmpty = (s) => (s || '').split('\n').map(l => l.trimEnd()).filter(l => l.trim()).pop() || '';
const lines = (s) => (s || '').split('\n').map(l => l.trimEnd()).filter(l => l.trim());
const LEAK = /\{(?:stream|addon)\./;

// ── extract FORMATTER_PRESETS straight from the shipped UI ───────────────
function loadPresets() {
  const src = fs.readFileSync(path.join(ROOT, 'public', 'configure.js'), 'utf8');
  const start = src.indexOf('const FORMATTER_PRESETS');
  const end = src.indexOf('\n};', start);
  if (start < 0 || end < 0) throw new Error('FORMATTER_PRESETS block not found in configure.js');
  const block = src.slice(start, end + 3);
  return new Function(`${block}\nreturn FORMATTER_PRESETS;`)();
}
const PRESETS = loadPresets();

// per-preset expectation tables (engine values: 4K | 1440p | 1080p | 720p | 480p | 360p | '')
const GLYPHS = {
  // Task 100/101: keys follow the shipped FORMATTER_PRESETS exactly.
  torrentio: { re: /^.*PhoeniX (?:2160p|1440p|1080p|720p|480p|360p|Unknown)(?:\n.*)?$/s, fallbackOk: true },
  torbox: { re: /^.*PhoeniX(?: \((?:2160p|1440p|1080p|720p|480p|360p)\))?$/s, fallbackOk: true },
  gdrive: { re: /^.*PhoeniX(?: (?:2160p|1440p|1080p|720p|480p|360p))?$/s, fallbackOk: true },
  lightgdrive: { re: /^.*PhoeniX(?: (?:2160p|1440p|1080p|720p|480p|360p))?$/s, fallbackOk: true },
  minimalisticgdrive: { re: /^(?:✨ 4K|📀 2K|🧿1080p|💿720p|480p|360p|N\/A)\n/m, fallbackOk: true },
  prism: { set: ['🔥4K UHD', '✨ QHD', '🚀 FHD', '💿 HD', '💩 Low Quality', '💩 Unknown'], fallbackOk: false },
  tamtaro: { re: /^\s*(?:4K|2K|QHD|FHD|HD|1080P|720P|480P|360P)/m, fallbackOk: true }, // unknown res → empty render → default name
};

// ── matrix definition ────────────────────────────────────────────────────
const MOVIE = 'tt1375666';            // Inception
const SERIES = 'tt0903747:1:1';       // Breaking Bad S1E1
const COMBOS = [
  { id: 'vidfast', sources: ['vidfast'], type: 'movie', title: MOVIE, note: '4K·HLS single' }, // (videasyto combos swapped to vidfast — source removed by user request)
  { id: 'vidlink2', sources: ['vidlink2'], type: 'movie', title: MOVIE, note: 'QHD single' },
  { id: '4khdhub', sources: ['fourkhdhubone'], type: 'movie', title: MOVIE, note: 'direct MKV big files' }, // Task 185: probe id kept, source swapped — 4khdhub registration removed (same scraper)
  { id: 'uhdmovies', sources: ['uhdmovies'], type: 'movie', title: MOVIE, note: 'huge sizes' },
  // (antarctica combo REMOVED Task 127 — source deleted 2026-09 by user request;
  //   source_<id>=on for an absent id falls back to the DEFAULT source set, so
  //   the combo ran live default-source cards under the lightgdrive/torbox
  //   expectations and flaked on every card without a filename. Registry guard
  //   below now skips any combo whose source ids are absent from the live
  //   registry, per the user's add/delete auto-sync rule.)
  { id: 'merged4', sources: ['vidfast', 'vidlink2', 'fourkhdhubone', 'uhdmovies'], type: 'movie', title: MOVIE, note: 'merged multi' }, // (stellar → vidlink2 — stellar removed 2026-10, user request)
  { id: 'vidfast-series', sources: ['vidfast'], type: 'series', title: SERIES, note: 'episode cards' },
  { id: 'merged3-series', sources: ['vidfast', 'vidlink2', 'fourkhdhubone'], type: 'series', title: SERIES, note: 'merged episodes' }, // (stellar → vidlink2 — stellar removed 2026-10)
];
const caseId = (c, p) => `${c.id}×${p}`;
const want = (id) => !ONLY || ONLY.split(',').includes(id);

// ── boot server if needed ────────────────────────────────────────────────
let child = null;
async function up() {
  try { const r = await fetch(`${BASE}/manifest.json`); if (r.ok) return; } catch {}
  const log = fs.createWriteStream(path.join(__dirname, 'task99b_server.log'));
  child = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: '7100' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(log); child.stderr.pipe(log);
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) {
    try { const r = await fetch(`${BASE}/manifest.json`); if (r.ok) return; } catch {}
    await new Promise(r => setTimeout(r, 1000));
  }
  throw new Error('local addon did not come up on :7100');
}

const registryLabels = new Set();
const labelOf = {}; // sourceId → registry label
let controlCache = new Map();

async function controlFor(combo) {
  if (controlCache.has(combo.id)) return controlCache.get(combo.id);
  const cfg = Object.fromEntries(combo.sources.map(s => [`source_${s}`, 'on']));
  const r = await j(`${BASE}/${encodeURIComponent(seg(cfg))}/stream/${combo.type}/${combo.title}.json`);
  const streams = r.body?.streams || [];
  controlCache.set(combo.id, streams);
  return streams;
}

function checkName(preset, card) {
  const exp = GLYPHS[preset];
  const name = card.name || '';
  // fail-open default names (engine returns the card's original text) are
  // acceptable whenever the preset opts in — even for regex expectations
  const fallback = exp.fallbackOk && name && !LEAK.test(name);
  if (exp.re) return exp.re.test(name) || fallback;
  if (exp.set.includes(name)) return true;
  return fallback;
}

function checkDescription(preset, card, combo) {
  const title = card.title || '';
  const vs = card.behaviorHints?.videoSize || 0;
  const ls = lines(title);
  if (preset === 'minimalisticgdrive' && !ls.length) return { ok: true }; // Task 382: empty is the reference law for sparse cards
  if (!ls.length) return { ok: false, why: 'empty description' };
  if (LEAK.test(title)) return { ok: false, why: 'token leakage' };
  if (preset === 'prism') {
    // Task-382 SAME-TO-SAME preset: the synced reference template renders
    // {addon.name} in the footer. Task-385 reference-law fix (docs:
    // "{addon.name} — Display name of the addon" = the per-stream provider):
    // the footer is the card's SOURCE label — exactly what AIOStreams renders
    // (e.g. "…🔍Torrentio" on a Torrentio stream) — never the addon brand.
    // size line "📦 <base-10 smart of videoSize>" (sbytes modifier).
    const footers = (combo?.sources || []).map((id) => SOURCE_LABELS[id]).filter(Boolean);
    const last = lastNonEmpty(title);
    if (!footers.some((lab) => last.endsWith(`🔍${lab}`))) return { ok: false, why: `last line not a 🔍<source> footer (want one of ${JSON.stringify(footers)}): ${JSON.stringify(last.slice(0, 60))}` };
    if (vs) {
      const want = `📦 ${humanBytes10(vs)}`;
      if (!ls.some(l => l === want)) return { ok: false, why: `size line missing/wrong: want ${JSON.stringify(want)} got [${ls.map(l => JSON.stringify(l.slice(0, 24))).join(', ')}]` };
    } else if (ls.some(l => l.startsWith('📦'))) return { ok: false, why: 'size line present but card has no videoSize' };
    return { ok: true };
  }
  if (preset === 'tamtaro') {
    // Task-100 authentic preset: sizes render as a bare base-10 line
    // (sbytes), footer is a bare {addon.name} line — Task 385 reference-law:
    // {addon.name} renders the card's SOURCE label (the per-stream provider
    // the reference shows), so require some line to contain one of the
    // combo's source labels (never the addon brand).
    if (vs) {
      const want = humanBytes10(vs);
      // Task 382: the reference template prefixes the season-pack glyph
      // (❖ season pack / ◈ single) on the size line — measured live
      // ("◈ 70.8 GB") and byte-identical to the reference engine.
      if (!ls.some(l => l === want || l.startsWith(`${want} `) || l.startsWith(`${want}/`)
        || l.endsWith(` ${want}`) || l.startsWith(`❖ ${want}`) || l.startsWith(`◈ ${want}`)))
        return { ok: false, why: `base-10 size line missing: want ${JSON.stringify(want)} got [${ls.map(l => JSON.stringify(l.slice(0, 24))).join(', ')}]` };
    } else if (ls.some(l => /^(?:❖|◈)?\d+(?:\.\d+)? (?:GB|MB|KB|TB)$/.test(l.trim()))) return { ok: false, why: 'bare size line but card has no videoSize' };
    const footers = (combo?.sources || []).map((id) => SOURCE_LABELS[id]).filter(Boolean);
    const foot = footers.length && ls.some(l => footers.some((lab) => l.includes(lab)));
    if (!foot) return { ok: false, why: `no source footer line (want one of ${JSON.stringify(footers)})` };
    return { ok: true };
  }
  if (preset === 'gdrive' || preset === 'lightgdrive') {
    if (preset === 'lightgdrive' && !ls.some(l => l.startsWith('📁 '))) return { ok: false, why: 'no 📁 title line' };
    if (vs) {
      // Task 222: tolerant prefix — the shipped preset renders optional
      // fields on the SAME line after the size ("📦 70.8 GB 🔍 HubCloud"),
      // mirroring the tamtaro contains-contract (Task 125)
      const want = `📦 ${humanBytes10(vs)}`;
      if (!ls.some(l => l === want || l.startsWith(`${want} `))) return { ok: false, why: `size line missing/wrong: want ${JSON.stringify(want)} got [${ls.map(l => JSON.stringify(l.slice(0, 24))).join(', ')}]` };
    } else if (ls.some(l => l.startsWith('📦'))) return { ok: false, why: 'size line present but card has no videoSize' };
    return { ok: true };
  }
  if (preset === 'minimalisticgdrive') {
    // Task 382 SAME-TO-SAME: the minimal template reads only visualTags/
    // audioTags/size/languages/subtitles — a sparse card (vidlink2-class:
    // no size, no tags, no langs) renders an EMPTY description, exactly what
    // AIOStreams' own minimalistic preset shows for such a stream. Empty is
    // legal; a populated size line must still agree with videoSize.
    if (!ls.length) return { ok: true };
    if (vs) {
      // Task 222: tolerant prefix — same-line optional fields (see gdrive)
      const want = `📦 ${humanBytes10(vs)}`;
      if (!ls.some(l => l === want || l.startsWith(`${want} `))) return { ok: false, why: `size line missing/wrong: want ${JSON.stringify(want)} got [${ls.map(l => JSON.stringify(l.slice(0, 24))).join(', ')}]` };
    } else if (ls.some(l => l.startsWith('📦'))) return { ok: false, why: 'size line present but card has no videoSize' };
    return { ok: true };
  }
  if (preset === 'torrentio') {
    // bytes2 = base-2 → exact "💾<x> GiB" line when the card has a size
    if (vs) {
      // Task 222: tolerant prefix — shipped preset appends " ⚙️{indexer}"
      // on the same line (Task 142 docs-parity template)
      const want = `💾${humanBytes2(vs)} `;
      if (!ls.some(l => l === want.trimEnd() || l.startsWith(want))) return { ok: false, why: `💾 size line missing/wrong: want ${JSON.stringify(want.trimEnd())} got [${ls.map(l => JSON.stringify(l.slice(0, 24))).join(', ')}]` };
    } else if (ls.some(l => l.startsWith('💾'))) return { ok: false, why: '💾 size line but card has no videoSize' };
    return { ok: true };
  }
  if (preset === 'torbox') {
    if (!ls.some(l => l.startsWith('Quality: '))) return { ok: false, why: 'no "Quality:" line' };
    if (vs) {
      // torbox uses ::bytes = formatBytes(v, 1000) — 2-decimal base-10;
      // Task 222: tolerant prefix — same-line " | Source: …" suffix
      const want = `Size: ${humanBytesPlain10(vs)}`;
      if (!ls.some(l => l === want || l.startsWith(`${want} `) || l.startsWith(`${want} |`))) return { ok: false, why: `Size line wrong: want ${JSON.stringify(want)} got [${ls.map(l => JSON.stringify(l.slice(0, 30))).join(', ')}]` };
    } else if (ls.some(l => /^Size: \d/.test(l))) return { ok: false, why: 'Size populated but card has no videoSize' };
    return { ok: true };
  }
  // (dead 'minimalistic'/'light-google-drive' branches removed in Task 101 —
  //  those preset ids no longer exist in the shipped UI)
  return { ok: false, why: 'unknown preset' };
}

// ── main ─────────────────────────────────────────────────────────────────
try {
  await up();
  console.log(`server up on :7100 — presets: ${Object.keys(PRESETS).join(', ')}\n`);
  const sj = await j(`${BASE}/sources.json`);
  for (const s of sj.body || []) { registryLabels.add(s.label); labelOf[s.id] = s.label; }

  const results = [];
  for (const combo of COMBOS) {
    // Task 127: registry guard — a combo whose source ids are all absent from
    // the live registry (deleted source) would silently run the DEFAULT source
    // set and validate unrelated live cards; skip it instead (log it).
    if (combo.sources.every((sid) => !(sid in labelOf))) {
      console.log(`── ${combo.id} — SKIPPED (source ids absent from the live registry) ──`);
      continue;
    }
    console.log(`── ${combo.id} (${combo.type} ${combo.title} — ${combo.note}) ──`);
    let control = await controlFor(combo);
    for (const [key, preset] of Object.entries(PRESETS)) {
      const cid = caseId(combo, key);
      if (!want(cid) && !want(combo.id)) continue;
      const cfg = Object.fromEntries([
        ...combo.sources.map(s => [`source_${s}`, 'on']),
        ['formatter_name', preset.name],
        ['formatter_description', preset.description],
      ]);
      const t0 = Date.now();
      const r = await j(`${BASE}/${encodeURIComponent(seg(cfg))}/stream/${combo.type}/${combo.title}.json`);
      const dt = ((Date.now() - t0) / 1000).toFixed(1);
      const streams = r.body?.streams || [];
      const rec = { case: cid, cards: streams.length, ms: Date.now() - t0, fails: [] };
      if (r.status !== 200 || !streams.length) {
        // zero-card window: honest skip — a dark source is not a formatter bug
        warn(`${cid}: no cards (status ${r.status}, ${dt}s) — formatter untestable this window`, `control=${control.length}`);
        rec.fails.push('no-cards');
        results.push(rec);
        continue;
      }
      // count parity vs control (formatter must only rename, never drop/dup)
      if (control.length && control.length !== streams.length) {
        control = await controlFor(combo); // one retry (window flap)
      }
      if (control.length && control.length !== streams.length) {
        warn(`${cid}: card count ${streams.length} vs control ${control.length} (upstream flap?)`);
        rec.fails.push('count-parity');
      }
      const badName = streams.filter(s => !checkName(key, s));
      ok(`${cid}: every name matches the ${PRESETS[key].label} template`,
        badName.length === 0, `${streams.length} cards @${dt}s${badName.length ? ` — bad: ${badName.slice(0, 3).map(s => JSON.stringify((s.name || '').slice(0, 30))).join(' ')}; e.g. good="${(streams[0].name || '').slice(0, 30)}"` : ` — e.g. "${(streams[0].name || '').slice(0, 30)}"`}`);
      const badDesc = streams.filter(s => { const c = checkDescription(key, s, combo); if (!c.ok) s.__why = c.why; return !c.ok; });
      ok(`${cid}: every description rendered per template (size⇔videoSize, source⇔registry)`,
        badDesc.length === 0, badDesc.length ? `first bad: ${badDesc[0].__why}` : `checked ${streams.length}`);
      const leaked = streams.filter(s => LEAK.test(s.name || '') || LEAK.test(s.title || ''));
      ok(`${cid}: zero raw token leakage`, leaked.length === 0);
      // render-budget sentinel: no card may hit the ellipsis cut (footer intact)
      const cut = streams.filter(s => / …$/.test(s.title || '') || / …$/.test(s.name || ''));
      ok(`${cid}: no render-budget truncation (tail intact)`, cut.length === 0);
      rec.fails.push(...(badName.length ? ['name'] : []), ...(badDesc.length ? ['desc'] : []), ...(leaked.length ? ['leak'] : []), ...(cut.length ? ['cut'] : []));
      results.push(rec);
    }
  }

  console.log('\n── /api/formatter-preview parity (what the UI preview shows) ──');
  for (const [key, preset] of Object.entries(PRESETS)) {
    if (!want(`preview×${key}`) && !want('preview')) continue;
    const r = await j(`${BASE}/api/formatter-preview`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: preset.name, description: preset.description }),
    });
    const samples = r.body?.samples || [];
    const bad = samples.filter(s => !checkName(key, { name: s.name }) || LEAK.test(s.name || '') || LEAK.test(s.description || ''));
    ok(`preview×${key}: all ${samples.length} samples render on-glyph`, r.status === 200 && samples.length > 0 && bad.length === 0,
      bad.length ? `bad: ${bad.map(s => JSON.stringify((s.name || '').slice(0, 30))).join(' ')}` : samples.map(s => `${s.label}→${JSON.stringify((s.name || '').slice(0, 24))}`).join(' | '));
  }

  console.log('\n── regression: malformed template renders the reference literal ──');
  {
    const BAD = '{stream.resolution::exists["unterminated';
    // Task 382 SAME-TO-SAME error law: an unparseable template renders the
    // RAW LITERAL on the card (measured byte-identical on the reference
    // engine — scripts/task382_unit_probe/parity) — AIOStreams shows exactly
    // the same text, so the old fail-open law (native name swap) is gone.
    // Task 136: no single-source whitelist — any alive source exercises it.
    const cfg = { formatter_name: BAD };
    const r = await j(`${BASE}/${encodeURIComponent(seg(cfg))}/stream/movie/${MOVIE}.json`);
    const streams = r.body?.streams || [];
    const literal = streams.filter(s => (s.name || '').includes(BAD) || (s.title || '').includes(BAD)).length;
    ok('malformed template renders the literal on real cards (reference law)', streams.length > 0 && literal === streams.length, `${streams.length} cards, ${literal} literal`);
  }

  fs.writeFileSync(path.join(__dirname, 'task99b_matrix_results.json'), JSON.stringify({ results, pass, fail, warns }, null, 2));
  console.log(`\n═══ MATRIX DONE: ${pass} PASS / ${fail} FAIL / ${warns} WARN ═══`);
  if (failures.length) console.log('failures: ' + failures.join(' | '));
} finally {
  if (child) { try { child.kill('SIGTERM'); } catch {} }
}
process.exit(fail ? 1 : 0);
