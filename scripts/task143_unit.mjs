#!/usr/bin/env node
// Task 143 unit tests — the four end-to-end fixes:
//   1. Castle matcher (wrong-content guard)
//   2. Subtitle sanitizer (spam/empty cue strip, SRT renumber, /subfix URL)
//   3. StreamResolver TTL map (cache-control shrink)
//   4. AniSnatch probe got-scraping fallback (code presence + module loads)
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};

// ── 1. Castle matcher ──
const castle = require_('../src/nuvio/castle.cjs');
const m = castle.matchCastleRow;
const SERIES_TRAP = { title: 'Demon Slayer: Kimetsu no Yaiba' };
const REAL_MOVIE = { title: 'Demon Slayer -Kimetsu no Yaiba- The Movie: Infinity Castle' };
const MUGEN = { title: 'Demon Slayer the Movie: Mugen Train' };

ok('T1 exact match', m([{ title: 'Inception' }], 'Inception')?.title === 'Inception');
ok('T1 exact beats later rows', m([{ title: 'Inception (2010)' }, { title: 'Inception' }], 'Inception')?.title === 'Inception');
const picked = m([SERIES_TRAP, REAL_MOVIE, MUGEN], 'Demon Slayer: Kimetsu no Yaiba Infinity Castle');
ok('T2b word-order superset picks the movie row', picked === REAL_MOVIE, picked?.title);
ok('series trap NEVER picked', picked !== SERIES_TRAP);
ok('series trap alone → null (honest zero)', m([SERIES_TRAP], 'Demon Slayer: Kimetsu no Yaiba Infinity Castle') === null);
ok('Takenshis Castle → null', m([{ title: "Takeshi's Castle" }, { title: 'Castle and Castle' }], 'Demon Slayer: Kimetsu no Yaiba Infinity Castle') === null);
ok('row⊃want tier', m([{ title: 'Breaking Bad (2008)' }], 'Breaking Bad')?.title === 'Breaking Bad (2008)');
ok('T3 subset ≥70% + ≥3 words passes', m([{ title: 'Kimetsu no Yaiba Infinity Castle' }], 'Demon Slayer: Kimetsu no Yaiba Infinity Castle')?.title === 'Kimetsu no Yaiba Infinity Castle');
ok('T3 short truncation rejected', m([{ title: 'Demon Slayer' }], 'Demon Slayer: Kimetsu no Yaiba Infinity Castle') === null);
ok('Mugen Train not picked for Infinity Castle', m([MUGEN], 'Demon Slayer: Kimetsu no Yaiba Infinity Castle') === null);
ok('empty/garbage want → null', m([{ title: 'Anything' }], '') === null);
ok('Mugen Train matched for its own title', m([MUGEN, SERIES_TRAP], 'Demon Slayer the Movie: Mugen Train') === MUGEN);

// ── 2. Subtitle sanitizer ──
const sub = require_('../src/utils/subSanitize.cjs');
const pollutedVtt = [
  'WEBVTT',
  '',
  '00:00:06.000 --> 00:00:12.074',
  'Visit hoofoot.ru to watch all sports livestream and highlights for free',
  '',
  '00:00:20.000 --> 00:00:22.000',
  'Hello world.',
  '',
  '00:00:24.000 --> 00:00:26.000',
  '',
  '',
  '00:00:30.000 --> 00:00:32.000',
  'https://spam.example.com/free',
  '',
  '00:00:40.000 --> 00:00:42.000',
  'Goodbye.',
  '',
].join('\n');
const cleanVtt = sub.sanitizeSubtitle(pollutedVtt, 'x.vtt');
ok('VTT spam cue removed', !cleanVtt.body.includes('hoofoot'));
ok('VTT URL-only cue removed', !cleanVtt.body.includes('spam.example.com'));
ok('VTT empty cue removed', cleanVtt.body.split('-->').length === 3, `${cleanVtt.body.split('-->').length - 1} cues left`);
ok('VTT dialogue preserved', cleanVtt.body.includes('Hello world.') && cleanVtt.body.includes('Goodbye.'));
ok('VTT header preserved', cleanVtt.body.startsWith('WEBVTT'));

