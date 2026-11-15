// Task 573 — anisnatch v1.4.8 /video/ challenge: OFFLINE fixture unit.
// Owner order: "dive-reverse anisnatch's v1.4.8 protocol … Only add if it
// works … don't break anything." Every vector below runs against REAL
// upstream artifacts captured live from anisnatch.cz (build session.js
// v111601 + the 9016B 'Wait a moment…' challenge page) — no network.
//
// Proven here (offline):
//   ① isVideoChallenge accepts the real challenge shell, rejects player
//     pages / empty / oversized bodies (the resolve-hook gate).
//   ② runChallengeInVM executes the site's OWN session.js + challenge script
//     in the isolated sandbox and captures the exact verification payload the
//     site wants to POST — challenge GUID resolved by the site's own table
//     rotation, snatch fingerprint ≥ 50 fields, extra carrying the api/init
//     snatchToken + animeID + iframe frame flags.
//   ③ Malformed/tampered inputs fail CLOSED (no payload, thrown error).

import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const mod = require(join(__dirname, '..', 'src', 'nuvio', 'anisnatch.cjs'));
const { isVideoChallenge, runChallengeInVM } = mod._internals;

const FIXTURES = join(__dirname, 'task573_fixtures');
const challengeHtml = readFileSync(join(FIXTURES, 'challenge_page.html'), 'utf8');
const sessionJs = readFileSync(join(FIXTURES, 'session_v111601.js'), 'utf8');
const playerHtml = readFileSync(join(FIXTURES, 'player_iframe_page.html'), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ok ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}

// ── ① challenge detection ────────────────────────────────────────────────────
console.log('① isVideoChallenge gate');
ok('challenge fixture detected', isVideoChallenge(challengeHtml) === true);
ok('player page rejected', isVideoChallenge(playerHtml) === false);
ok('empty body rejected', isVideoChallenge(Buffer.alloc(0)) === false);
ok('non-buffer junk rejected', isVideoChallenge('<html>hello</html>') === false);
{
  const huge = challengeHtml + 'x'.repeat(70000);
  ok('oversized body rejected (bomb guard)', isVideoChallenge(huge) === false);
}
ok('challenge marker needs BOTH markers', isVideoChallenge('Wait a moment without script ref') === false);

// ── ② the site's own scripts build the payload in the isolated VM ───────────
console.log('② runChallengeInVM against live fixtures');
{
  const scripts = [...challengeHtml.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const inline = scripts.map((s) => s.trim()).sort((a, b) => b.length - a.length)[0];
  ok('fixture carries an inline challenge script', inline.length > 1000, `${inline.length}B`);
  const TOKEN = 'unittest-token-abcdef0123456789';
  let captured = null, vmError = null;
  try { captured = await runChallengeInVM(sessionJs, inline, { snatchToken: TOKEN, animeId: 52991 }); }
  catch (e) { vmError = e; }
  ok('VM run captured a payload', !!captured && !vmError, vmError ? String(vmError.message) : '');
  if (captured) {
    ok('captured url is the /video/<ts> verification endpoint', /^\/video\/\d+$/.test(captured.url), captured.url);
    ok('captured method is POST', captured.opts.method === 'POST');
    const body = JSON.parse(captured.opts.body);
    ok('payload keys are challenge/snatch/extra', JSON.stringify(Object.keys(body).sort()) === JSON.stringify(['challenge', 'extra', 'snatch']));
    ok('challenge GUID is 32-hex (site resolved its own table)', /^[0-9a-f]{32}$/.test(body.challenge), body.challenge);
    ok('snatch fingerprint is a populated object', body.snatch && typeof body.snatch === 'object' && Object.keys(body.snatch).length >= 50, Object.keys(body.snatch || {}).length + ' fields');
    ok('extra.token === api/init snatchToken', body.extra.token === TOKEN);
    ok('extra.animeID threaded', body.extra.animeID === 52991);
    ok('iframe frame flags (tokenExists/functionExists true)', body.extra.frame && body.extra.frame.tokenExists === true && body.extra.frame.functionExists === true);
    ok('content-type is application/json', (captured.opts.headers || {})['Content-Type'] === 'application/json');
  }
}
{
  // tampered session.js must fail closed
  let threw = false;
  try { await runChallengeInVM('/* garbage, no fingerprint */', 'fetch("/video/1",{body:"x"})', { animeId: 1 }); }
  catch { threw = true; }
  ok('garbage session.js fails closed (throws)', threw);
}
{
  // inline script that never fetches must fail closed
  let threw = false;
  try { await runChallengeInVM(sessionJs, '/* challenge script without a fetch */', { animeId: 1 }); }
  catch { threw = true; }
  ok('fetch-less challenge script fails closed (throws)', threw);
}

// ── ③ adapter surface intact (no accidental lane breakage) ──────────────────
console.log('③ adapter surface');
ok('getStreams export intact', typeof mod.getStreams === 'function');
ok('matchAnime export intact', typeof mod.matchAnime === 'function');
ok('getSession export intact', typeof mod.getSession === 'function');
ok('legacy _internals surface intact (fixture battery deps)', ['decryptResponse', 'encryptPayload', 'buildWireBody', 'parseSourceBlob', 'probeStream', 'decodeConfig'].every((k) => typeof mod._internals[k] === 'function'));
// BASE adopted the canonical .cz home (Task 573; .top 301 breaks POSTs)
const src = readFileSync(join(__dirname, '..', 'src', 'nuvio', 'anisnatch.cjs'), 'utf8');
ok('BASE seeded to anisnatch.cz', src.includes("|| 'https://anisnatch.cz'"));
ok('resolve hook rides the challenge gate', src.includes('isVideoChallenge(page.body)'));

console.log(`\ntask573_anisnatch_challenge_unit: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
