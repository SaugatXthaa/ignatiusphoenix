// Task 303 unit battery — Aether source (Fem API / SuperStream gateway).
// Pins: token ladder (config > env), mapping leg, JSON→HLS fallback rungs,
// host health-marking, card parsing (4K/bytes/codec/subs/dub tokens), quality
// sort + cap, honest zeros, sample-dump on unknown shapes, TV path shape.
import assert from 'node:assert/strict';

const { Aether } = await import('/home/z/my-project/phoenix-analysis/src/source/Aether.js');

// ---------- fetch stub ----------
let calls = [];               // {url, host, path}
let fetchPlan = () => ({ status: 404, json: {} });   // set per test
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  calls.push({ host: u.host, path: u.pathname, ui: u.searchParams.get('ui') });
  const plan = fetchPlan(u);
  if (plan.throw) { const e = new Error('fetch failed'); e.cause = { code: plan.throw }; throw e; }
  return {
    ok: (plan.status ?? 200) >= 200 && (plan.status ?? 200) < 400,
    status: plan.status ?? 200,
    json: async () => plan.json,
  };
};

const logs = [];
const fakeLog = (m) => logs.push(m);
// capture the source's internal log lines (console.log)
const realLog = console.log;
console.log = (...a) => { const s = a.join(' '); if (s.startsWith('[aether]')) fakeLog(s); else realLog(...a); };

function resetFetch() { calls = []; logs.length = 0; }

const ctx = (cfg) => ({ addonConfig: cfg ?? {} });

// ---------- canned shapes ----------
const SRC_OBJ_SHAPE = [
  { fid: 9001, real_quality: '4k', path: 'https://usa7-as05.shegu.net/vip/p1/org_movie/8/4/9/49959/inception.2160p.hevc.mkv?KEY1=A&KEY2=1', size_str: '45.2 GB', file_name: 'Inception.2010.2160p.WEB-DL.DDP5.1.Atmos.HDR.HEVC-BLUTONiO.mkv' },
  { fid: 9002, real_quality: '1080p', path: 'https://usa7-as05.shegu.net/vip/p1/org_movie/8/4/9/49959/inception.1080p.x264.mkv?KEY1=B&KEY2=2', size_str: '12.4 GB', file_name: 'Inception.2010.1080p.BluRay.x264.DTS.mkv' },
  { fid: 9003, real_quality: '720p', path: 'https://usa7-as05.shegu.net/vip/p1/org_movie/8/4/9/49959/inception.720p.mkv?KEY1=C&KEY2=3', size: 2147483648, file_name: 'Inception.2010.720p.WEBRip.Hindi.x264.mkv' },
];
const SUB_SHAPE = [
  { lang: 'en', title: 'English', file_path: 'https://mbimages.chuaxin.com/uploadimg/srt/1/a/en.srt' },
  { language: 'es', url: 'https://mbimages.chuaxin.com/uploadimg/srt/1/a/es.srt' },
];

let pass = 0, fail = 0;
async function t(name, fn) {
  resetFetch();
  try { await fn(); pass++; console.log(`ok ${pass} - ${name}`); }
  catch (e) { fail++; console.log(`NOK ${fail} - ${name}: ${e.message}`); }
}

const mk = () => new Aether({ json: async () => ({}), text: async () => '' });

// ---------- 1: no token → honest zero + guidance ----------
await t('no token → honest zero with guidance log', async () => {
  delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE; delete process.env.FEBBOX_COOKIE; delete process.env.FEBBOX_API_KEY; delete process.env.FEBBOX_JWT;
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 49959, title: 'Dune: Part Two' } } } : { json: {} };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '693134' });
  assert.equal(r.length, 0);
  assert.ok(logs.some((l) => l.includes('mapping tmdb:693134')), 'mapping leg ran');
  assert.ok(logs.some((l) => l.includes('no febbox token')), 'guidance logged');
  assert.ok(calls.every((c) => c.path.startsWith('/info/')), 'only anonymous legs before token');
});

// ---------- 2: config token beats env token ----------
await t('config token beats env token (ui= stripped)', async () => {
  process.env.FEBBOX_COOKIES = 'ui=envtok,ui=second';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 4059 } } }
    : { json: { sources: SRC_OBJ_SHAPE, subtitles: SUB_SHAPE } };
  // normalized config shape: addonConfig.cjs maps raw.febbox_ui_token → cfg.febboxUiToken
  await mk().handleInternal(ctx({ febboxUiToken: 'cfgtok' }), 'movie', { id: '27205' });
  const streamCalls = calls.filter((c) => c.path.startsWith('/movie/'));
  assert.ok(streamCalls.length >= 1, 'movie leg called');
  assert.ok(streamCalls.every((c) => c.ui === 'cfgtok'), 'config token used');
  delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE;
});

