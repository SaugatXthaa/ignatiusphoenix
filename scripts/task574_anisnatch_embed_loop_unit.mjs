// Task 574 — anisnatch embed-layer re-solve loop: OFFLINE fixture unit.
// Owner ask: "do deeper embed-layer extraction for SnatchCDN/Vidwish/Megaplay
// iframes." MEASURED LIVE (2026-11-16, sandbox): the v1.4.8 gate re-challenges
// STOCHASTICALLY per render — one verified solve held 133s+ across DIFFERENT
// provider pages (binding probe) yet whole soft-sub categories (Vidwish,
// Megaplay) still caught fresh 9016B challenge shells mid-burst; the Task-573
// resolver's SINGLE post-solve re-fetch then shipped honest zeros for those
// providers (the /debug signature: 'video challenge verified' + 0 cards from
// 0 resolutions in ~2s — every worker's re-fetch re-challenged and nulled).
// FIX: bounded re-solve loop in resolveServerSourceFresh (3 fetch attempts,
// max 2 forced solves) + force flag on solveVideoChallenge that bypasses ONLY
// the 30s success-cooldown — the 90s fail-backoff and the single-flight
// dedupe still gate every real POST (rate-law intact).
//
// Everything here runs OFFLINE against the Task-573 live fixtures — no
// network, no POSTs.

import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const mod = require(join(__dirname, '..', 'src', 'nuvio', 'anisnatch.cjs'));
const { challengeGateDecision, isVideoChallenge } = mod._internals;

const FIXTURES = join(__dirname, 'task573_fixtures');
const challengeHtml = readFileSync(join(FIXTURES, 'challenge_page.html'), 'utf8');
const playerHtml = readFileSync(join(FIXTURES, 'player_iframe_page.html'), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ok ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}

const COOLDOWN = 30 * 1000, FAIL_MS = 90 * 1000, NOW = 1_000_000_000;

// ── ① pure rate-law decision (challengeGateDecision) ────────────────────────
console.log('① challengeGateDecision rate-law');
ok('fresh state → solve', challengeGateDecision(NOW, 0, 0, false) === 'solve');
ok('success-cooldown + not forced → verified (true)', challengeGateDecision(NOW, NOW - 1000, 0, false) === true);
ok('success-cooldown EXPIRED → solve', challengeGateDecision(NOW, NOW - COOLDOWN - 1, 0, false) === 'solve');
ok('fail-backoff → false (blocks solve)', challengeGateDecision(NOW, 0, NOW - 1000, false) === false);
ok('fail-backoff wins over force (rate-law intact)', challengeGateDecision(NOW, 0, NOW - 1000, true) === false);
ok('fail-backoff wins over force even with fresh ok', challengeGateDecision(NOW, NOW - 1000, NOW - 1000, true) === false);
ok('force bypasses the success-cooldown → solve', challengeGateDecision(NOW, NOW - 1000, 0, true) === 'solve');
ok('stale fail (>90s) no longer blocks', challengeGateDecision(NOW, 0, NOW - FAIL_MS - 1, false) === 'solve');
ok('boundary: exactly at cooldown edge → solve', challengeGateDecision(NOW, NOW - COOLDOWN, 0, false) === 'solve');
ok('boundary: exactly at fail edge → solve', challengeGateDecision(NOW, 0, NOW - FAIL_MS, false) === 'solve');

// ── ② the re-solve loop shape in resolveServerSourceFresh ───────────────────
console.log('② resolveServerSourceFresh loop shape (source law)');
const src = readFileSync(join(__dirname, '..', 'src', 'nuvio', 'anisnatch.cjs'), 'utf8');
ok('bounded loop present (3 attempts)', /attempt < 3 && page\.status === 200 && isVideoChallenge\(page\.body\)/.test(src));
ok('attempts after the first are FORCED solves', /force: attempt > 0/.test(src));
ok('failed solve breaks to the honest zero', /if \(!solved\) break;/.test(src));
ok('loop re-fetches after every solve', src.includes("page = await fetchWithReferer(BASE + '/video/' + sourcePath, pageRef);"));
ok('resolve hook still rides the challenge gate', src.includes('isVideoChallenge(page.body)'));
ok('solveVideoChallenge accepts force', /solveVideoChallenge\(challengeHtml, \{[^}]*force = false/.test(src));
ok('gate decision wired into solveVideoChallenge', /challengeGateDecision\(Date\.now\(\), _challengeLastOk, _challengeLastFail, force\)/.test(src));
ok('ALWAYS-on resolve census wired (zero-must-explain law)', /resolve census: jobs=/.test(src) && /censusReset\(\)/.test(src));
ok('census counts pageDead + noBlob classes', /_resolveCensus\.pageDead\+\+/.test(src) && /_resolveCensus\.noBlob\+\+/.test(src));

// ── ③ challenge detection unchanged (Task-573 floor) ────────────────────────
console.log('③ isVideoChallenge floor');
ok('challenge fixture still detected', isVideoChallenge(challengeHtml) === true);
ok('player page still rejected', isVideoChallenge(playerHtml) === false);

// ── ④ adapter surface intact ────────────────────────────────────────────────
console.log('④ adapter surface');
ok('getStreams export intact', typeof mod.getStreams === 'function');
ok('matchAnime export intact', typeof mod.matchAnime === 'function');
ok('getSession export intact', typeof mod.getSession === 'function');
ok('runChallengeInVM still exported (task573 unit deps)', typeof mod._internals.runChallengeInVM === 'function');
ok('challengeGateDecision exported', typeof mod._internals.challengeGateDecision === 'function');

console.log(`\ntask574_anisnatch_embed_loop_unit: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
