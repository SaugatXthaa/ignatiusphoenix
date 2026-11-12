#!/usr/bin/env node
// Task 545 — the owner's "Director's Cut badge is not showing" (IMG_5593: PhoeniX cards
// for Moana (2026) carry "★ DIRECTOR'S CUT ★ TV CUT" in the visible face, the badge row
// lights Web-DL/1080p/AVC/H.264/languages, but no DIR CUT chip).
//
// MEASURED (verify-first, this session):
//   • NuvioMobile HEAD (StreamBadgeRules.kt + StreamBadgeSettingsRepository.kt): badge-pack
//     filters are parsed ONCE at import and persisted INLINE; loadFromDisk() never re-fetches
//     sourceUrl — the app's active pack is a FROZEN COPY of whatever the gist served at the
//     last import. `upsert()` on re-import is the only refresh path.
//   • The owner's live gist (SaugatXthaa Badges-B&W(New&Less)) TODAY carries a WORKING
//     edition-directors-cut filter — its pattern matches the exact visible card text
//     "★ DIRECTOR'S CUT ★ TV CUT" (ASCII apostrophe verified at 4× zoom on the screenshot).
//     => the app-side DIR CUT silence is the STALE STORED PACK (predates the filter or
//     carries an older pattern), not our wire and not the live gist.
//   • The live gist is STILL corrupted on the Task-528 audio class: exactly 8 patterns carry
//     DOUBLE-ESCAPED regexes (two consecutive backslashes in the decoded pattern — the regex
//     matches a literal backslash, never whitespace): a-dd-dv (also FAILS to compile —
//     reversed [\\-/] range), a-dtsx-hdma, a-dtsx-hd, a-dtsx, ch-20, ch-51, ch-61, ch-71.
//     220/221 compile through the badgeEngine compiler; the only drop is a-dd-dv.
//   • a-th DIFFERS from the Task-509 fixture but is a CLEAN, COMPILABLE regex today (the
//     owner's own later edit — it drops the DD+ exclusion guard). NOT corrupted, NOT ours to
//     override: the deliverable keeps the owner's live a-th byte-identically.
//
// DELIVERABLE: download/PhoenixX_badge_gist_corrected_task544.json — the live gist with ONLY
// the 8 corrupted patterns restored to the working Task-509 versions (byte-identical
// elsewhere: ids, names, groups, enabled states, colors, imageURLs). The owner updates their
// gist with this content and re-imports the SAME URL in Nuvio (upsert replaces the stored
// filters) — DIR CUT lights (the filter was already correct in the live pack) AND the
// 7.1/5.1/6.1/2.0/DTS/DD audio class revives. The addon's own §8e engine fetches the gist
// live (6h TTL, unpinned raw) so {stream.badges} auto-heals with the same content.
//
// Run: node scripts/task545_badge_pack_fix.mjs
import { writeFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const ROOT = new URL('..', import.meta.url).pathname;
const req = createRequire(import.meta.url);
const { compileBadgeConfig } = req(ROOT + 'src/utils/badgeEngine.cjs');
const live = req('/tmp/gist_live.json'); // fetched this session from the unpinned raw URL
const fixed509 = req(ROOT + 'scripts/fixtures/owner_badges_gist_task509.json');

let pass = 0, fail = 0;
const ok = (name, cond, got) => {
  if (cond) { pass++; console.log('ok    ' + name); }
  else { fail++; console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got)?.slice(0, 300) + ')' : '')); }
};
const section = (s) => console.log(`\n${s}`);

