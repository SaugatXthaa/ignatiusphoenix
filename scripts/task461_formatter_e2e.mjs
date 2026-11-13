// Task 461 — formatter END-TO-END verification (real engine, real shapes).
// [A] double-year: {stream.title} ({stream.year}) renders ONE year
// [B] specialTags + editions reach the formatter (default-on posture)
// [C] enrichMeta parses releaseName properly (the real-world shape)
// Task 549 re-aim: the badge [C]/[E] sections retired with the whole
// addon-side badge channel ({stream.badges}/{stream.badgeList} tokens + the
// badgeEngine removed by the owner's order) — see task549_badge_removal_unit.
import { createRequire } from 'module';
const req = createRequire(import.meta.url);
const ROOT = '/home/z/my-project/phoenix-analysis';

const { enrichMeta } = await import(`${ROOT}/src/utils/StreamResolver.js`);
const { toParsedStream, toUserData, toFormatterContext, CustomFormatter } =
  await import(`${ROOT}/src/utils/aioformatter/index.js`);

let fails = 0;
const t = (name, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) fails++;
};

// The REAL enrichMeta input shape: sources set meta.title (curated) and
// meta.releaseName (raw release filename) — the Task-118 dual-channel.
const RELEASE = 'Moana.2026.2160p.UHD.BluRay.Remux.HDR.HEVC.TrueHD.7.1.Atmos.PROPER.REPACK.Directors.Cut.IMAX.Enhanced.Hybrid.Open.Matte-GROUP';
const urlResult = {
  url: new URL('https://b6a3a2c1584bbac49ae84a20efcae68e.r2.cloudflarestorage.com/hub/4c21942f44'),
  title: RELEASE,
  name: 'Full URL',
  meta: {
    sourceId: 'fourkhdhubone',
    sourceLabel: '4KHDHub',
    title: 'Moana (2026)',
    releaseName: RELEASE,
    height: 2160,
    year: 2026,
  },
  format: 'mp4',
};
enrichMeta(urlResult);
const meta = urlResult.meta;
console.log('meta.specialTags:', JSON.stringify(meta.specialTags));
console.log('meta.editions  :', JSON.stringify(meta.editions));

t('NO badgeList key (Task 549 removal law)', meta.badgeList == null, meta.badgeList);
t('NO badges key (Task 549 removal law)', meta.badges == null, meta.badges);
t('specialTags parsed (enrichMeta §8c)', typeof meta.specialTags === 'string' && meta.specialTags.length > 0, JSON.stringify(meta.specialTags));
t('DC parsed from dot-separated release (Task-461 fix)', /(^|,\s*)DC(\s*,|$)/.test(meta.specialTags), JSON.stringify(meta.specialTags));
t('IMAX Enhanced (not plain IMAX) on dot release (Task-461 fix)', /IMAX Enhanced/.test(meta.specialTags), JSON.stringify(meta.specialTags));
t('editions filled from edition-class tags', meta.editions != null && String(meta.editions).length > 0, JSON.stringify(meta.editions));

// [A][B] through the REAL engine with the exact resolver call shape
const ud = toUserData({ config: {}, addonName: 'PhoeniX' });
const tplName = '{stream.title} ({stream.year})';
const tplDesc = '{stream.specialTags} | {stream.editions}';
const fctx = toFormatterContext({ name: 'Moana', year: '2026' }, { userData: ud, addonName: 'PhoeniX', requestType: 'movie', requestId: 'tt27419466' });
const parsed = toParsedStream(meta, {
  url: urlResult.url.href,
  addonName: 'PhoeniX',
  addon: { name: 'PhoeniX', presetId: 'phoenix', manifestUrl: 'https://x/manifest.json' },
  config: {},
  serverIdentity: null,
});
console.log('parsedFile.title:', JSON.stringify(parsed.parsedFile?.title), '| parsedFile.year:', JSON.stringify(parsed.parsedFile?.year));
const out = new CustomFormatter(tplName, tplDesc, fctx).format(parsed);
console.log('rendered name :', out.name);
console.log('rendered desc :', out.description);

t('[A] {stream.title} ({stream.year}) renders exactly ONE year', (out.name.match(/\b2026\b/g) || []).length === 1, `"${out.name}"`);
t('[A] agreeing trailing year stripped from title', out.name === 'Moana (2026)', `"${out.name}"`);
t('[B] {stream.specialTags} rendered', /PROPER|REPACK|IMAX/i.test(out.description));
t('[B] {stream.editions} rendered', /Director/i.test(out.description), out.description);
t('no invalid_expression markers', !/invalid_expression|invalid/i.test(out.name + out.description));

console.log(fails === 0 ? '\nALL GREEN' : `\n${fails} FAIL`);
process.exit(fails === 0 ? 0 : 1);
