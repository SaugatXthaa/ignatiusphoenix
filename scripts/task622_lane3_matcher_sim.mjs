// Task 622 — LANE 3ii: offline matcher sim (uses the REAL provider code).
// Explains why "Breaking Bad" → "The Bad Guys: Breaking In" (score 0.8) passes
// the 0.35 gate, and proves the minimal guard kills it without regressions on
// the measured-good pairs.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const mod = require_('../src/nuvio/animesalt.cjs');

const cases = [
  // [resultTitle, query, expectPassNow, expectPassWithGuard]
  ['The Bad Guys: Breaking In', 'Breaking Bad', true, false],   // the wrong match
  ['Breaking Bad', 'Breaking Bad', true, true],                 // exact (if the site had it)
  ['One Piece', 'One Piece', true, true],
  ['One Piece Live Action', 'One Piece', true, true],           // tightness already handles
  ['Frieren: Beyond Journey\'s End', 'Frieren', true, true],    // containment superstring
  ['Demon Slayer', 'Demon Slayer: Kimetsu no Yaiba', true, true], // result ⊆ target (substring)
  ['Solo Leveling', 'Solo Leveling Season 2', true, true],
  ['Spy x Family', 'SPY x FAMILY', true, true],
  ['Jujutsu Kaisen 2nd Season', 'Jujutsu Kaisen', true, true],
];

function normTarget(t) { return String(t || '').toLowerCase().replace(/\b(the|a|an)\b/g, '').replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim(); }

function currentScore(resultTitle, target, isSeries) {
  return mod.scoreSearchResult(resultTitle, target, isSeries) + mod.scoreClassBonus('https://animesalt.cx/series/x/', isSeries);
}

// PROPOSED GUARD (minimal, additive): when the target has ≥2 tokens and the
// normalized result is neither a substring nor a superstring of the normalized
// target, cap the score below the 0.35 gate (token-swap coverage must not win).
function guardedScore(resultTitle, target, isSeries) {
  let s = currentScore(resultTitle, target, isSeries);
  const rt = normTarget(resultTitle), tt = normTarget(target);
  const contained = rt.includes(tt) || tt.includes(rt);
  const multi = tt.split(' ').filter(Boolean).length >= 2;
  if (!contained && multi) s = Math.min(s, 0.3);
  return s;
}

console.log('case (isSeries, class bonus +0.1 included)'.padEnd(64), 'current', 'guarded');
for (const [res, q, , ] of cases) {
  const c = currentScore(res, q, true);
  const g = guardedScore(res, q, true);
  const verdict = (s) => s >= 0.35 ? 'PASS' : 'REFUSE';
  console.log(`  "${res.slice(0, 34)}".pad vs "${q.slice(0, 26)}"` .padEnd(66), verdict(c).padEnd(7), `(${c.toFixed(2)})`, verdict(g).padEnd(7), `(${g.toFixed(2)})`);
}

// the exact failing chain: what the lane logged
console.log('\nlane reproduction: query="Breaking Bad" S5E1 →');
console.log('  1 card parses, scores 0.80 ≥ 0.35 → pool[0] = /series/the-bad-guys-breaking-in/');
console.log('  resolveEpisodeUrl(seriesUrl,5,1) → no 5x1 episode page → honest zero (after crawling the WRONG series)');