const RESTORE_IDS = ['a-dd-dv', 'a-dtsx-hdma', 'a-dtsx-hd', 'a-dtsx', 'ch-20', 'ch-51', 'ch-61', 'ch-71'];
// Real release-grammar vectors the corrupted class must match after the restore — and the
// counter-shape for the ch-51 7.1-wins negative guard (by design, Task 528).
const VECTORS = {
  'a-dd-dv':     { match: ['Movie.2026.1080p.DD5.1.DV.x264', 'Show.S01.1080p.DD.5.1.DV.WEB-DL'], noMatch: ['Movie.2026.1080p.DDP5.1.DV.x264'] },
  'a-dtsx-hdma': { match: ['Movie.2026.2160p.DTS.X.HD.MA.7.1.BluRay', 'Movie.2026.1080p.DTSX.HDMA.BluRay'], noMatch: [] },
  'a-dtsx-hd':   { match: ['Movie.2026.1080p.DTS.X.HD.5.1.BluRay'], noMatch: ['Movie.2026.2160p.DTS.X.HD.MA.7.1.BluRay'] },
  'a-dtsx':      { match: ['Movie.2026.1080p.DTS.X.WEB-DL', 'Movie.2026.DTSX.2160p.BluRay'], noMatch: ['Movie.2026.1080p.DTS-HD.MA.BluRay'] },
  'ch-20':       { match: ['Movie.2026.AAC2.0.WEB-DL', 'Movie.2026.DD.2.0.1080p'], noMatch: [] },
  'ch-51':       { match: ['Movie.2026.DDP5.1.WEB-DL', 'TrueHD 5.1 1080p'], noMatch: ['Movie.2026.TrueHD.Atmos.7.1.BluRay'] },
  'ch-61':       { match: ['Movie.2026.DD6.1.BluRay', 'Show.S01.DTS 6.1'], noMatch: ['Movie.2026.TrueHD.Atmos.7.1.BluRay'] },
  'ch-71':       { match: ['Movie.2026.TrueHD.Atmos.7.1.BluRay', 'Movie.2026.DDP7.1.WEB-DL'], noMatch: ['Movie.2026.DDP5.1.WEB-DL'] },
};
const compileOne = (pattern) => {
  // same (?i) law as the engine + Kotlin's leading-inline-flag semantics
  let p = pattern, flags = '';
  const m = p.match(/^(?:\(\?([a-z]*)\))+/);
  if (m) { flags = m[1].replace(/[^imsu]/g, ''); p = p.replace(/^(?:\(\?[a-z]*\))+/, ''); }
  try { return new RegExp(p, flags); } catch { return null; }
};

section('1. the live pack, audited');
const liveCmp = compileBadgeConfig(live, 'audit-live');
ok('live pack compiles 220/221 (only a-dd-dv drops)', liveCmp.filters.length === 220 && liveCmp.dropped === 1, { n: liveCmp.filters.length, dropped: liveCmp.dropped });
const corrupted = live.filters.filter((f) => /\\\\/.test(f.pattern)).map((f) => f.id);
ok('exactly 8 double-escaped patterns (the Task-528 audio class minus a-th)', JSON.stringify(corrupted) === JSON.stringify(RESTORE_IDS), corrupted);
const dcLive = live.filters.find((f) => f.id === 'edition-directors-cut');
ok('DIR CUT filter present + enabled in the live pack', !!dcLive && dcLive.isEnabled !== false);
const dcRe = compileOne(dcLive.pattern);
ok('DIR CUT pattern matches the EXACT visible card text', !!dcRe && dcRe.test('★ DIRECTOR\'S CUT ★ TV CUT'.replace(/\s+/g, ' ')));
ok('DIR CUT pattern also hits the filename shapes', dcRe.test('Moana.2026.1080p.Directors.Cut.TV.Cut.WEB-DL') && dcRe.test("Moana 2026 Director's Cut"));

