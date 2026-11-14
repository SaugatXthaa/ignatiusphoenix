#!/usr/bin/env node
// Task 543 — the chip-engine removal + the same-to-same formatter wire law.
//
// Owner orders (2026-11-13): "remove the formatter engine from chip repo … only use
// our own formatter engine which we fully implemented from aio streams, make it work
// same to same like aio streams formatter engine … Make sure badge streams also works
// perfectly." Evidence first: the reference wire (AIOStreams
// packages/core/src/transformers/stremio.ts convertParsedStreamToStream, read at HEAD)
// stamps { name, description } from the formatter as the ONLY visible text and rides
// the raw filename inside behaviorHints.filename — it NEVER appends the filename to
// the visible text. Our Task-528 title-tail append did exactly that on every
// filename-bearing card whose template does not render {stream.filename} — the
// owner's white-circled line (IMG_5584) under the template face.
//
// Sections:
//   A. The regex tester's static sample table == the frozen engine render
//      (scripts/fixtures/task543_sample_table_frozen.js — produced by the REAL
//      vendored engine the moment before deletion; chip:fmt had no setter in this
//      addon, so that render was a frozen constant for every user).
//   B. chip/regex.js is engine-free (zero ChipFormatter/ChipData refs) and keeps
//      both tester sources + parseCustom + serialize.
//   C. Surface: the engine/data files are GONE, formatter.css STAYS (load-bearing
//      for the regex page's own .pgrid/.issues/.plain classes), family v=44,
//      regex.js?v=27, busters ?v=546 ×2, configure.html js ?v=300, VERSION 1.9.359,
//      our own /public/formatter-engine.js?v=11 bundle untouched.
//   D. THE WIRE LAW, end-to-end against a LIVE server (the sandbox's own egress to
//      the upstream sites is blocked, so a local resolve yields 0 cards — the law is
//      instead verified on REAL resolves):
//      --wire=new   (default after the push): a template-configured request with
//                   CONSTANT name/description templates → EVERY card:
//                   name === NAME-CONST, title === FACE-CONST (NO filename tail —
//                   same-to-same with the reference + the preview), the filename
//                   badge channel STILL stamped on the cards that carry one, and a
//                   native control whose titles still carry the Task-528 tail.
//      --wire=old   (repro on the pre-Task-543 wire): the same request MUST show
//                   the bug — at least one filename-bearing card whose title
//                   carries the raw filename AFTER the template face.
// Run: node scripts/task543_formatter_chip_wire_unit.mjs [--wire=new|old] [--base URL] [--id tt...]
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const ROOT = new URL('..', import.meta.url).pathname; // repo root (this file lives in scripts/)
const ID = process.argv[2] || 'tt27419466'; // the Task-528 census title — resolves warm on production
const PORT = process.argv[3] || '7789';
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
const ok = (label, cond, got) => {
  if (cond) { pass++; console.log(`  ok    ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}${got !== undefined ? `  (got: ${JSON.stringify(got)?.slice(0, 300)})` : ''}`); }
};
const section = (s) => console.log(`\n${s}`);

/* ---------------------------------------------- A+B: static table + engine-free */
section('A. regex.js static sample table == the frozen engine render');
const regexJs = readFileSync(ROOT + 'chip/regex.js', 'utf8');
const frozen = readFileSync(ROOT + 'scripts/fixtures/task543_sample_table_frozen.js', 'utf8');
const tableSrc = regexJs.match(/var SAMPLE_STREAMS = \[[\s\S]*?\n  \];/)?.[0];
ok('SAMPLE_STREAMS table present in regex.js', !!tableSrc);
if (tableSrc) {
  const frozenSrc = frozen.match(/var SAMPLE_STREAMS = \[[\s\S]*?\n  \];/)?.[0];
  ok('table byte-identical with the frozen engine render', tableSrc.trim() === frozenSrc.trim(),
    'differs — re-run scripts/task543_freeze_samples.mjs against the fixture');
  const rows = eval('(' + tableSrc.replace(/^var SAMPLE_STREAMS = /, '').replace(/;\s*$/, '') + ')');
  ok('8 samples (the exact ChipData.SAMPLES set)', rows.length === 8, rows.length);
  ok('playableDefault false ONLY on Uncached 720p (the cached:false sample)',
    rows.filter((r) => !r.playableDefault).map((r) => r.label).join(',') === 'Uncached 720p');
  ok('sample text carries release grammar (REMUX/WEB-DL/7.1 class tokens)',
    /REMUX/.test(rows[0].desc) && /WEB-DL/.test(rows[1].desc) && /7\.1/.test(rows[0].desc));
}

