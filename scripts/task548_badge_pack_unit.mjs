#!/usr/bin/env node
// Task 548 — the owner's no-hardcode badge law (owner: "Don't hardcode the gist
// badges, and any badges, only make it adopt the users own saved and configured
// gist badge from direct nuvio app … faster and quicker without latency … make it
// compatible and supportable with faster and quicker without latency.").
//
// Reference reading that shaped the design (this session, cited in the VERSION
// record): NuvioMobile-Enhanced HEAD 39c956f5 StreamBadgeRules.kt +
// StreamBadgeSettingsRepository.kt (the app imports the user's OWN pack URLs,
// stores them inline, matches in-app over badgeMatchCandidates; the pack shape is
// vendor-open) and AIOStreams transformers/stremio.ts at HEAD (NO badge-pack
// channel — cards are formatter text + behaviorHints). The addon's job for badges
// is the {stream.badges}/{stream.badgeList} formatter tokens, now fed by the
// USER'S OWN badge_pack_url — never a hardcoded gist.
//
// Covers (all offline — the egress guard makes loopback URLs honest no-ops):
//   §1 the no-hardcode law: no env + no user pack = zero fetch, no badges
//   §2 the deployment env channel (in-memory seed == the verified fixture)
//   §3 the user-pack channel: cold fail-open + guard law + isolation from env
//   §4 vendor-open compatibility (unknown fields, (?i), isEnabled, new badges)
//   §5 the badge_pack_url normalize law (trim, cap, hasAny, absent → null)
//   §6 the enrichMeta opts threading (user pack first, env second, void last)
//
// Run: node scripts/task548_badge_pack_unit.mjs
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { enrichMeta } from '../src/utils/StreamResolver.js';
import * as badgeEngine from '../src/utils/badgeEngine.cjs';

const req = createRequire(import.meta.url);
let pass = 0, fail = 0;
const ok = (name, cond, got) => {
  if (cond) { pass++; console.log('ok    ' + name); }
  else { fail++; console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got)?.slice(0, 240) + ')' : '')); }
};
const section = (s) => console.log(`\n${s}`);
const norm = req('../src/utils/addonConfig.cjs');

section('§1 the no-hardcode law — a bare engine invents nothing');
const bareInfo = badgeEngine.badgeEngineInfo();
ok('bare boot: no singleton pack loaded', bareInfo.loaded === false, bareInfo);
ok('bare boot: zero user packs cached', bareInfo.userPacks === 0, bareInfo);
const ensured = await badgeEngine.ensureBadgeConfig(undefined);
ok('ensureBadgeConfig(no env url) resolves null honestly (no fetch, no throw)', ensured === null || ensured === undefined, ensured);
ok('matchBadges on a bare engine = null (fail-open)', badgeEngine.matchBadges('Movie.2026.1080p.PROPER.WEB-DL') === null);
badgeEngine.warmUserPack('not a url');
badgeEngine.warmUserPack('http://192.168.1.5/pack.json');
badgeEngine.warmUserPack('https://127.0.0.1:1/pack.json'); // loopback — egress guard
ok('warmUserPack rejects junk/private/loopback URLs (no cache entries, no fetch)', badgeEngine.badgeEngineInfo().userPacks === 0, badgeEngine.badgeEngineInfo());

section('§2 the deployment env channel (deterministic fixture seed)');
const fixture = req('../scripts/fixtures/owner_badges_gist_task509.json');
const seeded = badgeEngine.loadBadgeConfig(fixture, 'task548-fixture');
ok('loadBadgeConfig seeds the singleton (221 filters / 10 groups)', seeded && seeded.filters.length === 221 && seeded.groups.length === 10, seeded && { f: seeded.filters.length, g: seeded.groups.length });
ok('matchBadges lights PROPER from the env channel', (badgeEngine.matchBadges('Movie.2026.1080p.PROPER.WEB-DL') || []).includes('PROPER'));
ok('matchBadges lights the audio class (ch-71 via Atmos 7.1)', (badgeEngine.matchBadges('Movie.2026.TrueHD.Atmos.7.1.BluRay') || []).includes('7.1'));