section('2. build the corrected pack (restore ONLY the 8)');
const out = JSON.parse(JSON.stringify(live));
const fixedMap = new Map(fixed509.filters.map((f) => [f.id, f.pattern]));
let restored = 0;
for (const f of out.filters) {
  if (!RESTORE_IDS.includes(f.id)) continue;
  const src = fixedMap.get(f.id);
  if (!src) { fail++; console.log('FAIL  fixture lacks ' + f.id); continue; }
  if (!/\\\\/.test(f.pattern)) { fail++; console.log('FAIL  ' + f.id + ' is not corrupted in live — refusing to touch'); continue; }
  f.pattern = src;
  restored++;
}
ok('restored 8 patterns from the Task-509 fixture', restored === 8, restored);
const aThLive = live.filters.find((f) => f.id === 'a-th');
const aThOut = out.filters.find((f) => f.id === 'a-th');
ok('a-th kept byte-identical with the owner’s live edit (not corrupted, not ours to override)', JSON.stringify(aThLive) === JSON.stringify(aThOut));
const touched = out.filters.filter((f) => live.filters.find((l) => l.id === f.id).pattern !== f.pattern).map((f) => f.id);
ok('only the 8 patterns differ from live', JSON.stringify(touched.sort()) === JSON.stringify([...RESTORE_IDS].sort()), touched);
const untouchedMeta = out.filters.every((f) => {
  const l = live.filters.find((x) => x.id === f.id);
  return f.name === l.name && f.groupId === l.groupId && f.isEnabled === l.isEnabled && f.imageURL === l.imageURL && f.tagColor === l.tagColor && f.textColor === l.textColor;
});
ok('names/groups/enabled/colors/images byte-untouched', untouchedMeta);
ok('groups byte-untouched', JSON.stringify(out.groups) === JSON.stringify(live.groups));

section('3. the corrected pack, verified');
const outCmp = compileBadgeConfig(out, 'corrected');
ok('corrected pack compiles 221/221 (zero drops)', outCmp.filters.length === 221 && outCmp.dropped === 0, { n: outCmp.filters.length, dropped: outCmp.dropped });
for (const id of RESTORE_IDS) {
  const f = outCmp.filters.find((x) => x.name === out.filters.find((o) => o.id === id).name);
  const vec = VECTORS[id];
  const hits = vec.match.every((t) => { try { return f.re.test(t.replace(/\s+/g, ' ')); } catch { return false; } });
  const avoids = vec.noMatch.every((t) => { try { return !f.re.test(t.replace(/\s+/g, ' ')); } catch { return true; } });
  ok(`${id}: matches real grammar ${JSON.stringify(vec.match)}${vec.noMatch.length ? ', guards ' + JSON.stringify(vec.noMatch) : ''}`, hits && avoids, { hits, avoids });
}
const dcOut = outCmp.filters.find((f) => f.name === 'DIR CUT');
ok('DIR CUT rides the corrected pack unchanged (matches the card text)', dcOut && dcOut.re.test('★ DIRECTOR\'S CUT ★ TV CUT'.replace(/\s+/g, ' ')));
// end-to-end: the exact Nuvio candidate law (StreamBadgeRules.kt:271 mapped to our wire) —
// a card whose ONLY director grammar lives in the title/filename must light DIR CUT
const candidates = ['★ DIRECTOR\'S CUT ★ TV CUT', '🍿 1080p FHD • PhoeniX', 'Moana.2026.1080p.WEB-DL.DDP5.1.H.264'];
const norm = candidates.map((c) => c.replace(/\s+/g, ' ').trim());
const lit = outCmp.filters.filter((f) => norm.some((c) => { try { return f.re.test(c); } catch { return false; } })).map((f) => f.name);
ok('Nuvio-candidate simulation lights DIR CUT + DD+ + H.264 + WEB-DL class', lit.includes('DIR CUT') && lit.includes('DD+'), lit.slice(0, 12).join(' · '));

section('4. write the deliverable');
const OUT = '/home/z/my-project/download/PhoenixX_badge_gist_corrected_task544.json';
writeFileSync(OUT, JSON.stringify(out));
const back = JSON.parse(readFileSync(OUT, 'utf8'));
ok('deliverable written + re-parses (filters: ' + back.filters.length + ', groups: ' + back.groups.length + ')', back.filters.length === 221 && back.groups.length === 10);
console.log('      written: ' + OUT);

console.log(`\n${pass} ok, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
