// Task 461 — formatter + badge engine END-TO-END verification (real engine, real shapes).
// [A] double-year: {stream.title} ({stream.year}) renders ONE year
// [B] specialTags + editions reach the formatter (default-on posture)
// [C] badges: {stream.badges}/{stream.badgeList} render the gist's hits
// [D] enrichMeta parses releaseName properly (the real-world shape)
// [E] matchBadges latency: no network on the request path
import { createRequire } from 'module';
const req = createRequire(import.meta.url);
const ROOT = '/home/z/my-project/phoenix-analysis';

const { enrichMeta } = await import(`${ROOT}/src/utils/StreamResolver.js`);
const { toParsedStream, toUserData, toFormatterContext, CustomFormatter } =
  await import(`${ROOT}/src/utils/aioformatter/index.js`);
const be = await import(`${ROOT}/src/utils/badgeEngine.cjs`);

let fails = 0;
const t = (name, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) fails++;
};

// Task 548 re-aim: the hardcoded owner-gist default is GONE — the suite seeds the
// singleton deterministically from the verified Task-509 fixture pack (zero network).
be.loadBadgeConfig(createRequire(import.meta.url)('../scripts/fixtures/owner_badges_gist_task509.json'), 'task461-fixture');
t('badge config loaded (221 filters / 10 groups)', !!be.matchBadges('PROPER')?.length);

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
console.log('meta.badgeList :', JSON.stringify(meta.badgeList));
console.log('meta.badges    :', JSON.stringify(meta.badges));
console.log('meta.specialTags:', JSON.stringify(meta.specialTags));
console.log('meta.editions  :', JSON.stringify(meta.editions));

const bl = meta.badgeList || [];
t('badgeList non-empty (engine live)', bl.length > 0);
t('PROPER tag present', bl.includes('PROPER'));
t('REPACK tag present', bl.includes('REPACK'));
t('DIR CUT tag present (director cut)', bl.includes('DIR CUT'));
t('IMAX Enhanced tag present', bl.includes('IMAX Enhanced'));
t('HYBRID tag present', bl.includes('HYBRID'));
t('OPEN MATTE tag present', bl.includes('OPEN MATTE'));
t('Remux tag present', bl.includes('Remux'));
t('4K tag present', bl.includes('4K'));
t('B&W does NOT false-positive on colour release', !bl.includes('BLACK & WHITE'));
t('specialTags parsed (enrichMeta §8c)', typeof meta.specialTags === 'string' && meta.specialTags.length > 0, JSON.stringify(meta.specialTags));
t('DC parsed from dot-separated release (Task-461 fix)', /(^|,\s*)DC(\s*,|$)/.test(meta.specialTags), JSON.stringify(meta.specialTags));
t('IMAX Enhanced (not plain IMAX) on dot release (Task-461 fix)', /IMAX Enhanced/.test(meta.specialTags), JSON.stringify(meta.specialTags));
t('editions filled from edition-class tags', meta.editions != null && String(meta.editions).length > 0, JSON.stringify(meta.editions));

// [A][B][C] through the REAL engine with the exact resolver call shape
const ud = toUserData({ config: {}, addonName: 'PhoeniX' });
const tplName = '{stream.title} ({stream.year})';
const tplDesc = '{stream.badges} | {stream.specialTags} | {stream.editions}';
const fctx = toFormatterContext({ name: 'Moana', year: '2026' }, { userData: ud, addonName: 'PhoeniX', requestType: 'movie', requestId: 'tt27419466' });
const parsed = toParsedStream(meta, {
  url: urlResult.url.href,
  addonName: 'PhoeniX',
  addon: { name: 'PhoeniX', presetId: 'phoenix', manifestUrl: 'https://x/manifest.json' },
  config: {},
  serverIdentity: null,
});
console.log('parsedFile.title:', JSON.stringify(parsed.parsedFile?.title), '| parsedFile.year:', JSON.stringify(parsed.parsedFile?.year));
console.log('parsedFile.badgeList:', JSON.stringify(parsed.parsedFile?.badgeList));
const out = new CustomFormatter(tplName, tplDesc, fctx).format(parsed);
console.log('rendered name :', out.name);
console.log('rendered desc :', out.description);

t('[A] {stream.title} ({stream.year}) renders exactly ONE year', (out.name.match(/\b2026\b/g) || []).length === 1, `"${out.name}"`);
t('[A] agreeing trailing year stripped from title', out.name === 'Moana (2026)', `"${out.name}"`);
t('[B] {stream.specialTags} rendered', /PROPER|REPACK|IMAX/i.test(out.description));
t('[B] {stream.editions} rendered', /Director/i.test(out.description), out.description);
t('[C] {stream.badges} rendered (gist hits)', /PROPER|Remux|IMAX|HYBRID|4K|7\.1/i.test(out.description));
t('no invalid_expression markers', !/invalid_expression|invalid/i.test(out.name + out.description));

// [E] latency: memoized + fresh, pure-CPU
const t0 = performance.now();
for (let i = 0; i < 200; i++) be.matchBadges(RELEASE);
const memoUs = ((performance.now() - t0) / 200) * 1000;
const texts = [];
for (let i = 0; i < 100; i++) texts.push(`Moana 2026 2160p BluRay Remux HEVC TrueHD 7.1 Atmos DV HDR10+ variant-${i} PROPER`);
const t1 = performance.now();
for (const tx of texts) be.matchBadges(tx);
const freshMs = (performance.now() - t1) / 100;
console.log(`latency: memo=${memoUs.toFixed(0)}µs/card fresh=${freshMs.toFixed(3)}ms/card`);
t('[E] memoized match ≤0.2ms/card', memoUs < 200, `${memoUs.toFixed(0)}µs`);
t('[E] fresh match ≤5ms/card (no network)', freshMs < 5, `${freshMs.toFixed(2)}ms`);

console.log(fails === 0 ? '\nALL GREEN' : `\n${fails} FAIL`);
process.exit(fails === 0 ? 0 : 1);