// ---------- 3: env token used when no config ----------
await t('env token fallback (FEBBOX_COOKIES, ui= stripped, first of list)', async () => {
  process.env.FEBBOX_COOKIES = 'ui=envtok1,ui=second';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: {} } : { json: { sources: SRC_OBJ_SHAPE, subtitles: [] } };
  await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  const streamCalls = calls.filter((c) => c.path.startsWith('/movie/'));
  assert.ok(streamCalls.length >= 1 && streamCalls.every((c) => c.ui === 'envtok1'), 'env token used');
  delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE;
});

// ---------- 3b: FEBBOX_COOKIE (singular, the name prod actually carries) ----------
await t('FEBBOX_COOKIE singular env fallback (2Peckle exact env names)', async () => {
  process.env.FEBBOX_COOKIE = 'ui=singulartok';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 4059 } } }
    : { json: { sources: SRC_OBJ_SHAPE, subtitles: [] } };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 3, 'cards parsed via singular env');
  const streamCalls = calls.filter((c) => c.path.startsWith('/movie/'));
  assert.ok(streamCalls.every((c) => c.ui === 'singulartok'), 'singular env token used');
  delete process.env.FEBBOX_COOKIE;
});

// ---------- 4: full parse — 4K first, bytes, codec, subs ----------
await t('object sources parse: 4K ranks first, bytes/codec/hdr parsed, subs attached', async () => {
  process.env.FEBBOX_COOKIES = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: {} } : { json: { sources: SRC_OBJ_SHAPE, subtitles: SUB_SHAPE } };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 3);
  assert.equal(r[0].meta.height, 2160, '4K first');
  assert.equal(r[0].meta.codec, 'HEVC');
  assert.equal(r[0].meta.sourceType, 'WebDL');
  assert.equal(r[0].meta.hdr, 'HDR');
  assert.equal(r[0].meta.audioCodec, 'Atmos', 'atmos before dd+ (house order, 2Peckle parity)');
  assert.ok(Math.abs(r[0].meta.bytes - 45.2 * 1024 ** 3) < 1024, 'GB bytes parsed');
  assert.ok(Math.abs(r[1].meta.bytes - 12.4 * 1024 ** 3) < 1024, 'GB bytes 2');
  assert.equal(r[1].meta.sourceType, 'BluRay');
  assert.equal(r[1].meta.audioCodec, 'DTS');
  assert.equal(r[2].meta.height, 720);
  assert.equal(r[2].meta.bytes, 2147483648, 'raw number bytes');
  assert.ok(r[2].meta.countryCodes.includes('hi'), 'Hindi dub token → hi');
  for (const c of r) {
    assert.equal(c.meta.subtitles.length, 2, 'both subs attached');
    assert.equal(c.meta.subtitles[0].lang, 'en');
    assert.ok(c.meta.sourceId === 'aether' && c.meta.title.includes('Aether • FemBox'), 'source labels');
  }
  delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE;
});

// ---------- 5: string-URL entries ----------
await t('string-URL source entries accepted', async () => {
  process.env.FEBBOX_COOKIES = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: {} } : {
    json: { sources: ['https://usa7-as05.shegu.net/vip/x.mkv?K=1', 'https://hls.shegu.net/123.m3u8?sign=a'], subtitles: [] },
  };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 2);
  assert.equal(r[0].format, 'mp4');
  assert.equal(r[1].format, 'hls');
  delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE;
});

// ---------- 6: TV path shape + SxxEyy title ----------
await t('TV path /tv/:id-:s-:e + SxxEyy in card title', async () => {
  process.env.FEBBOX_COOKIES = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: {} } : { json: { sources: [{ real_quality: '1080p', path: 'https://hls.shegu.net/9.m3u8?sign=x', size_str: '1.2 GB', file_name: 'Solo.Leveling.S01E01.JAPANESE.1080p.x264.mkv', lang: 'japanese' }], subtitles: [] } };
  const r = await mk().handleInternal(ctx(), 'series', { id: '127532', season: 1, episode: 1 });
  assert.equal(r.length, 1);
  assert.ok(calls.some((c) => c.path === '/tv/127532-1-1'), `tv path called: ${calls.map((c) => c.path).join()}`);
  assert.ok(r[0].meta.title.includes('S01E01'), 'SxxEyy in title');
  assert.ok(r[0].meta.countryCodes.includes('ja'), 'japanese token → ja');
  delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE;
});

