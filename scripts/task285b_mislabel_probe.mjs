// Task 285b: the r20 language-mislabel regression probe.
// Evidence title Mutiny (tt32338669) — natsuki's langCode field used to label
// Arabic/Korean/Portuguese rows "English". The fix trusts the `language` NAME
// first. This probe asks the LIVE engine for en primary + ar/ko secondary and
// asserts: (a) tracks exist for ar and ko, (b) NO non-en track carries an
// English langName/label, (c) dual pairs exist with honest names.
import { fetchProviderSubtitles } from '../src/utils/subtitleProviders.js';
import { Fetcher } from '../src/utils/Fetcher.js';

const fetcher = new Fetcher(console);
const PASS = []; const FAIL = [];
const ck = (name, cond) => (cond ? PASS : FAIL).push(name);

const out = await fetchProviderSubtitles(fetcher, { hostUrl: 'http://127.0.0.1:6900' }, {
  imdbId: 'tt32338669',
  type: 'movie',
  hostUrl: 'http://127.0.0.1:6900',
  syncId: 'task285b-mislabel-probe',
  primaryLangs: ['en'],
  secondaryLangs: ['ar', 'ko'],
  dual: true,
  keys: {},
  keysDisabled: true,
});
const tracks = out.tracks || [];
console.log(`logs:`, out.logs.slice(-6).join(' | '));
console.log(`total tracks: ${tracks.length}`);
const byLang = {};
for (const t of tracks) (byLang[t.lang] ||= []).push(t);
console.log('langs:', Object.fromEntries(Object.entries(byLang).map(([k, v]) => [k, v.length])));

ck('ar tracks exist', (byLang.ar || []).length > 0);
ck('ko tracks exist', (byLang.ko || []).length > 0);
// (b) no mislabeled SINGLE non-English track. Dual tracks legitimately name
// both languages ("English + Arabic") — only singles can mislabel.
const mislabeled = tracks.filter((t) => !t.dual && t.lang !== 'en' && /english/i.test(String(t.langName || '') + String(t.label || '')));
ck(`no ar/ko track labeled English (${mislabeled.length} offenders)`, mislabeled.length === 0);
for (const t of mislabeled.slice(0, 5)) console.log('  OFFENDER:', t.lang, t.langName, t.label);
// (c) honest names
const arRow = (byLang.ar || [])[0];
const koRow = (byLang.ko || [])[0];
if (arRow) console.log('ar sample:', arRow.langName, '|', arRow.label);
if (koRow) console.log('ko sample:', koRow.langName, '|', koRow.label);
ck('ar track name mentions Arabic', !arRow || /arabic|العربية/i.test(`${arRow.langName} ${arRow.label}`));
ck('ko track name mentions Korean', !koRow || /korean|한국어/i.test(`${koRow.langName} ${koRow.label}`));
// (d) dual pairs listed
const duals = tracks.filter((t) => t.dual);
console.log(`dual tracks: ${duals.length}`, duals.slice(0, 3).map((d) => d.label));
ck('dual pairs listed', duals.length > 0);

console.log(`\nRESULT: ${PASS.length} pass / ${FAIL.length} fail`);
FAIL.forEach((f) => console.log('FAIL:', f));
process.exit(FAIL.length ? 1 : 0);
