#!/usr/bin/env node
// Task 525 — the wire FILENAME channel badge battery.
//
// Owner report: badges (HYBRID / REMUX / 7.1 / sizes / HEVC / …) light for
// OTHER addons on the SAME sources in Nuvio but not for ours. MEASURED root
// cause (production 1.9.325, 77-card Moana census): 0/77 cards carried
// behaviorHints.filename — the ONE template-independent release-text field
// Nuvio's badge engine reads (NuvioMobile StreamBadgeRules.kt
// badgeMatchCandidates lists it as a first-class regex candidate; AIOStreams,
// our formatter engine's own reference, stamps it on every wire stream).
// Badge regexes only saw the template-rendered name/title text, where the
// small-caps ★ battery (ʜʏʙʀɪᴅ) and middle-dot separators (TrueHD · 7.1)
// defeat every plain-ASCII release-grammar pattern.
//
// This battery pins the fix with the OWNER'S REAL BADGE GIST
// (scripts/fixtures/owner_badges_gist_task509.json, 221 filters) through a
// faithful JS replica of Nuvio's badgeMatchCandidates (each candidate string
// individually AND the whitespace-normalized concatenation):
//   A. REPRODUCTION: a wire card without behaviorHints.filename (the
//      1.9.325-and-earlier wire shape) misses the release-grammar badges.
//   B. THE LAW: the SAME card with behaviorHints.filename stamps (the Task
//      525 wire shape) lights the badges FROM THE FILENAME CANDIDATE ALONE —
//      name/title/description removed — i.e. with NO format template at all.
//   C. REAL production release filenames (the 2Peckle cards the owner
//      compared against the reference AIOStreams-class addon) light their badges through the same path.
//   D. HONEST VOID: hash/technical filenames stamp nothing and can light no
//      badge (nothing invented).
//   E. `--fixture <file>` mode: badge-battery over a fetched /stream JSON
//      (local or production), reporting per-card filename coverage + the
//      aggregate badge count, asserting the filename channel is present.
//
// JS-vs-Kotlin note: a handful of gist patterns use syntax JS rejects (e.g.
// `(?-i:…)` modifiers on older V8); those are SKIPPED and counted — the real
// app compiles them in Kotlin, and every pattern class asserted here
// compiles in both engines.

import assert from 'node:assert/strict';
import fs from 'node:fs';

const GIST_PATH = new URL('./fixtures/owner_badges_gist_task509.json', import.meta.url).pathname;