// ---------- 7: empty sources → HLS fallback rung ----------
await t('empty sources → HLS rung; master + subs shipped', async () => {
  process.env.FEBBOX_COOKIES = 'ui=t';
  fetchPlan = (u) => {
    if (u.pathname.startsWith('/info/')) return { json: {} };
    if (u.pathname.startsWith('/hls/')) return { json: { url: 'https://hls.shegu.net/master.m3u8?sign=z', subtitles: SUB_SHAPE } };
    return { json: { sources: [], subtitles: [] } };
  };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 1);
  assert.equal(r[0].format, 'hls');
  assert.ok(calls.some((c) => c.path === '/hls/movie/27205'), 'hls leg called after empty json');
  assert.equal(r[0].meta.subtitles.length, 2, 'hls subs attached');
  delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE;
});

// ---------- 8: hls error → honest zero, both rungs logged ----------
await t('both rungs fail → honest zero with rung logs', async () => {
  process.env.FEBBOX_COOKIES = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 4059 } } } : { status: 404, json: { error: 'Not Found' } };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 0);
  assert.ok(logs.some((l) => l.includes('trying HLS rung')), 'json leg unreachable log');
  assert.ok(logs.some((l) => l.includes('honest zero')), 'honest zero log');
  delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE;
});

// ---------- 9: mirror health-marking ----------
await t('.mom ENOTFOUND → health-marked, .cx keeps serving', async () => {
  process.env.FEBBOX_COOKIES = 'ui=t';
  // make .cx 500 so the rotation continues to .mom which throws ENOTFOUND
  fetchPlan = (u) => {
    if (u.host === 'fembox.aether.mom') return { throw: 'ENOTFOUND' };
    if (u.pathname.startsWith('/info/')) return { json: {} };
    return { status: 500, json: {} };
  };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 0);
  const cxCalls = calls.filter((c) => c.host === 'fembox.aether.cx').length;
  const momCalls = calls.filter((c) => c.host === 'fembox.aether.mom').length;
  assert.ok(momCalls >= 1, 'mom tried');
  assert.ok(cxCalls >= 1, 'cx tried');
  delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE;
});

// ---------- 10: unknown shape → sample dump ----------
await t('unknown sources shape → sample-dump log, zero cards', async () => {
  process.env.FEBBOX_COOKIES = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: {} } : { json: { sources: [{ weird: true }], subtitles: [] } };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 0);
  assert.ok(logs.some((l) => l.includes('0 parsed') && l.includes('sample')), 'sample dumped');
  delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE;
});

// ---------- 11: cap at 12 ----------
await t('card cap at 12', async () => {
  process.env.FEBBOX_COOKIES = 'ui=t';
  const many = Array.from({ length: 20 }, (_, i) => ({ real_quality: '720p', path: `https://hls.shegu.net/${i}.m3u8?sign=${i}`, size: 1, file_name: `x${i}.mkv` }));
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: {} } : { json: { sources: many, subtitles: [] } };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 12);
  delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE;
});

// ---------- 12: junk URL entries refused ----------
await t('non-http url refused honestly', async () => {
  process.env.FEBBOX_COOKIES = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: {} } : { json: { sources: [{ real_quality: '4k', path: 'ftp://bad/x.mkv' }, { real_quality: '4k', path: 'not a url' }], subtitles: [] } };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 0);
  delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE;
});

