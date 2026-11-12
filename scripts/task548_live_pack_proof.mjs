#!/usr/bin/env node
// Task 548 live-chain proof (one-off, not part of the battery): the USER'S OWN
// pack URL — the owner's new corrected gist — through the real engine chain:
// warmUserPack → background fetch → compile → matchBadgesFor lights DIR CUT +
// the audio class. Proves the fetch path the offline unit deliberately guards.
import * as badgeEngine from '../src/utils/badgeEngine.cjs';

const url = 'https://gist.githubusercontent.com/SaugatXthaa/be28afd5aa30606fb662545dc3cb3f37/raw/Badges-AIO-B&W(New&Less).json';
let pass = 0, fail = 0;
const ok = (n, c, g) => { if (c) { pass++; console.log('ok    ' + n); } else { fail++; console.log('FAIL  ' + n + '  (got: ' + JSON.stringify(g) + ')'); } };

badgeEngine.warmUserPack(url);
let compiled = null;
for (let i = 0; i < 40 && !compiled; i++) {
  await new Promise((r) => setTimeout(r, 500));
  compiled = badgeEngine.matchBadgesFor(url, 'Movie.2026.1080p.Directors.Cut.WEB-DL.DDP5.1.H.264');
}
ok('live user pack fetched + compiled + matched (DIR CUT lights)', (compiled || []).includes('DIR CUT'), compiled);
const audio = badgeEngine.matchBadgesFor(url, 'Movie.2026.TrueHD.Atmos.7.1.BluRay') || [];
ok('live user pack lights the 7.1 channel', audio.includes('7.1'), audio);
const info = badgeEngine.badgeEngineInfo();
ok('user pack cached (1 loaded)', info.userPacks === 1 && info.userPacksLoaded === 1, info);
console.log(`\n${pass} ok, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
