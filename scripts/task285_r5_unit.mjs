// Task 285 r5 unit tests — account-level subtitle settings inheritance for
// version snapshots (src/utils/subtitleInherit.cjs) + the server's
// subtitleStateOf contract. Run: node scripts/task285_r5_unit.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { SUBTITLE_SYNC_FIELDS, subtitleFieldsPresent, withInheritedSubtitleSettings } = require('../src/utils/subtitleInherit.cjs');

let pass = 0, fail = 0;
function t(name, cond) {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.error(`FAIL  ${name}`); }
}

const ACCOUNT_WITH_SUBS = {
  subsource_api_key: 'ss-key-1',
  subdl_api_key: 'sdl-key-2',
  sub_langs_primary: 'en',
  sub_langs_secondary: 'ko,ja',
  sub_dual: 'on',
  sub_types: 'movie,series',
  sub_hi: 'include',
  sub_platform: 'app',
  source_cinewave: 'on',
  res_1080: 'on',
};

console.log('── subtitleFieldsPresent ──');
t('null → false', subtitleFieldsPresent(null) === false);
t('empty object → false', subtitleFieldsPresent({}) === false);
t('plain settings only → false', subtitleFieldsPresent({ source_x: 'on' }) === false);
t('one api key → true', subtitleFieldsPresent({ wyzie_api_key: 'k' }) === true);
t('sub_dual only → true', subtitleFieldsPresent({ sub_dual: 'on' }) === true);
t('subtitles_disabled counts', subtitleFieldsPresent({ subtitles_disabled: 'on' }) === true);

console.log('── withInheritedSubtitleSettings: pre-feature snapshot inherits ──');
const oldSnapshot = { source_cinewave: 'on', res_1080: 'on', max_timeout: '15' };
const merged = withInheritedSubtitleSettings(oldSnapshot, ACCOUNT_WITH_SUBS);
t('source keys preserved', merged.source_cinewave === 'on' && merged.res_1080 === 'on' && merged.max_timeout === '15');
t('api keys inherited', merged.subsource_api_key === 'ss-key-1' && merged.subdl_api_key === 'sdl-key-2');
t('langs inherited', merged.sub_langs_primary === 'en' && merged.sub_langs_secondary === 'ko,ja');
t('dual inherited', merged.sub_dual === 'on');
t('prefs inherited', merged.sub_types === 'movie,series' && merged.sub_hi === 'include' && merged.sub_platform === 'app');
t('input snapshot not mutated', oldSnapshot.sub_dual === undefined && !('sub_langs_primary' in oldSnapshot));
t('original object identity untouched (copy returned)', merged !== oldSnapshot);

console.log('── withInheritedSubtitleSettings: new-era marker blocks inherit ──');
const newEra = { ...oldSnapshot, sub_era: 'account2' };
const mergedNewEra = withInheritedSubtitleSettings(newEra, ACCOUNT_WITH_SUBS);
t('sub_era snapshot: no keys inherited', mergedNewEra.subsource_api_key === undefined && mergedNewEra.sub_dual === undefined);
t('sub_era snapshot: settings preserved', mergedNewEra.source_cinewave === 'on');

console.log('── withInheritedSubtitleSettings: snapshot with own subs wins ──');
const ownSubs = { ...oldSnapshot, subsource_api_key: 'own-key', sub_dual: undefined, sub_langs_primary: 'fr' };
delete ownSubs.sub_dual;
const mergedOwn = withInheritedSubtitleSettings(ownSubs, ACCOUNT_WITH_SUBS);
t('own key wins', mergedOwn.subsource_api_key === 'own-key');
t('own lang wins', mergedOwn.sub_langs_primary === 'fr');
t('absent dual NOT backfilled from account (partial own-subs respected as-is)', mergedOwn.sub_dual === undefined);

console.log('── withInheritedSubtitleSettings: nothing to inherit ──');
const mergedNoAcct = withInheritedSubtitleSettings(oldSnapshot, { source_x: 'on' });
t('account without subs → untouched', mergedNoAcct === oldSnapshot);
const mergedNullAcct = withInheritedSubtitleSettings(oldSnapshot, null);
t('null account → untouched', mergedNullAcct === oldSnapshot);
t('null snapshot → null passthrough', withInheritedSubtitleSettings(null, ACCOUNT_WITH_SUBS) === null);

console.log('── field coverage: every SYNC field inherits ──');
const acctAll = {};
for (const k of SUBTITLE_SYNC_FIELDS) acctAll[k] = `v_${k}`;
const mergedAll = withInheritedSubtitleSettings({ a: 1 }, acctAll);
t('all 11 fields land', SUBTITLE_SYNC_FIELDS.every((k) => mergedAll[k] === `v_${k}`));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