section('§3 the user-pack channel — cold fail-open, guard law, isolation');
const userUrl = 'https://127.0.0.1:1/pack.json'; // valid-shape, guarded → zero network
ok('matchBadgesFor on a cold user pack = null (badgeless THIS card, zero cost)', badgeEngine.matchBadgesFor(userUrl, 'Movie.2026.1080p.PROPER.WEB-DL') === null);
ok('the guarded URL never created a cache entry (no fetch attempted)', badgeEngine.badgeEngineInfo().userPacks === 0, badgeEngine.badgeEngineInfo());
ok('per-URL isolation: an unknown pack URL never leaks the env singleton', badgeEngine.matchBadgesFor('https://127.0.0.1:1/other.json', 'PROPER') === null);

section('§4 vendor-open compatibility — any new badge compiles and lights');
const probe = badgeEngine.compileBadgeConfig({
  groups: [{ id: 'g1', name: 'Custom' }],
  filters: [
    { id: 'n1', groupId: 'g1', name: 'MYNEWBADGE', pattern: '(?i)brand[._-]?new[._-]?codec', tagStyle: 'filled', someFutureField: { nested: true } },
    { id: 'n2', groupId: 'g1', name: 'DISABLED', pattern: '(?i)never', isEnabled: false },
    { id: 'n3', groupId: 'g1', name: 'BROKEN', pattern: '(?i)a[\\-/b' },
  ],
}, 'vendor-open-probe');
ok('unknown filter fields ignored, (?i) translated, pack compiles', probe && probe.filters.length === 1 && probe.dropped === 1, probe && { f: probe.filters.length, d: probe.dropped });
const probeEngine = badgeEngine.loadBadgeConfig({
  groups: [{ id: 'g1', name: 'Custom' }],
  filters: [{ id: 'n1', groupId: 'g1', name: 'MYNEWBADGE', pattern: '(?i)brand[._-]?new[._-]?codec' }],
}, 'vendor-open-live');
ok('a pack of ALL-NEW badges lights through matchBadges', (badgeEngine.matchBadges('Show.2026.Brand.New.Codec.1080p') || []).includes('MYNEWBADGE'));
ok('the seed returns the compiled shape', probeEngine && probeEngine.filters[0].name === 'MYNEWBADGE');

section('§5 the badge_pack_url normalize law');
const n1 = norm.normalizeConfig({ badge_pack_url: '  https://gist.githubusercontent.com/x/y/raw/Pack.json  ' });
ok('badge_pack_url trims and lands on badgePackUrl', n1.badgePackUrl === 'https://gist.githubusercontent.com/x/y/raw/Pack.json', n1.badgePackUrl);
ok('its presence marks hasAny', n1.hasAny === true);
const n2 = norm.normalizeConfig({});
ok('absent key → null (fail-open, never a hardcode)', n2.badgePackUrl === null && n2.hasAny === false);
const n3 = norm.normalizeConfig({ badge_pack_url: 'https://a.b/'.padEnd(520, 'x') });
ok('overlong URL capped at 500', n3.badgePackUrl.length === 500, n3.badgePackUrl.length);
const n4 = norm.normalizeConfig({ badge_pack_url: '   ' });
ok('blank URL → null (not hasAny)', n4.badgePackUrl === null && n4.hasAny === false);

section('§6 the enrichMeta opts threading — user first, env second, void last');
const mk = (title) => ({ url: new URL('https://x.example/f.mkv'), format: 1, meta: { title, releaseName: title } });
// user pack configured but COLD → badgeless THIS round (never silently falls back to env)
const m1 = enrichMeta(mk('Movie.2026.1080p.PROPER.WEB-DL'), { badgePackUrl: userUrl }).meta;
ok('cold user pack → no badgeList (isolation, no env leak)', m1.badgeList == null && m1.badges == null, m1.badgeList);
// restore the fixture singleton (§4 replaced it with the one-filter probe) BEFORE the env test
badgeEngine.loadBadgeConfig(fixture, 'task548-fixture');
// no user pack → the deployment env channel still works
const m2 = enrichMeta(mk('Movie.2026.1080p.PROPER.WEB-DL')).meta;
ok('no user pack → env channel lights PROPER', (m2.badgeList || []).includes('PROPER'), m2.badgeList);
const m3 = enrichMeta(mk('Movie.2026.TrueHD.Atmos.7.1.BluRay')).meta;
ok('singleton restored — env channel lights the audio class again', (m3.badgeList || []).includes('7.1'), m3.badgeList);

console.log(`\n${pass} ok, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
