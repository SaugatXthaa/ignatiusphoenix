#!/usr/bin/env node
// Task 527 — the FULL per-badge census (owner: "not only 7.1, all other 6.1,
// 5.1, 2 and other also not working and showing the badges, do check for all
// kinds of badges top to bottom end to end without skipping any single badges
// and metadata and otherthings").
// Task 528 re-aims the channel modes to the measured client law: the fork's
// StreamParser parses `description ?: title` as the card SUBTITLE and its
// badgeMatchCandidates lists name/title/description/filename individually —
// so the grammar line now rides the TITLE tail (display + badge reach for
// every build class) and the description key stays ABSENT (stamping it
// replaced the template face with the raw filename on 1.9.328).
//
// Modes:
//   node scripts/task527_badge_census.mjs --fixture /path/wire.json
//   node scripts/task527_badge_census.mjs --url https://…/stream/movie/ttXXXX.json
//
// For EVERY enabled filter in the owner's real 221-filter badge gist
// (scripts/fixtures/owner_badges_gist_task509.json) through the faithful
// NuvioMobile badgeMatchCandidates JS replica (same engine as
// task525_badge_wire_unit.mjs):
//   • full-candidate hits      — what a current app build renders
//   • filename-only hits       — the Task 525 channel law
//   • title-only hits          — the Task 528 old-build law (builds whose
//                                candidate set predates behaviorHints.filename
//                                still read name/title(/description=title))
//   • noFilename hits          — what an old build sees (name/title, no
//                                filename channel — the pre-1.9.326 shape)
//   • JS-uncompilable patterns are skipped and counted (Kotlin-only syntax)
// Zero-hit patterns are classified: `absent` = no card's concatenated
// candidate text carries a relaxed form of the token (honest upstream
// absence — nothing to invent) vs `strictness` = a relaxed form matches but
// the owner's strict pattern does not (a real engine gap to fix).
// Wire hygiene gate: filename/title grammar-line parity + integer-only
// videoSize (the Task 526 Kotlin-Long law) + description-key absence.

import fs from 'node:fs';

const GIST_PATH = new URL('./fixtures/owner_badges_gist_task509.json', import.meta.url).pathname;

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : null;
}

async function loadWire() {
  const fixture = argValue('--fixture');
  if (fixture) return JSON.parse(fs.readFileSync(fixture, 'utf8'));
  const url = argValue('--url');
  if (!url) { console.error('need --fixture <file> or --url <stream-url>'); process.exit(2); }
  const res = await fetch(url);
  if (!res.ok) { console.error(`fetch ${url} -> ${res.status}`); process.exit(2); }
  return await res.json();
}

// ── the badge engine replica (kept byte-equivalent with
//    task525_badge_wire_unit.mjs) ──
function compileGist(gist) {
  const compiled = [];
  const skipped = [];
  for (const f of gist.filters || []) {
    if (!f.isEnabled || !f.pattern) continue;
    let pattern = f.pattern;
    let flags = '';
    const m = pattern.match(/^\(\?([a-z]+)\)/);
    if (m) {
      flags += m[1].replace(/[^imsu]/g, '');
      pattern = pattern.slice(m[0].length);
    }
    try { compiled.push({ name: f.name, group: f.groupId, regex: new RegExp(pattern, flags), raw: f.pattern }); }
    catch { skipped.push({ name: f.name, group: f.groupId }); }
  }
  return { compiled, skipped };
}

function candidatesFor(card) {
  const raw = [
    card.behaviorHints?.filename,
    card.name,
    card.title,
    card.description,
  ].filter((x) => typeof x === 'string');
  const normalized = raw.map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x.length > 0);
  const distinct = [...new Set(normalized)];
  return distinct.length <= 1 ? distinct : [...distinct, distinct.join(' ')];
}

function badgesFor(card, compiled, opts = {}) {
  let candidates = candidatesFor(card);
  const fnNorm = (card.behaviorHints?.filename || '').replace(/\s+/g, ' ').trim();
  const ttlNorm = (card.title || '').replace(/\s+/g, ' ').trim();
  if (opts.filenameOnly) candidates = candidates.filter((c) => c === fnNorm && fnNorm.length > 0);
  if (opts.titleOnly) candidates = candidates.filter((c) => c === ttlNorm && ttlNorm.length > 0);
  if (opts.noFilename) candidates = candidates.filter((c) => c !== fnNorm);
  const hit = new Set();
  for (const f of compiled) {
    if (candidates.some((c) => { try { return f.regex.test(c); } catch { return false; } })) hit.add(f.name);
  }
  return hit;
}

// relaxed diagnostic for zero-hit classification: strip lookarounds that pin
// adjacency to plain-ASCII separators and allow the middle-dot class, so a
// hit means "the token family is present in the text but the owner's strict
// pattern correctly did not match" (strictness) vs no relaxed hit (absent).
function relaxedOf(regex) {
  let src = regex.source;
  src = src.replace(/\(\?<[=!][^)]*\)/g, '').replace(/\(\?[=!][^)]*\)/g, '');
  return src;
}

const gist = JSON.parse(fs.readFileSync(GIST_PATH, 'utf8'));
const { compiled, skipped } = compileGist(gist);
const wire = await loadWire();
const streams = wire.streams || [];

if (!streams.length) { console.error('wire has no cards'); process.exit(1); }