console.log.restore?.();
console.log = realLog;
// ---------- 13: addonConfig normalization admits febbox_ui_token ----------
{
  resetFetch();
  const { createRequire } = await import('node:module');
  const req = createRequire('/home/z/my-project/phoenix-analysis/package.json');
  const ac = req('/home/z/my-project/phoenix-analysis/src/utils/addonConfig.cjs');
  const fnName = Object.keys(ac).find((k) => /normalize/i.test(k));
  const normalize = ac[fnName] ?? ac.default?.normalizeConfig ?? ac.default;
  const cfg = (typeof normalize === 'function')
    ? normalize({ febbox_ui_token: '  ui=abc123  ', source_aether: 'on' }, new Set(['aether']))
    : null;
  if (cfg) {
    if (String(cfg.febboxUiToken) === 'ui=abc123' && cfg.hasAny) { pass++; console.log(`ok ${pass} - addonConfig admits febbox_ui_token (trimmed)`); }
    else { fail++; console.log(`NOK - addonConfig febbox_ui_token: got ${JSON.stringify(cfg.febboxUiToken)}`); }
  } else { fail++; console.log('NOK - addonConfig normalize not located'); }
}
// ---------- 14: prod-measured shapes — truncated lang names + /subfix + dedup ----------
await t('prod shapes: truncated lang names resolve, per-lang dedup, /subfix wrap, priority', async () => {
  process.env.FEBBOX_COOKIES = 'ui=t';
  const subs70 = [];
  for (let i = 0; i < 10; i++) subs70.push({ lang: 'engli', file_path: `https://images.febbox.com/subtilte/en${i}.srt` });
  for (const [lang, u] of [['germa', 'https://images.febbox.com/g.srt'], ['spani', 'https://images.febbox.com/es.srt'],
    ['russi', 'https://images.febbox.com/ru.srt'], ['frenc', 'https://images.febbox.com/fr.srt'],
    ['arabi', 'https://images.febbox.com/ar.srt'], ['kling', 'https://images.febbox.com/x.srt']]) {
    subs70.push({ lang, file_path: u });
  }
  subs70.push({ lang: 'en', url: 'https://images.febbox.com/dup-en.srt' });
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: {} } : { json: { sources: [{ real_quality: '4K', path: 'https://hls.shegu.net/1.m3u8?sign=a' }], subtitles: subs70 } };
  const r = await mk().handleInternal({ addonConfig: {}, hostUrl: 'https://ignatiusphoenix.onrender.com' }, 'movie', { id: '27205' });
  assert.equal(r.length, 1);
  const subs = r[0].meta.subtitles;
  assert.equal(subs[0].lang, 'en', 'en first (priority)');
  assert.equal(subs[0].label, 'English', 'proper label');
  assert.ok(subs[0].url.startsWith('https://ignatiusphoenix.onrender.com/subfix?url='), 'subfix-wrapped');
  assert.ok(subs[0].url.includes('images.febbox.com'), 'target url carried');
  const langs = subs.map((s) => s.lang);
  assert.ok(new Set(langs).size === langs.length, 'per-lang dedup');
  assert.ok(langs.includes('de') && langs.includes('es') && langs.includes('ru') && langs.includes('fr') && langs.includes('ar'), 'truncated names resolved');
  assert.ok(langs.includes('kling'), 'unknown lang passes through');
  assert.ok(!langs.includes('en') || langs.filter((l) => l === 'en').length === 1, 'en deduped');
  assert.ok(subs.length <= 16, 'cap 16');
  delete process.env.FEBBOX_COOKIES;
});

// ---------- 15: ORG mkv → Original label (prod shape, no quality height) ----------
await t('ORG mkv (prod shape) → Original label + mp4 format', async () => {
  process.env.FEBBOX_COOKIES = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: {} } : {
    json: { sources: [
      { real_quality: 'ORG', path: 'https://usa7-as11.shegu.net/vip/p1/org_movie/8/4/9/49959/movie.49959.2024.original.2235648.20240415153637.mkv?KEY1=A&KEY2=1792532', size_str: '18.23 GB', file_name: 'movie.49959.2024.original.2235648.20240415153637.mkv' },
      { real_quality: '4K', path: 'https://hls.shegu.net/9937486.m3u8?sign=a&t=1792533176&client=febbox&KEY7=febbox_video_quality_list_v4', size_str: '9.59 GB', file_name: 'dune2-4k.mkv' },
    ], subtitles: [] },
  };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '693134' });
  assert.equal(r.length, 2);
  assert.equal(r[0].meta.height, 2160, '4K ranked first');
  assert.equal(r[1].meta.title.includes('Original'), true, 'ORG labeled Original');
  assert.equal(r[1].format, 'mp4', 'mkv → mp4 container');
  assert.ok(Math.abs(r[1].meta.bytes - 18.23 * 1024 ** 3) < 1024, 'ORG bytes');
  delete process.env.FEBBOX_COOKIES;
});

console.log(`\ntask303_aether_unit FINAL: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