section('B. chip/regex.js is engine-free and keeps every tester option');
const regexJsCode = regexJs.replace(/\/\*[\s\S]*?\*\//g, ''); // comments may name the removed engine — test CODE only
ok('zero ChipFormatter references in code', !/ChipFormatter/.test(regexJsCode));
ok('zero ChipData references in code', !/ChipData/.test(regexJsCode));
ok('zero fmtStreams/fmtTemplates functions in code', !/function fmtStreams|function fmtTemplates/.test(regexJsCode));
ok('parseCustom kept (Custom text source intact)', /function parseCustom/.test(regexJs));
ok('both sources wired (fmt + custom)', /state\.src === 'custom' \? parseCustom\(state\.custom\) : sampleStreams\(\)/.test(regexJs));
ok('per-call fresh objects (the old fmtStreams semantics)', /function sampleStreams\(\)/.test(regexJs) && /SAMPLE_STREAMS\.map\(function \(s\) \{/.test(regexJs));
ok('custom seed rides the static table (serialize(sampleStreams()))', /serialize\(sampleStreams\(\)\)/.test(regexJs));

/* --------------------------------------------------------- C: surface + family */
section('C. surface: engine files gone, formatter.css stays, family v=44');
ok('chip/formatter-engine.js deleted', !existsSync(ROOT + 'chip/formatter-engine.js'));
ok('chip/formatter-data.js deleted', !existsSync(ROOT + 'chip/formatter-data.js'));
ok('chip/formatter.css kept (regex page styles)', existsSync(ROOT + 'chip/formatter.css'));
const regexHtml = readFileSync(ROOT + 'chip/regex.html', 'utf8');
const indexHtml = readFileSync(ROOT + 'chip/index.html', 'utf8');
const catalogJs = readFileSync(ROOT + 'chip/catalog.js', 'utf8');
const confJs = readFileSync(ROOT + 'public/configure.js', 'utf8');
const confHtml = readFileSync(ROOT + 'public/configure.html', 'utf8');
const indexJs = readFileSync(ROOT + 'src/index.js', 'utf8');
const regexHtmlDom = regexHtml.replace(/<!--[\s\S]*?-->/g, ''); // the law comment names the removed files — test the DOM only
ok('regex.html: no engine/data script tags', !/formatter-engine\.js|formatter-data\.js/.test(regexHtmlDom));
ok('regex.html: formatter.css link stays', /formatter\.css\?v=19/.test(regexHtml));
ok('regex.html: regex.js?v=27', /regex\.js\?v=27/.test(regexHtml)); // Task 558 re-aim: the body was still pinning v=26
ok('regex.html: data-v=53', /data-v="53"/.test(regexHtml));
ok('index.html: data-v=52 + asset tags ?v=53 ×4', /data-v="53"/.test(indexHtml) && (indexHtml.match(/\?v=53/g) || []).length === 4, (indexHtml.match(/\?v=53/g) || []).length);
ok('catalog.js: CHIP_V "53"', /window\.CHIP_V = "53";/.test(catalogJs));
ok('configure.js: chip iframe busters ?v=547 ×2', (confJs.match(/\?v=547/g) || []).length === 2, (confJs.match(/\?v=547/g) || []).length);
ok('configure.html: js ?v=302 (Task 568)', /\/public\/configure\.js\?v=302/.test(confHtml));
ok('src/index.js carries the living 1.9.x VERSION line (Task-448 A35 law — a literal needle went stale on every bump)', /const VERSION = '1\.9\.\d+';/.test(indexJs));
ok('our own aioformatter engine untouched (src/utils/aioformatter present)', existsSync(ROOT + 'src/utils/aioformatter/index.js') && existsSync(ROOT + 'src/utils/aioformatter/adapter.js'));

/* ----------------------------------------------------- D: the wire law, live */
section('D. the wire law on a live resolve');
const argVal = (flag, def) => { const i = process.argv.indexOf(flag); return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def; };
const wire = process.argv.includes('--wire=old') ? 'old' : 'new';
const LIVE = argVal('--base', 'https://ignatiusphoenix-7u20.onrender.com');
const liveId = argVal('--id', ID);
console.log(`  base=${LIVE} id=${liveId} expect=${wire === 'old' ? 'BUG (tail present)' : 'LAW (face only)'}`);

const NAME_CONST = 'TEST NAME LINE';
const FACE_CONST = 'FACE LINE ONLY';
const cfgQs = `formatter_name=${encodeURIComponent(NAME_CONST)}&formatter_description=${encodeURIComponent(FACE_CONST)}`;
const getStreams = async (qs) => {
  const t0 = Date.now();
  const r = await fetch(`${LIVE}/stream/movie/${liveId}.json${qs}`, { headers: { accept: 'application/json' } });
  const j = await r.json().catch(() => null);
  return { streams: j?.streams || [], ms: Math.round((Date.now() - t0) / 1000), status: r.status };
};
const { streams, ms, status } = await getStreams(`?${cfgQs}`);
ok(`template-configured resolve returned cards (HTTP ${status}, ${streams.length} cards in ${ms}s)`, streams.length >= 3, streams.length);
const withFn = streams.filter((s) => s.behaviorHints?.filename);
ok(`the badge FILENAME channel stamped (${withFn.length}/${streams.length} cards — badges cannot dim)`, withFn.length >= 1, withFn.length);
const badName = streams.filter((s) => s.name !== NAME_CONST);
ok('EVERY card name === the template name face', streams.length > 0 && badName.length === 0, badName.slice(0, 2).map((s) => s.name));
if (wire === 'new') {
  const badTitle = streams.filter((s) => s.title !== FACE_CONST);
  ok('D1-new EVERY card title === the template face — NO filename tail (same-to-same with the reference + the preview)',
    streams.length > 0 && badTitle.length === 0, badTitle.slice(0, 2).map((s) => JSON.stringify(s.title)?.slice(0, 200)));
} else {
  const tailCards = withFn.filter((s) => String(s.title).includes(String(s.behaviorHints.filename)));
  ok('D1-old REPRO: at least one filename-bearing card carries the raw filename IN the visible title (the white circle)',
    tailCards.length >= 1, `${tailCards.length}/${withFn.length}`);
}
ok('no description key on the wire (the Task-528 revert law stands)', streams.every((s) => s.description === undefined));

const nat = await getStreams('');
ok(`native control resolve returned cards (${nat.streams.length})`, nat.streams.length >= 3, nat.streams.length);
const tailLit = nat.streams.filter((s) => s.behaviorHints?.filename && String(s.title).includes(String(s.behaviorHints.filename)));
ok('native cards KEEP the Task-528 grammar tail (at least one title carries its filename)', tailLit.length >= 1,
  `${tailLit.length}/${nat.streams.filter((s) => s.behaviorHints?.filename).length} filename-bearing cards carry it`);
ok('native cards keep a description-key-absent wire', nat.streams.every((s) => s.description === undefined));

console.log(`\n${pass} ok, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