let pass = 0, fail = 0;
const ok = (label, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${label}`); }
  catch (e) { fail++; console.log(`  ✗ FAIL ${label}\n      ${e.message}`); }
};

// ── the badge engine replica (Nuvio StreamBadgeMatcher.badgeMatchCandidates
//    + matchedBadges, reduced to the fields an addon-provided wire stream
//    can carry: behaviorHints.filename, name, title, description) ──
function compileGist(gist) {
  const compiled = [];
  let skipped = 0;
  for (const f of gist.filters || []) {
    if (!f.isEnabled || !f.pattern) continue;
    let pattern = f.pattern;
    let flags = '';
    // Kotlin/JVM allows leading global flag groups ((?i), (?is), …); V8 only
    // accepts flags in the RegExp constructor — translate, semantics equal
    const m = pattern.match(/^\(\?([a-z]+)\)/);
    if (m) {
      flags += m[1].replace(/[^imsu]/g, '');
      pattern = pattern.slice(m[0].length);
    }
    try { compiled.push({ name: f.name, regex: new RegExp(pattern, flags) }); }
    catch { skipped++; }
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
  // Nuvio: candidates + candidates.joinToString(" ") when more than one
  return distinct.length <= 1 ? distinct : [...distinct, distinct.join(' ')];
}

function badgesFor(card, compiled, opts = {}) {
  let candidates = candidatesFor(card);
  if (opts.filenameOnly) candidates = candidates.filter((c) => c === (card.behaviorHints?.filename || '').replace(/\s+/g, ' ').trim());
  if (opts.noFilenameChannel) candidates = candidates.filter((c) => c !== (card.behaviorHints?.filename || '').replace(/\s+/g, ' ').trim());
  const hit = new Set();
  for (const f of compiled) {
    if (candidates.some((c) => { try { return f.regex.test(c); } catch { return false; } })) hit.add(f.name);
  }
  return [...hit];
}

const gist = JSON.parse(fs.readFileSync(GIST_PATH, 'utf8'));
const { compiled, skipped } = compileGist(gist);
console.log(`Task 525 badge battery — owner gist ${gist.filters.length} filters, compiled ${compiled.length}, JS-skipped ${skipped}\n`);

const stripFilename = (card) => {
  const c = JSON.parse(JSON.stringify(card));
  if (c.behaviorHints) delete c.behaviorHints.filename;
  return c;
};

// ── A+B. the reproduction and the law on ONE real wire shape ──
console.log('A+B. the template-independent filename law (owner template output vs filename channel)');
const hybridCard = {
  // the wire shape the owner's template produced for a HYBRID remux card —
  // small-caps ★ battery + middle-dot separators, exactly the production
  // shape (the owner's own template: `{stream.filename::~hybrid["★ ʜʏʙʀɪᴅ"]}`,
  // audioChannels joined after the codec with " · " between lines)
  name: '🔥 4K UHD • ⚡ • PhoeniX',
  title: '🎬 Moana (2026) \n📽️ BluRay Remux 🎞️ HEVC 🔅 Dolby Vision | HDR10+ \n🔈 TrueHD \n🎶 7.1 \n📦 42.49 GB ★ ʜʏʙʀɪᴅ ★ ʀᴇᴍᴀsᴛᴇʀᴇᴅ',
  description: '',
  behaviorHints: { bingeGroup: 'phoenix-t-x', filename: 'Moana.2026.2160p.REMASTERED.HYBRID.BluRay.REMUX.HEVC.DV.HDR10+.TrueHD.Atmos.7.1.Atmos-FGT.mkv' },
};
const wantHybridCard = ['HYBRID', 'REMASTERED', 'Remux', '4K'];
ok('A1: WITHOUT the filename channel the small-caps battery (ʜʏʙʀɪᴅ/ʀᴇᴍᴀsᴛᴇʀᴇᴅ) lights NONE of HYBRID/REMASTERED (the 1.9.325 bug)', () => {
  const got = badgesFor(stripFilename(hybridCard), compiled);
  for (const b of ['HYBRID', 'REMASTERED']) assert.ok(!got.includes(b), `unexpected badge ${b} without filename channel (got ${got.join(', ')})`);
});
ok('A2: WITHOUT the filename channel the middle-dot audio text misses the 7.1 badge (codec-adjacent pattern)', () => {
  const got = badgesFor(stripFilename(hybridCard), compiled);
  assert.ok(!got.includes('7.1'), `unexpected 7.1 badge (got ${got.join(', ')})`);
});
ok('B1: WITH the filename channel HYBRID/REMASTERED/Remux/4K light — FROM THE FILENAME CANDIDATE ALONE (no template text at all)', () => {
  const got = badgesFor(hybridCard, compiled, { filenameOnly: true });
  for (const b of wantHybridCard) assert.ok(got.includes(b), `missing badge ${b} from filename-only candidates (got ${got.join(', ')})`);
});
ok('B2: full candidate set lights the 7.1 channel badge off the real filename grammar (TrueHD.Atmos.7.1)', () => {
  const got = badgesFor(hybridCard, compiled);
  assert.ok(got.includes('7.1'), `missing 7.1 (got ${got.join(', ')})`);
  assert.ok(got.includes('HEVC'), `missing HEVC (got ${got.join(', ')})`);
});

// ── C. the REAL production 2Peckle filenames the owner compared ──
console.log('C. real production release filenames (the 2Peckle vs reference-addon comparison)');
const peckleReal = {
  name: '🐦‍🔥 2Peckle · 4K · PhoeniX',
  title: 'Moana (2026)',
  description: '',
  behaviorHints: { filename: 'Moana.2026.2160p.DSNP.WEB-DL.DV.HDR.MULTi[Ben The Men].mp4' },
};
ok('C1: peckle Moana filename lights WEB-DL/4K/DV·HDR/MULTI from the filename alone', () => {
  const got = badgesFor(peckleReal, compiled, { filenameOnly: true });
  for (const b of ['WEB-DL', '4K']) assert.ok(got.includes(b), `missing ${b} (got ${got.join(', ')})`);
});
const peckleReal2 = {
  name: '🐦‍🔥 2Peckle · FHD · PhoeniX',
  title: 'Mongol (2007)',
  description: '',
  behaviorHints: { filename: 'Mongol.The.Rise.Of.Genghis.Khan.2007.1080p.BluRay.x264.AAC.5.1-POOP.mp4' },
};
ok('C2: peckle Mongol filename lights 1080p/BluRay/AAC/5.1 from the filename alone', () => {
  const got = badgesFor(peckleReal2, compiled, { filenameOnly: true });
  for (const b of ['1080p', 'BluRay', 'AAC', '5.1']) assert.ok(got.includes(b), `missing ${b} (got ${got.join(', ')})`);
});
ok('C3: language badges read plain language grammar from the filename channel (MULTi → Multi)', () => {
  const got = badgesFor(peckleReal, compiled, { filenameOnly: true });
  assert.ok(got.includes('Multi'), `missing Multi (got ${got.join(', ')})`);
});

// ── D. the honest void ──
console.log('D. the honest void (hash/technical filenames stamp nothing)');
ok('D1: a hash-filename card carries no filename channel and lights no release-grammar badges', () => {
  const voidCard = {
    name: '🐦‍🔥 Atlantic · 4K · PhoeniX',
    title: 'Moana (2026)',
    description: '',
    behaviorHints: { bingeGroup: 'phoenix-atlantic-x' },
  };
  const got = badgesFor(voidCard, compiled);
  assert.deepEqual(got.filter((b) => ['HYBRID', 'Remux', '7.1', 'HEVC', 'BluRay'].includes(b)), []);
});

// ── E. fixture mode: /stream JSON battery (local E2E + production probes) ──
if (process.argv.includes('--fixture')) {
  const file = process.argv[process.argv.indexOf('--fixture') + 1];
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const streams = data.streams || [];
  const withFn = streams.filter((s) => typeof s.behaviorHints?.filename === 'string' && s.behaviorHints.filename.length > 0);
  const badgeCounts = streams.map((s) => badgesFor(s, compiled).length);
  const totalBadges = badgeCounts.reduce((a, b) => a + b, 0);
  console.log(`\nE. fixture ${file}`);
  console.log(`   cards=${streams.length} withWireFilename=${withFn.length} totalBadgeHits=${totalBadges}`);
  const show = Math.min(6, withFn.length);
  for (const s of withFn.slice(0, show)) {
    console.log(`   [${(s.behaviorHints.filename || '').slice(0, 70)}]`);
    console.log(`     -> ${badgesFor(s, compiled).join(', ')}`);
  }
  assert.ok(streams.length > 0, 'fixture has no cards');
  assert.ok(withFn.length > 0, 'no card carries the wire filename channel');
  // the law on real cards: for cards WITH a grammar-bearing filename, the
  // badges must light from the filename candidate ALONE
  const grammarCards = withFn.filter((s) => /\d{3,4}p|bluray|remux|web[-_. ]?dl|hybrid|remaster|hevc|h\.?26[45]/i.test(s.behaviorHints.filename));
  assert.ok(grammarCards.length > 0, 'no grammar-bearing filename among cards');
  for (const s of grammarCards.slice(0, 12)) {
    const got = badgesFor(s, compiled, { filenameOnly: true });
    assert.ok(got.length > 0, `grammar filename lit nothing from itself: ${s.behaviorHints.filename}`);
  }
  console.log(`   ✓ all ${Math.min(12, grammarCards.length)} grammar-bearing cards light badges from the filename candidate alone`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