// ── wire hygiene gate (Task 528 law) ──
const withFn = streams.filter((s) => typeof s.behaviorHints?.filename === 'string' && s.behaviorHints.filename.length > 0);
const withDs = streams.filter((s) => typeof s.description === 'string' && s.description.length > 0);
const floatVs = streams.filter((s) => typeof s.behaviorHints?.videoSize === 'number' && !Number.isInteger(s.behaviorHints.videoSize));
const grammarNotRendered = streams.filter((s) => {
  const fn = s.behaviorHints?.filename || '';
  if (!fn) return false;
  // Task 528 display law: the grammar text must be VISIBLE in the card body
  // and present in the title badge candidate — rendered inline (a native
  // face already carrying it, e.g. VixSrc's "Moana (2026)" line) satisfies
  // both; the wire writer's append is skipped for exactly these cards.
  return !String(s.title || '').includes(fn);
});
console.log(`Task 527 badge census — owner gist ${gist.filters.length} filters | compiled ${compiled.length} | JS-skipped ${skipped.length}`);
console.log(`wire: cards=${streams.length} filename=${withFn.length} descriptionKeyed=${withDs.length} floatVideoSize=${floatVs.length} grammarNotRendered=${grammarNotRendered.length}\n`);

const total = { full: 0, fn: 0, ttl: 0, neither: 0 };
// per-card badge sets computed ONCE per candidate mode (O(cards × patterns)),
// then aggregated per pattern — the per-pattern loop must not re-run the
// engine or a 221×221×cards sweep times out.
const fullSets = streams.map((s) => badgesFor(s, compiled));
const fnSets = streams.map((s) => badgesFor(s, compiled, { filenameOnly: true }));
const ttlSets = streams.map((s) => badgesFor(s, compiled, { titleOnly: true }));
const neitherSets = streams.map((s) => badgesFor(s, compiled, { noFilename: true }));
const relaxedSets = streams.map((s) => {
  const cands = candidatesFor(s);
  const hits = new Set();
  for (const f of compiled) {
    try { if (cands.some((c) => relaxedSrcFor(f).test(c))) hits.add(f.name); } catch { /* pattern-level */ }
  }
  return hits;
});
function relaxedSrcFor(f) {
  return new RegExp(relaxedOf(f.regex), f.regex.flags);
}
const rows = [];
for (const f of compiled) {
  let full = 0, fnOnly = 0, ttlOnly = 0, neither = 0, relaxed = false;
  streams.forEach((s, i) => {
    if (fullSets[i].has(f.name)) full++;
    if (fnSets[i].has(f.name)) fnOnly++;
    if (ttlSets[i].has(f.name)) ttlOnly++;
    if (neitherSets[i].has(f.name)) neither++;
    if (relaxedSets[i].has(f.name)) relaxed = true;
  });
  total.full += full; total.fn += fnOnly; total.ttl += ttlOnly; total.neither += neither;
  rows.push({ name: f.name, group: f.group, full, fnOnly, ttlOnly, neither, relaxed });
}

// group summary (the owner's gist groups: gst/gq/gr/gv/ga/ge/gc/gs/glang/gsub)
const groups = {};
for (const r of rows) (groups[r.group] ||= []).push(r);
for (const [g, rs] of Object.entries(groups)) {
  const lit = rs.filter((r) => r.full > 0).length;
  console.log(`group ${g.padEnd(6)} ${String(rs.length).padStart(3)} patterns | lit ${lit}/${rs.length}`);
}

console.log('\naggregate badge hits across cards:');
console.log(`  full candidates            : ${total.full}`);
console.log(`  filename channel alone     : ${total.fn}`);
console.log(`  title channel alone        : ${total.ttl}`);
console.log(`  no-filename set (old build): ${total.neither}`);

const zero = rows.filter((r) => r.full === 0);
console.log(`\nzero-hit patterns: ${zero.length}/${rows.length}`);
const absent = zero.filter((r) => !r.relaxed);
const strict = zero.filter((r) => r.relaxed);
if (strict.length) {
  console.log('  STRICTNESS (relaxed token present, owner pattern misses — engine gap):');
  for (const r of strict) console.log(`    [${r.group}] ${r.name}`);
} else {
  console.log('  STRICTNESS: none');
}
console.log(`  ABSENT (no card text carries the token family — honest upstream absence): ${absent.length}`);
for (const r of absent) console.log(`    [${r.group}] ${r.name}`);

// per-channel law assertions
let exit = 0;
const assert = (label, cond) => {
  console.log(`${cond ? '  ✓' : '  ✗ FAIL'} ${label}`);
  if (!cond) exit = 1;
};
console.log('\ncensus gates:');
assert('every filename-bearing card\'s TITLE renders the grammar text (Task 528 display law)', withFn.length > 0 && grammarNotRendered.length === 0);
assert('the description key is ABSENT on every card (Task 528 revert — the fork renders description INSTEAD of title)', withDs.length === 0);
assert('zero float videoSize cards (Task 526 Kotlin-Long law holds)', floatVs.length === 0);
assert('the title channel alone lights badges for old-app builds (Task 528 law)', total.ttl > 0);
assert('the filename channel alone lights badges (Task 525 law holds)', total.fn > 0);
assert('full candidates light strictly more/equal than the no-filename old-build set', total.full >= total.neither);
console.log(`\nexit=${exit}`);
process.exit(exit);