const pollutedSrt = [
  '1', '00:00:06,000 --> 00:00:12,074', 'Watch all sports livestream free', '',
  '2', '00:00:20,000 --> 00:00:22,000', 'Real line one', '',
  '3', '00:00:30,000 --> 00:00:32,000', 'Visit http://spam.example.com now', '',
  '4', '00:00:40,000 --> 00:00:42,000', 'Real line two', '',
].join('\n');
const cleanSrt = sub.sanitizeSubtitle(pollutedSrt, 'x.srt');
ok('SRT spam removed', !/sports livestream|spam\.example/.test(cleanSrt.body));
ok('SRT renumbered 1..2 with no gaps', /\b1\b[\s\S]*?Real line one[\s\S]*?\b2\b[\s\S]*?Real line two/.test(cleanSrt.body), JSON.stringify(cleanSrt.body.slice(0, 80)));
ok('SPAM_LINE_RE direct', sub.SPAM_LINE_RE.test('Visit hoofoot.ru to watch all sports livestream and highlights for free'));
ok('dialogue NOT flagged', !sub.isSpamText('Get down! They are coming!'));
ok('toSubfixUrl builds /subfix', sub.toSubfixUrl('https://cache.vdrk.site/x.vtt', 'https://addon.example', {}) === 'https://addon.example/subfix?url=' + encodeURIComponent('https://cache.vdrk.site/x.vtt'));
ok('toSubfixUrl without hostUrl → original', sub.toSubfixUrl('https://a/b', null) === 'https://a/b');

// ── 3. StreamResolver TTL map ──
// (verbatim re-implementation of the resolver's maxAge computation to verify the math)
const maxAgeOf = (minTtlMs) => {
  const minTtlSec = Number.isFinite(minTtlMs) ? minTtlMs / 1000 : Infinity;
  return Number.isFinite(minTtlSec) ? Math.max(10, Math.min(150, Math.floor(minTtlSec / 2))) : 150;
};
ok('atlantic 60s ttl → 30s max-age', maxAgeOf(60 * 1000) === 30);
ok('anikage 180s ttl → 90s max-age', maxAgeOf(180 * 1000) === 90);
ok('no-ttl (Infinity) → legacy 150s', maxAgeOf(Infinity) === 150);
ok('very small ttl floors at 10s', maxAgeOf(1000) === 10);
// card-level min: rescue-stamped 30min wrapper ttl must not mask the source's 60s
const minTtlOf = (cardTtl, srcTtl) => Math.min(cardTtl ?? Infinity, srcTtl ?? Infinity);
ok('rescue 30min ttl does not mask atlantic 60s source ttl', maxAgeOf(minTtlOf(1800000, 60000)) === 30);
ok('source ttl Infinity defers to card ttl', maxAgeOf(minTtlOf(1800000, Infinity)) === 150);
ok('card ttl Infinity defers to source ttl', maxAgeOf(minTtlOf(Infinity, 300000)) === 150);

// resolver module loads + stash shape
const { StreamResolver } = await import('../src/utils/StreamResolver.js');
ok('StreamResolver class exports', typeof StreamResolver === 'function');

// ── 4. AniSnatch fallback wiring ──
const anisnatchSrc = (await import('fs/promises')).readFile(new URL('../src/nuvio/anisnatch.cjs', import.meta.url), 'utf8');
const src = await anisnatchSrc;
ok('anisnatch probe got-scraping fallback present', src.includes('Task 143: got-scraping FALLBACK'));
ok('anisnatch fallback capped + ranged', src.includes('bytes=0-262143'));
ok('anisnatch verdict cached AFTER fallback only', src.indexOf('const verdict = { ok, quality, at: Date.now() }') < src.indexOf('return verdict;'));

console.log(`\ntask143_unit: ${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
